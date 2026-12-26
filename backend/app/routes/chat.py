import json
from collections.abc import AsyncIterator
from typing import Literal

from fastapi import APIRouter, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from ..config import settings
from ..deps import CurrentUser, api_error

router = APIRouter(prefix="/api")


class Message(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=20_000)


class ChatRequest(BaseModel):
    messages: list[Message] = Field(min_length=1, max_length=50)


@router.post("/chat")
async def chat(body: ChatRequest, user: CurrentUser, request: Request) -> StreamingResponse:
    """Streams the answer as Server-Sent Events: data: {"token": "..."}."""
    if body.messages[-1].role != "user":
        raise api_error(400, "last_message_not_from_user")
    gateway = request.app.state.gateway
    # Quota errors are raised here, before the response starts, as a normal 429.
    request_id, model = await gateway.reserve(user, "chat")
    messages = [
        {"role": "system", "content": settings.system_prompt},
        *(m.model_dump() for m in body.messages),
    ]

    async def events() -> AsyncIterator[str]:
        async for event in gateway.stream(request_id, model, messages):
            yield f"data: {json.dumps(event, ensure_ascii=False)}\n\n"

    return StreamingResponse(events(), media_type="text/event-stream")
