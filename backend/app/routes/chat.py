import json
from collections.abc import AsyncIterator
from typing import Literal

import httpx
from fastapi import APIRouter, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from .. import audit, rag
from ..config import settings
from ..deps import ClientIp, CurrentUser, Db, api_error
from ..documents import count_unreadable

router = APIRouter(prefix="/api")

# Leaves room in the model's context for the excerpts.
MAX_DOCUMENT_QUESTION = 2_000


class Message(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=20_000)


class ChatRequest(BaseModel):
    messages: list[Message] = Field(min_length=1, max_length=50)
    use_documents: bool = False


@router.post("/chat")
async def chat(
    body: ChatRequest, user: CurrentUser, request: Request, db: Db, ip: ClientIp
) -> StreamingResponse:
    """Streams the answer as Server-Sent Events: data: {"token": "..."}."""
    if body.messages[-1].role != "user":
        raise api_error(400, "last_message_not_from_user")
    gateway = request.app.state.gateway
    question = body.messages[-1].content
    if body.use_documents and len(question) > MAX_DOCUMENT_QUESTION:
        raise api_error(422, "question_too_long", max_length=MAX_DOCUMENT_QUESTION)

    # Quota errors are raised here, before the response starts, as a normal 429.
    request_id, model = await gateway.reserve(user, "documents" if body.use_documents else "chat")
    if not body.use_documents:
        return _stream(gateway.stream(request_id, model, [
            {"role": "system", "content": settings.system_prompt},
            *(m.model_dump() for m in body.messages),
        ]))

    previous = next((m.content for m in reversed(body.messages[:-1]) if m.role == "user"), None)
    try:
        hits, embedding, tokens = await rag.retrieve(
            gateway, db, user.department_id, question, previous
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
    return _stream(rag.answer(gateway, request_id, model, question, previous, hits, tokens))


def _stream(source: AsyncIterator[dict]) -> StreamingResponse:
    async def events() -> AsyncIterator[str]:
        async for event in source:
            yield f"data: {json.dumps(event, ensure_ascii=False)}\n\n"

    return StreamingResponse(events(), media_type="text/event-stream")
