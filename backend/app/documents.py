"""Who can read what, saving documents, and searching them."""
import asyncio
from dataclasses import dataclass
from typing import Any

import asyncpg

from . import storage

# The single definition of read access. $1 is always the reader's user id.
# Admins get no extra access: running the system does not mean reading HR files.
READABLE_DEPARTMENTS = """(
    SELECT department_id FROM users WHERE id = $1
    UNION ALL
    SELECT a.owner_id FROM department_access a JOIN users r ON r.department_id = a.reader_id
        WHERE r.id = $1
    UNION ALL
    SELECT owner_id FROM document_grants WHERE user_id = $1 AND expires_at > now()
)"""
READABLE = f"(d.company_wide OR d.department_id IN {READABLE_DEPARTMENTS})"


@dataclass(frozen=True)
class Hit:
    document_id: int
    name: str
    version: int
    location: str
    content: str
    score: float
    chunk_id: int


def to_vector(values: list[float]) -> str:
    return "[" + ",".join(f"{v:.7g}" for v in values) + "]"


async def search(
    db: Any, reader_id: int, embedding: list[float], limit: int, min_score: float,
    app: str | None = None,
) -> list[Hit]:
    """Access is part of the query, so unreadable text never leaves the database.

    `app` narrows the search to documents of the departments that run it.
    """
    rows = await db.fetch(
        f"""
        SELECT * FROM (
            SELECT d.id AS document_id, d.name, d.version, c.location, c.content,
                   1 - (c.embedding <=> $2::text::vector) AS score, c.id AS chunk_id
            FROM chunks c JOIN documents d ON d.id = c.document_id
            WHERE {READABLE} AND ($5::text IS NULL OR d.department_id IN (
                SELECT department_id FROM department_apps WHERE app = $5))
        ) hits WHERE score >= $4 ORDER BY score DESC LIMIT $3
        """,
        reader_id, to_vector(embedding), limit, min_score, app,
    )
    return [Hit(**r) for r in rows]


async def count_unreadable(
    db: Any, reader_id: int, embedding: list[float], min_score: float
) -> int:
    """For the audit log only: matching chunks the reader was not allowed to see."""
    return await db.fetchval(
        f"SELECT count(*) FROM chunks c JOIN documents d ON d.id = c.document_id"
        f" WHERE NOT {READABLE} AND 1 - (c.embedding <=> $2::text::vector) >= $3",
        reader_id, to_vector(embedding), min_score,
    )


async def store_version(
    conn: asyncpg.Connection, existing: Any, data: bytes, new: dict[str, Any]
) -> int:
    """Saves a new document or a new version of `existing`, and queues it.

    The previous version stays searchable until the new one is indexed.
    """
    sha256 = storage.digest(data)
    if existing:
        document_id = existing["id"]
        await conn.execute(
            "UPDATE documents SET sha256 = $2, size = $3, version = version + 1,"
            " status = 'queued', attempts = 0, error = NULL, updated_at = now(),"
            " uploaded_by = $4 WHERE id = $1",
            document_id, sha256, len(data), new.get("uploaded_by"),
        )
    else:
        values = {**new, "sha256": sha256, "size": len(data)}
        columns = ", ".join(values)
        marks = ", ".join(f"${i}" for i in range(1, len(values) + 1))
        document_id = await conn.fetchval(
            f"INSERT INTO documents ({columns}) VALUES ({marks}) RETURNING id", *values.values()
        )
    # Written before the transaction commits, so the worker never misses the file.
    await asyncio.to_thread(storage.save, document_id, sha256, new["name"], data)
    return document_id
