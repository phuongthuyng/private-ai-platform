import json
import time
from collections.abc import AsyncIterator
from typing import Any, Literal

import anyio
import httpx
from fastapi import APIRouter, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from .. import audit, rag
from ..config import settings
from ..deps import ClientIp, CurrentUser, Db, api_error
from ..documents import count_unreadable
from . import conversations

router = APIRouter(prefix="/api")

# Leaves room in the model's context for the excerpts.
MAX_DOCUMENT_QUESTION = 2_000
SAVED = ("found", "cited", "unverified_numbers", "truncated", "completion_tokens", "error")

# An assistant only reads the documents of the departments that run its app.
ASSISTANT_APPS = {"hr": "hr", "it": "helpdesk"}


class ChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=8_000)
    # Left out for the first question of a new conversation.
    conversation_id: int | None = None
    use_documents: bool = False
    # Answers from documents only. A conversation keeps the one it started with.
    assistant: Literal["hr", "it"] | None = None


@router.post("/chat")
async def chat(
    body: ChatRequest, user: CurrentUser, request: Request, db: Db, ip: ClientIp
) -> StreamingResponse:
    """Streams the answer as Server-Sent Events: data: {"token": "..."}.

    The conversation and the model are named in the response headers.
    """
    gateway = request.app.state.gateway
    question = body.message
    history, assistant = [], body.assistant
    if body.conversation_id:
        history, assistant = await conversations.history(db, user, body.conversation_id)
    use_documents = body.use_documents or assistant is not None
    if use_documents and len(question) > MAX_DOCUMENT_QUESTION:
        raise api_error(422, "question_too_long", max_length=MAX_DOCUMENT_QUESTION)

    # Quota errors are raised here, before the response starts, as a normal 429.
    request_id, model = await gateway.reserve(user, "documents" if use_documents else "chat")
    if use_documents:
        previous = next((m["content"] for m in reversed(history) if m["role"] == "user"), None)
        try:
            hits, embedding, tokens = await rag.retrieve(
                gateway, db, user.department_id, question, previous,
                app=ASSISTANT_APPS.get(assistant),
            )
        except httpx.HTTPError:
            await gateway.finish(request_id, "error")
            raise api_error(503, "model_unavailable") from None
        except Exception:
            await gateway.finish(request_id, "error")
            raise
        blocked = 0 if hits else await count_unreadable(
            db, user.department_id, embedding, settings.rag_min_score
        )
        # The user gets the same "not found" either way; only the log tells them apart.
        await audit.record(
            db, "documents.ask", actor=user, target=str(request_id), ip=ip,
            outcome="denied" if blocked else "ok",
            documents=sorted({h.document_id for h in hits}), blocked_chunks=blocked,
        )
        source = rag.answer(
            gateway, request_id, model, question, previous, hits, tokens,
            rag.STEPS if assistant == "it" else rag.REMINDER,
        )
    else:
        source = gateway.stream(request_id, model, [
            {"role": "system", "content": settings.system_prompt},
            *history,
            {"role": "user", "content": question},
        ])

    conversation_id = body.conversation_id or await conversations.create(
        db, user, question, assistant
    )
    return StreamingResponse(
        _events(db, conversation_id, request_id, question, model, source),
        media_type="text/event-stream",
        headers={"X-Conversation-Id": str(conversation_id), "X-Model": model},
    )


async def _events(
    db: Any, conversation_id: int, request_id: int, question: str, model: str,
    source: AsyncIterator[dict],
) -> AsyncIterator[str]:
    started = time.monotonic()
    answer, detail = "", {"model": model}
    try:
        async for event in source:
            answer += event.get("token", "")
            detail |= {k: event[k] for k in SAVED if k in event}
            if "sources" in event:
                detail["sources"] = [
                    {k: v for k, v in s.items() if k != "excerpt"} for s in event["sources"]
                ]
            yield f"data: {json.dumps(event, ensure_ascii=False)}\n\n"
    finally:
        # Also keeps the part already written when the user presses stop.
        with anyio.CancelScope(shield=True):
            detail["duration_ms"] = int((time.monotonic() - started) * 1000)
            await conversations.save(db, conversation_id, question, answer, detail)
            if "found" in detail:
                await db.execute(
                    "UPDATE llm_requests SET found = $2 WHERE id = $1", request_id, detail["found"]
                )
