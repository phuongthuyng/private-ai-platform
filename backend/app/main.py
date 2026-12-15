import json
from contextlib import asynccontextmanager
from typing import AsyncIterator, Literal

import asyncpg
import httpx
from fastapi import FastAPI, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from .config import settings


@asynccontextmanager
async def lifespan(app: FastAPI):
    # One shared client; generation on CPU can be slow, so no read timeout.
    app.state.ollama = httpx.AsyncClient(
        base_url=settings.ollama_url, timeout=httpx.Timeout(10.0, read=None)
    )
    yield
    await app.state.ollama.aclose()


app = FastAPI(title="Private AI Platform API", version="0.1.0", lifespan=lifespan)


class Message(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=20_000)


class ChatRequest(BaseModel):
    messages: list[Message] = Field(min_length=1, max_length=50)
    model: str | None = None


@app.get("/health/live")
async def live() -> dict:
    return {"status": "ok"}


@app.get("/health")
async def health() -> dict:
    """Readiness: reports each dependency so IT can see what is down."""
    checks: dict[str, str] = {}
    try:
        r = await app.state.ollama.get("/api/tags")
        r.raise_for_status()
        models = [m["name"] for m in r.json().get("models", [])]
        checks["ollama"] = "ok"
        checks["chat_model"] = "ok" if settings.chat_model in models else "not pulled"
    except Exception as e:  # noqa: BLE001 - surface any failure in the report
        checks["ollama"] = f"error: {e.__class__.__name__}"
    try:
        conn = await asyncpg.connect(settings.database_url, timeout=5)
        await conn.fetchval("SELECT 1")
        await conn.close()
        checks["postgres"] = "ok"
    except Exception as e:  # noqa: BLE001
        checks["postgres"] = f"error: {e.__class__.__name__}"
    ok = all(v == "ok" for v in checks.values())
    return {"status": "ok" if ok else "degraded", "checks": checks}


@app.get("/api/models")
async def list_models() -> dict:
    r = await app.state.ollama.get("/api/tags")
    r.raise_for_status()
    return {
        "default": settings.chat_model,
        "models": [m["name"] for m in r.json().get("models", [])],
    }


@app.post("/api/chat")
async def chat(req: ChatRequest) -> StreamingResponse:
    """Streams the answer as Server-Sent Events: data: {"token": "..."}."""
    if req.messages[-1].role != "user":
        raise HTTPException(400, "last message must be from the user")
    payload = {
        "model": req.model or settings.chat_model,
        "messages": [{"role": "system", "content": settings.system_prompt}]
        + [m.model_dump() for m in req.messages],
        "stream": True,
    }

    async def events() -> AsyncIterator[str]:
        try:
            async with app.state.ollama.stream("POST", "/api/chat", json=payload) as r:
                if r.status_code != 200:
                    detail = (await r.aread()).decode(errors="replace")
                    yield _sse({"error": f"model server returned {r.status_code}: {detail}"})
                    return
                async for line in r.aiter_lines():
                    if not line:
                        continue
                    chunk = json.loads(line)
                    if token := chunk.get("message", {}).get("content"):
                        yield _sse({"token": token})
                    if chunk.get("done"):
                        yield _sse({
                            "done": True,
                            "eval_count": chunk.get("eval_count"),
                            "eval_duration_ns": chunk.get("eval_duration"),
                        })
        except httpx.HTTPError as e:
            yield _sse({"error": f"cannot reach model server: {e.__class__.__name__}"})

    return StreamingResponse(events(), media_type="text/event-stream")


def _sse(data: dict) -> str:
    return f"data: {json.dumps(data, ensure_ascii=False)}\n\n"
