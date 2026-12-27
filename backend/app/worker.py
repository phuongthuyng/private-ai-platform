"""Background process: indexes documents, reads tickets, invoices and spreadsheets, and runs
approved workflows."""
import asyncio
import logging
from datetime import UTC, datetime
from typing import Any

import httpx
from prometheus_client import start_http_server

from . import automation, events, helpdesk, invoices, jobs, monitoring, sheets, sources, storage
from . import db as database
from .config import settings
from .documents import to_vector
from .gateway import Gateway
from .metrics import JOBS_FINISHED, setup_logging

log = logging.getLogger("worker")
EMBED_BATCH = 8
METRICS_PORT = 9100
_WORKER_LOCK = 7_301_003
JOBS: dict[str, jobs.Handler] = {
    "tickets": helpdesk.assist, "invoices": invoices.read, "sheets": sheets.read,
    "workflows": automation.advance, "incidents": monitoring.analyse,
}


async def index(db: Any, gateway: Gateway, document: Any) -> None:
    path = storage.file_path(document["id"], document["sha256"], document["name"])
    chunks = (await jobs.read_file(path))["chunks"]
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
    except jobs.JobError as e:
        status, error = "failed", str(e)
    except httpx.HTTPError:
        log.exception("embedding document %s", document["id"])
        error = "model_unavailable"
        status = "failed" if document["attempts"] >= jobs.MAX_ATTEMPTS else "queued"
    except Exception:
        log.exception("indexing document %s", document["id"])
        status, error = "failed", "internal_error"
    if status:
        await db.execute(
            "UPDATE documents SET status = $3, error = $4, updated_at = now()"
            " WHERE id = $1 AND sha256 = $2 AND status = 'processing'",
            document["id"], document["sha256"], status, error,
        )
    JOBS_FINISHED.labels("documents", status or "done").inc()
    return True


async def recover(db: Any) -> None:
    """Documents left in 'processing' were cut off by a restart."""
    await db.execute(
        "UPDATE documents SET status = CASE WHEN attempts >= $1 THEN 'failed' ELSE 'queued' END,"
        " error = CASE WHEN attempts >= $1 THEN 'internal_error' END WHERE status = 'processing'",
        jobs.MAX_ATTEMPTS,
    )


async def delete_old_conversations(db: Any) -> None:
    await db.execute(
        "DELETE FROM conversations WHERE updated_at < now() - make_interval(days => $1)",
        settings.conversation_days,
    )


async def delete_unsaved_sheets(db: Any) -> None:
    old = await db.fetch(
        "DELETE FROM sheets WHERE NOT saved AND created_at < now() - interval '1 day' RETURNING id"
    )
    for sheet in old:
        await asyncio.to_thread(storage.keep_only, f"sheets/{sheet['id']}")


async def sync_due(db: Any) -> None:
    due = await db.fetch(
        "SELECT * FROM document_sources WHERE sync_requested OR last_sync_at < $1 ORDER BY id",
        sources.last_scheduled(datetime.now(UTC)),
    )
    for source in due:
        log.info("sync %s: %s", source["path"], await sources.sync(db, source))


async def index_documents(db: Any, gateway: Gateway) -> None:
    while True:
        await sync_due(db)
        await delete_old_conversations(db)
        await delete_unsaved_sheets(db)
        await events.delete_old(db)
        if not await index_next(db, gateway):
            await asyncio.sleep(2)


async def run_jobs(db: Any, gateway: Gateway, *tables: str) -> None:
    while True:
        ran = [await jobs.run_next(db, gateway, table, JOBS[table]) for table in tables]
        if not any(ran):
            await asyncio.sleep(1)


async def run_workflows(db: Any, gateway: Gateway) -> None:
    while True:
        await automation.wake(db)
        if not await jobs.run_next(db, gateway, "workflows", JOBS["workflows"]):
            await asyncio.sleep(1)


async def deliver_events(db: Any) -> None:
    # n8n answers when the message has been sent, which includes its own retries.
    async with httpx.AsyncClient(timeout=60) as client:
        while True:
            if not await events.deliver_next(db, client):
                await asyncio.sleep(2)


async def watch_incidents(db: Any) -> None:
    while settings.prometheus_url:
        try:
            await monitoring.resolve_missed(db)
        except httpx.HTTPError as e:
            log.warning("Prometheus did not answer: %s", e.__class__.__name__)
        await asyncio.sleep(60)


async def main() -> None:
    setup_logging()
    start_http_server(METRICS_PORT)
    db = await database.connect(settings.database_url)
    async with httpx.AsyncClient(
        base_url=settings.ollama_url, timeout=httpx.Timeout(10, read=280)
    ) as client, db.acquire() as lock:
        # Held for the life of the process: a second worker waits instead of competing.
        await lock.execute("SELECT pg_advisory_lock($1)", _WORKER_LOCK)
        gateway = Gateway(db, client, settings)
        await recover(db)
        for table in JOBS:
            await jobs.recover(db, table)
        log.info("ready")
        # Side by side, so an invoice does not wait for a long document, and a
        # spreadsheet, which needs no model, does not wait for an invoice.
        async with asyncio.TaskGroup() as group:
            group.create_task(index_documents(db, gateway))
            group.create_task(run_jobs(db, gateway, "tickets", "invoices"))
            group.create_task(run_jobs(db, gateway, "sheets"))
            group.create_task(run_workflows(db, gateway))
            group.create_task(run_jobs(db, gateway, "incidents"))
            group.create_task(deliver_events(db))
            group.create_task(watch_incidents(db))


if __name__ == "__main__":
    asyncio.run(main())
