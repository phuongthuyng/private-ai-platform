"""Saved conversations. Only their owner can read them, admins included."""
from typing import Annotated, Any

import asyncpg
from fastapi import APIRouter
from pydantic import BaseModel, StringConstraints

from ..deps import CurrentUser, Db, User, api_error
from ..documents import READABLE

router = APIRouter(prefix="/api/conversations")

TITLE_CHARS = 60
# What the model gets back of the conversation; the rest would not fit its context.
HISTORY_MESSAGES = 20
HISTORY_CHARS = 5_000


class Rename(BaseModel):
    title: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)
    ]


async def history(
    db: Any, user: User, conversation_id: int
) -> tuple[list[dict], str | None]:
    """The latest messages that fit, oldest first, and the assistant they were for."""
    conversation = await _get(db, user, conversation_id)
    rows = await db.fetch(
        "SELECT role, content FROM messages WHERE conversation_id = $1 ORDER BY id DESC LIMIT $2",
        conversation_id, HISTORY_MESSAGES,
    )
    kept: list[dict] = []
    size = 0
    for row in rows:
        size += len(row["content"])
        if size > HISTORY_CHARS:
            break
        kept.insert(0, dict(row))
    return kept, conversation["assistant"]


async def create(db: Any, user: User, question: str, assistant: str | None) -> int:
    title = " ".join(question.split())
    if len(title) > TITLE_CHARS:
        title = title[:TITLE_CHARS].rsplit(" ", 1)[0] + "…"
    return await db.fetchval(
        "INSERT INTO conversations (user_id, title, assistant) VALUES ($1, $2, $3) RETURNING id",
        user.id, title, assistant,
    )


async def save(db: Any, conversation_id: int, question: str, answer: str, detail: dict) -> None:
    async with db.acquire() as conn, conn.transaction():
        if not answer:
            # Nothing to come back to when the first question failed.
            await conn.execute(
                "DELETE FROM conversations c WHERE id = $1 AND NOT EXISTS"
                " (SELECT 1 FROM messages WHERE conversation_id = c.id)",
                conversation_id,
            )
            return
        # The owner may have deleted it while the answer was being written.
        if await conn.fetchval(
            "UPDATE conversations SET updated_at = now() WHERE id = $1 RETURNING id",
            conversation_id,
        ):
            await conn.executemany(
                "INSERT INTO messages (conversation_id, role, content, detail)"
                " VALUES ($1, $2, $3, $4)",
                [(conversation_id, "user", question, {}),
                 (conversation_id, "assistant", answer, detail)],
            )


async def _get(db: Any, user: User, conversation_id: int) -> asyncpg.Record:
    conversation = await db.fetchrow(
        "SELECT id, title, assistant FROM conversations WHERE id = $1 AND user_id = $2",
        conversation_id, user.id,
    )
    if not conversation:
        raise api_error(404, "not_found")
    return conversation


@router.get("")
async def list_conversations(user: CurrentUser, db: Db) -> list[dict]:
    rows = await db.fetch(
        "SELECT id, title, updated_at FROM conversations WHERE user_id = $1"
        " ORDER BY updated_at DESC LIMIT 200",
        user.id,
    )
    return [dict(r) for r in rows]


@router.get("/{conversation_id}")
async def get_conversation(conversation_id: int, user: CurrentUser, db: Db) -> dict:
    conversation = await _get(db, user, conversation_id)
    rows = await db.fetch(
        "SELECT id, role, content, detail FROM messages WHERE conversation_id = $1 ORDER BY id",
        conversation_id,
    )
    messages = [{**r["detail"], **{k: r[k] for k in ("id", "role", "content")}} for r in rows]
    sources = [s for m in messages for s in m.get("sources", [])]
    readable = await db.fetch(
        "SELECT c.id, c.content FROM chunks c JOIN documents d ON d.id = c.document_id"
        f" WHERE c.id = ANY($2::bigint[]) AND {READABLE}",
        user.department_id, [s["chunk_id"] for s in sources],
    )
    excerpts = {r["id"]: r["content"] for r in readable}
    for source in sources:
        source["excerpt"] = excerpts.get(source["chunk_id"])
    return {**conversation, "messages": messages}


@router.patch("/{conversation_id}", status_code=204)
async def rename(conversation_id: int, body: Rename, user: CurrentUser, db: Db) -> None:
    await _get(db, user, conversation_id)
    await db.execute(
        "UPDATE conversations SET title = $2 WHERE id = $1", conversation_id, body.title
    )


@router.delete("/{conversation_id}", status_code=204)
async def delete_conversation(conversation_id: int, user: CurrentUser, db: Db) -> None:
    await _get(db, user, conversation_id)
    await db.execute("DELETE FROM conversations WHERE id = $1", conversation_id)
