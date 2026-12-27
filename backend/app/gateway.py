"""The only module that talks to the model server.

Applications ask for a purpose, not a model name. The gateway picks the model,
enforces quotas, limits concurrency and records every request.
"""
import asyncio
import json
import logging
import time
from collections.abc import AsyncIterator
from typing import Any, Literal

import anyio
import asyncpg
import httpx

from .config import Settings
from .deps import User, api_error
from .metrics import MODEL_DURATION, MODEL_TOKENS

log = logging.getLogger(__name__)

Purpose = Literal["chat", "documents", "helpdesk", "invoices", "sheets", "automation", "incidents"]
# Run by the worker, one per file, ticket or workflow: these count against the
# department's tokens but not against a person's questions of the day.
BACKGROUND = ["indexing", "helpdesk", "invoices", "automation", "incidents"]
_QUOTA_LOCK = 7_301_002


class ModelError(Exception):
    """The message is an error code."""


class Gateway:
    def __init__(self, db: asyncpg.Pool, client: httpx.AsyncClient, settings: Settings) -> None:
        self._db = db
        self._client = client
        self._settings = settings
        self._slots = asyncio.Semaphore(settings.ollama_num_parallel)

    async def model_for(self, purpose: Purpose) -> str:
        model = await self._db.fetchval(
            "SELECT model FROM model_routes WHERE purpose = $1", purpose
        )
        return model or self._settings.chat_model

    async def reserve(self, user: User, purpose: Purpose) -> tuple[int, str]:
        """Checks quotas and opens a request record, or raises 429."""
        model = await self.model_for(purpose)
        async with self._db.acquire() as conn, conn.transaction():
            # One check at a time per department, so parallel requests cannot all
            # pass on the last remaining unit.
            await conn.execute(
                "SELECT pg_advisory_xact_lock($1, $2)", _QUOTA_LOCK, user.department_id
            )
            q = await conn.fetchrow(
                """
                WITH period AS (
                    SELECT date_trunc('day', now() AT TIME ZONE $3) AS day,
                           date_trunc('month', now() AT TIME ZONE $3) AS month
                )
                SELECT d.monthly_token_quota, d.daily_requests_per_user,
                    (day + interval '1 day') AT TIME ZONE $3 AS next_day,
                    (month + interval '1 month') AT TIME ZONE $3 AS next_month,
                    (SELECT count(*) FROM llm_requests WHERE user_id = $2
                        AND status <> 'rejected' AND at >= day AT TIME ZONE $3
                        AND purpose <> ALL($4)) AS requests,
                    (SELECT coalesce(sum(prompt_tokens + completion_tokens), 0)
                        FROM llm_requests WHERE department_id = d.id AND purpose <> 'indexing'
                        AND at >= month AT TIME ZONE $3) AS tokens
                FROM departments d, period WHERE d.id = $1
                """,
                user.department_id, user.id, self._settings.timezone, BACKGROUND,
            )
            daily, monthly = q["daily_requests_per_user"], q["monthly_token_quota"]
            if daily is not None and purpose not in BACKGROUND and q["requests"] >= daily:
                raise api_error(
                    429, "daily_limit_reached", resets_at=q["next_day"].isoformat()
                )
            if monthly is not None and q["tokens"] >= monthly:
                raise api_error(
                    429, "department_quota_reached", resets_at=q["next_month"].isoformat()
                )
            request_id = await conn.fetchval(
                "INSERT INTO llm_requests (user_id, department_id, purpose, model)"
                " VALUES ($1, $2, $3, $4) RETURNING id",
                user.id, user.department_id, purpose, model,
            )
        return request_id, model

    async def stream(
        self, request_id: int, model: str, messages: list[dict],
        embedding_tokens: int = 0, temperature: float | None = None,
        schema: dict | None = None, tools: list[dict] | None = None,
    ) -> AsyncIterator[dict]:
        """Yields {"token"}, {"calls"}, {"status"}, {"error"} and a final {"done"} event."""
        started = time.monotonic()
        status, prompt_tokens, completion_tokens = "cancelled", 0, 0
        try:
            if self._slots.locked():
                yield {"status": "queued"}
            try:
                await asyncio.wait_for(
                    self._slots.acquire(), self._settings.gateway_queue_timeout
                )
            except TimeoutError:
                status = "rejected"
                yield {"error": "model_busy"}
                return
            try:
                # Replaced by the real count at the end. Counted from here so that
                # closing the page early does not make a request free.
                prompt_tokens = sum(len(m["content"]) for m in messages) // 4
                async for chunk in self._generate(model, messages, temperature, schema, tools):
                    if calls := chunk.get("message", {}).get("tool_calls"):
                        yield {"calls": calls}
                    if token := chunk.get("message", {}).get("content"):
                        completion_tokens += 1
                        yield {"token": token}
                    if chunk.get("done"):
                        status = "ok"
                        prompt_tokens = chunk.get("prompt_eval_count") or prompt_tokens
                        completion_tokens = chunk.get("eval_count") or completion_tokens
                        yield {
                            "done": True,
                            "completion_tokens": completion_tokens,
                            "generation_ms": (chunk.get("eval_duration") or 0) // 1_000_000,
                            "truncated": chunk.get("done_reason") == "length",
                        }
                if status != "ok":
                    raise httpx.RemoteProtocolError("stream ended early")
            finally:
                self._slots.release()
        except (httpx.HTTPError, json.JSONDecodeError):
            if status != "ok":
                log.exception("model request %s failed", request_id)
                status = "error"
                if not completion_tokens:
                    prompt_tokens = 0
                yield {"error": "model_unavailable"}
        finally:
            # Runs even when the client has disconnected.
            with anyio.CancelScope(shield=True):
                await self.finish(
                    request_id, status, prompt_tokens + embedding_tokens, completion_tokens,
                    int((time.monotonic() - started) * 1000),
                )

    async def complete(
        self, user: User, purpose: Purpose, messages: list[dict],
        schema: dict | None = None, embedding_tokens: int = 0,
    ) -> str:
        """The whole answer at once. With a schema it is JSON of that shape."""
        text, _ = await self._collect(user, purpose, messages, embedding_tokens, schema=schema)
        return text

    async def call_tools(
        self, user: User, purpose: Purpose, messages: list[dict], tools: list[dict]
    ) -> list[tuple[str, dict]]:
        """The tools the model asks for, as name and arguments. Neither is checked here."""
        _, calls = await self._collect(user, purpose, messages, tools=tools)
        functions = [c.get("function") or {} for c in calls]
        return [
            (f["name"], f["arguments"]) for f in functions
            if isinstance(f.get("name"), str) and isinstance(f.get("arguments"), dict)
        ]

    async def _collect(
        self, user: User, purpose: Purpose, messages: list[dict], embedding_tokens: int = 0,
        **options: Any,
    ) -> tuple[str, list[dict]]:
        request_id, model = await self.reserve(user, purpose)
        text, calls = "", []
        async for event in self.stream(
            request_id, model, messages, embedding_tokens, temperature=0, **options
        ):
            text += event.get("token", "")
            calls += event.get("calls", [])
            if error := event.get("error"):
                raise ModelError(error)
            if event.get("truncated"):
                raise ModelError("answer_too_long")
        return text, calls

    async def finish(
        self, request_id: int, status: str, prompt_tokens: int = 0,
        completion_tokens: int = 0, duration_ms: int = 0,
    ) -> None:
        purpose = await self._db.fetchval(
            "UPDATE llm_requests SET status = $2, prompt_tokens = $3,"
            " completion_tokens = $4, duration_ms = $5 WHERE id = $1 RETURNING purpose",
            request_id, status, prompt_tokens, completion_tokens, duration_ms,
        )
        MODEL_DURATION.labels(purpose, status).observe(duration_ms / 1000)
        MODEL_TOKENS.labels("prompt").inc(prompt_tokens)
        MODEL_TOKENS.labels("completion").inc(completion_tokens)

    async def embed(self, texts: list[str]) -> tuple[list[list[float]], int]:
        """Returns one vector per text, and the tokens used."""
        r = await self._client.post(
            "/api/embed", json={"model": self._settings.embed_model, "input": texts}
        )
        if r.is_error:
            log.error("model server: %s", r.text[:500])
        r.raise_for_status()
        body = r.json()
        return body["embeddings"], body.get("prompt_eval_count", 0)

    async def embed_for_index(self, department_id: int, texts: list[str]) -> list[list[float]]:
        """Recorded like every model call, but does not use up the department's quota."""
        started = time.monotonic()
        vectors, tokens = await self.embed(texts)
        await self._db.execute(
            "INSERT INTO llm_requests"
            " (department_id, purpose, model, status, prompt_tokens, duration_ms)"
            " VALUES ($1, 'indexing', $2, 'ok', $3, $4)",
            department_id, self._settings.embed_model, tokens,
            int((time.monotonic() - started) * 1000),
        )
        return vectors

    async def _generate(
        self, model: str, messages: list[dict], temperature: float | None,
        schema: dict | None, tools: list[dict] | None,
    ) -> AsyncIterator[dict]:
        payload = {
            "model": model,
            "messages": messages,
            "stream": True,
            # Hidden reasoning is slow and would use up the answer's token limit.
            "think": False,
            **({"format": schema} if schema else {}),
            **({"tools": tools} if tools else {}),
            "options": {
                "num_ctx": self._settings.model_context,
                "num_predict": self._settings.max_output_tokens,
                **({} if temperature is None else {"temperature": temperature}),
            },
        }
        async with self._client.stream("POST", "/api/chat", json=payload) as r:
            if r.is_error:
                log.error("model server: %s", (await r.aread()).decode(errors="replace")[:500])
            r.raise_for_status()
            async for line in r.aiter_lines():
                if line:
                    chunk = json.loads(line)
                    if "error" in chunk:
                        raise httpx.RemoteProtocolError(str(chunk["error"])[:500])
                    yield chunk

    async def close_interrupted(self) -> None:
        """Requests still marked as running at startup were cut off by a restart."""
        await self._db.execute(
            "UPDATE llm_requests SET status = 'error' WHERE status = 'running'"
        )

    async def installed_models(self) -> list[dict]:
        r = await self._client.get("/api/tags")
        r.raise_for_status()
        return r.json().get("models", [])

    async def version(self) -> str:
        r = await self._client.get("/api/version")
        r.raise_for_status()
        return r.json()["version"]

    async def loaded_models(self) -> list[dict]:
        r = await self._client.get("/api/ps")
        r.raise_for_status()
        return r.json().get("models", [])

    async def model_info(self, model: str) -> dict:
        r = await self._client.post("/api/show", json={"model": model})
        r.raise_for_status()
        return r.json().get("model_info", {})
