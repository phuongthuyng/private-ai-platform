"""Background process: syncs source folders and indexes documents."""
import asyncio
import json
import logging
import sys
from datetime import UTC, datetime
from typing import Any

import httpx

from . import db as database
from . import sources, storage
from .config import settings
from .documents import to_vector
from .gateway import Gateway

log = logging.getLogger("worker")
MAX_ATTEMPTS = 3
EMBED_BATCH = 8
_WORKER_LOCK = 7_301_003


class IndexingError(Exception):
    """Permanent: trying again would give the same result."""


async def read_chunks(document: Any) -> list[dict]:
    path = storage.file_path(document["id"], document["sha256"], document["name"])
    process = await asyncio.create_subprocess_exec(
        sys.executable, "-m", "app.extract", str(path),
        stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
    )
    try:
        out, err = await asyncio.wait_for(process.communicate(), settings.extract_timeout)
    except TimeoutError:
        raise IndexingError("took_too_long") from None
    finally:
        if process.returncode is None:
            process.kill()
            await process.wait()
    if process.returncode:
        log.error("extract %s: %s", document["id"], err.decode(errors="replace")[-1000:])
        raise IndexingError("unreadable_file")
    result = json.loads(out)
    if "error" in result:
        raise IndexingError(result["error"])
    return result["chunks"]


async def index(db: Any, gateway: Gateway, document: Any) -> None:
    chunks = await read_chunks(document)
    title = document["name"].rsplit(".", 1)[0]
    vectors: list[list[float]] = []
    for i in range(0, len(chunks), EMBED_BATCH):
        # The title and place are embedded too: "Điều 5" alone says little.
        texts = [f"{title}\n{c['location']}\n{c['content']}" for c in chunks[i:i + EMBED_BATCH]]
        vectors += await gateway.embed_for_index(document["department_id"], texts)
    async with db.acquire() as conn, conn.transaction():
        # A newer version may have been uploaded, or the document deleted, meanwhile.
        current = await conn.fetchval(
            "UPDATE documents SET status = 'indexed', error = NULL, updated_at = now()"
            " WHERE id = $1 AND sha256 = $2 AND status = 'processing' RETURNING id",
            document["id"], document["sha256"],
        )
        if not current:
            return
        await conn.execute("DELETE FROM chunks WHERE document_id = $1", document["id"])
        await conn.executemany(
            "INSERT INTO chunks (document_id, ordinal, location, content, embedding)"
            " VALUES ($1, $2, $3, $4, $5::text::vector)",
            [(document["id"], n, c["location"], c["content"].replace("\x00", ""), to_vector(v))
             for n, (c, v) in enumerate(zip(chunks, vectors, strict=True))],
        )
        # Inside the transaction: the row lock keeps a new upload from saving its
        # file while old ones are being deleted.
        await asyncio.to_thread(storage.keep_only, document["id"], document["sha256"])


async def index_next(db: Any, gateway: Gateway) -> bool:
    """Indexes one queued document. Returns False when there is nothing to do."""
    document = await db.fetchrow(
        "UPDATE documents SET status = 'processing', attempts = attempts + 1 WHERE id = ("
        " SELECT id FROM documents WHERE status = 'queued' ORDER BY updated_at, id LIMIT 1)"
        " RETURNING *"
    )
    if not document:
        return False
    status, error = None, None
    try:
        await index(db, gateway, document)
    except IndexingError as e:
        status, error = "failed", str(e)
    except httpx.HTTPError:
        log.exception("embedding document %s", document["id"])
        error = "model_unavailable"
        status = "failed" if document["attempts"] >= MAX_ATTEMPTS else "queued"
    except Exception:
        log.exception("indexing document %s", document["id"])
        status, error = "failed", "internal_error"
    if status:
        await db.execute(
            "UPDATE documents SET status = $3, error = $4, updated_at = now()"
            " WHERE id = $1 AND sha256 = $2 AND status = 'processing'",
            document["id"], document["sha256"], status, error,
        )
    return True


async def recover(db: Any) -> None:
    """Documents left in 'processing' were cut off by a restart."""
    await db.execute(
        "UPDATE documents SET status = CASE WHEN attempts >= $1 THEN 'failed' ELSE 'queued' END,"
        " error = CASE WHEN attempts >= $1 THEN 'internal_error' END WHERE status = 'processing'",
        MAX_ATTEMPTS,
    )


async def delete_old_conversations(db: Any) -> None:
    await db.execute(
        "DELETE FROM conversations WHERE updated_at < now() - make_interval(days => $1)",
        settings.conversation_days,
    )


async def sync_due(db: Any) -> None:
    due = await db.fetch(
        "SELECT * FROM document_sources WHERE sync_requested OR last_sync_at < $1 ORDER BY id",
        sources.last_scheduled(datetime.now(UTC)),
    )
    for source in due:
        log.info("sync %s: %s", source["path"], await sources.sync(db, source))


async def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    db = await database.connect(settings.database_url)
    async with httpx.AsyncClient(
        base_url=settings.ollama_url, timeout=httpx.Timeout(10, read=280)
    ) as client, db.acquire() as lock:
        # Held for the life of the process: a second worker waits instead of competing.
        await lock.execute("SELECT pg_advisory_lock($1)", _WORKER_LOCK)
        gateway = Gateway(db, client, settings)
        await recover(db)
        log.info("ready")
        while True:
            await sync_due(db)
            await delete_old_conversations(db)
            if not await index_next(db, gateway):
                await asyncio.sleep(2)


if __name__ == "__main__":
    asyncio.run(main())
