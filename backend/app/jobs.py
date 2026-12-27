"""Short background jobs. A table with job_* columns is its own queue."""
import asyncio
import json
import logging
import sys
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Any

import httpx
from fastapi import HTTPException

from .config import settings
from .deps import User
from .gateway import Gateway, ModelError
from .metrics import JOBS_FINISHED

log = logging.getLogger("worker")
MAX_ATTEMPTS = 3

# Takes the row and returns the columns to save.
Handler = Callable[[Any, Gateway, Any], Awaitable[dict[str, Any]]]


class JobError(Exception):
    """Permanent: trying again would give the same result. The message is an error code."""


async def read_file(path: Path, mode: str = "chunks") -> dict:
    """Runs app.extract in a process of its own."""
    process = await asyncio.create_subprocess_exec(
        sys.executable, "-m", "app.extract", str(path), mode,
        stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
    )
    try:
        out, err = await asyncio.wait_for(process.communicate(), settings.extract_timeout)
    except TimeoutError:
        raise JobError("took_too_long") from None
    finally:
        if process.returncode is None:
            process.kill()
            await process.wait()
    if process.returncode:
        log.error("extract %s: %s", path, err.decode(errors="replace")[-1000:])
        raise JobError("unreadable_file")
    result = json.loads(out)
    if "error" in result:
        raise JobError(result["error"])
    return result


async def load_user(db: Any, user_id: int) -> User:
    """The person a job is done for: their rights and their department's quota apply."""
    row = await db.fetchrow(
        "SELECT u.id, u.email, u.full_name, u.role, u.department_id, d.name AS department,"
        " u.must_change_password FROM users u JOIN departments d ON d.id = u.department_id"
        " WHERE u.id = $1",
        user_id,
    )
    return User(**row)


async def run_next(db: Any, gateway: Gateway, table: str, handler: Handler) -> bool:
    """Runs one queued job of a table. Returns False when there is none."""
    row = await db.fetchrow(
        f"UPDATE {table} SET job_status = 'processing', job_attempts = job_attempts + 1"
        f" WHERE id = (SELECT id FROM {table} WHERE job_status = 'queued' ORDER BY id LIMIT 1)"
        " RETURNING *"
    )
    if not row:
        return False
    values: dict[str, Any] = {}
    status, error = "done", None
    try:
        values = await handler(db, gateway, row)
    except JobError as e:
        status, error = "failed", str(e)
    except HTTPException as e:
        # The gateway refuses with the same codes as for a question.
        status, error = "failed", e.detail["code"]
    except (httpx.HTTPError, ModelError) as e:
        log.warning("%s %s: %r", table, row["id"], e)
        error = str(e) if isinstance(e, ModelError) else "model_unavailable"
        status = "failed" if row["job_attempts"] >= MAX_ATTEMPTS else "queued"
    except Exception:
        log.exception("%s %s", table, row["id"])
        status, error = "failed", "internal_error"
    values |= {"job_status": status, "job_error": error}
    JOBS_FINISHED.labels(table, status).inc()
    changes = ", ".join(f"{column} = ${i}" for i, column in enumerate(values, 2))
    # Skipped when it was deleted or queued again meanwhile.
    await db.execute(
        f"UPDATE {table} SET {changes} WHERE id = $1 AND job_status = 'processing'",
        row["id"], *values.values(),
    )
    return True


async def recover(db: Any, table: str) -> None:
    """Jobs left in 'processing' were cut off by a restart."""
    await db.execute(
        f"UPDATE {table} SET"
        " job_status = CASE WHEN job_attempts >= $1 THEN 'failed' ELSE 'queued' END,"
        " job_error = CASE WHEN job_attempts >= $1 THEN 'internal_error' END"
        " WHERE job_status = 'processing'",
        MAX_ATTEMPTS,
    )
