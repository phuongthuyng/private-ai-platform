"""Keeps documents in step with folders on the company file share."""
import asyncio
import logging
import os
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

from . import audit, storage
from .config import settings
from .documents import store_version

log = logging.getLogger(__name__)


class SourceError(Exception):
    pass


def resolve(path: str) -> Path:
    root = Path(settings.sources_dir).resolve()
    folder = (root / path).resolve()
    if not folder.is_relative_to(root) or folder == root:
        raise SourceError("path_outside_share")
    return folder


def scan(folder: Path) -> dict[str, Path]:
    """Supported files by relative path. Links are skipped: they could point anywhere."""
    if not folder.is_dir():
        raise SourceError("folder_not_found")

    def stop(error: OSError) -> None:
        # A folder that cannot be listed must not look like a folder without files.
        raise error

    files = {}
    for base, folders, names in os.walk(folder, onerror=stop, followlinks=False):
        folders[:] = [f for f in folders if not f.startswith(".")]
        for name in names:
            path = Path(base) / name
            if (
                not name.startswith((".", "~$"))
                and path.suffix.lower() in storage.SIGNATURES
                and not path.is_symlink()
            ):
                files[path.relative_to(folder).as_posix()] = path
    return files


async def sync(db: Any, source: Any) -> dict[str, int]:
    """Adds new files, queues changed ones and removes documents whose file is gone."""
    counts = {"added": 0, "changed": 0, "removed": 0, "skipped": 0}
    error = None
    try:
        files = await asyncio.to_thread(scan, resolve(source["path"]))
        known = {r["source_path"]: r for r in await db.fetch(
            "SELECT * FROM documents WHERE source_id = $1", source["id"])}
        # An unmounted share looks like an empty folder. Keep what we have.
        if known and not files:
            raise SourceError("folder_empty")
        for relative, path in files.items():
            if path.stat().st_size > settings.max_upload_mb * 1024 * 1024:
                counts["skipped"] += 1
                continue
            data = await asyncio.to_thread(path.read_bytes)
            existing = known.get(relative)
            if existing and existing["sha256"] == storage.digest(data):
                continue
            if not storage.is_supported(path.name, data[:8]):
                counts["skipped"] += 1
                continue
            async with db.acquire() as conn, conn.transaction():
                await store_version(conn, existing, data, {
                    "name": path.name, "source_id": source["id"], "source_path": relative,
                    "department_id": source["department_id"],
                    "company_wide": source["company_wide"],
                    "confidentiality": source["confidentiality"],
                })
            counts["changed" if existing else "added"] += 1
        for relative in known.keys() - files.keys():
            await db.execute("DELETE FROM documents WHERE id = $1", known[relative]["id"])
            await asyncio.to_thread(storage.keep_only, known[relative]["id"])
            counts["removed"] += 1
    except SourceError as e:
        error = str(e)
    except OSError as e:
        log.warning("source %s: %s", source["path"], e)
        error = "access_denied" if isinstance(e, PermissionError) else "read_error"
    await db.execute(
        "UPDATE document_sources SET last_sync_at = now(), last_error = $2,"
        " sync_requested = false WHERE id = $1",
        source["id"], error,
    )
    if error or any(counts.values()):
        detail = counts | ({"error": error} if error else {})
        await audit.record(db, "source.sync", target=source["path"], **detail)
    return counts


def last_scheduled(now: datetime) -> datetime:
    """The latest sync time that has already passed, today or yesterday."""
    local = now.astimezone(ZoneInfo(settings.timezone))
    times = [t.strip().split(":") for t in settings.sync_times.split(",")]
    slots = [
        local.replace(hour=int(h), minute=int(m), second=0, microsecond=0) - timedelta(days=d)
        for h, m in times for d in (0, 1)
    ]
    return max(s for s in slots if s <= local)
