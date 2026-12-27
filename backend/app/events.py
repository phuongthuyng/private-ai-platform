"""Outbox: what other systems are told, kept until they have received it."""
import logging
from typing import Any

import httpx

from .config import settings

log = logging.getLogger("worker")
# After this long the news is old, and people have seen it in the application.
MAX_AGE_DAYS = 3
KEEP_DAYS = 30
FIRST_RETRY_SECONDS = 10
LAST_RETRY_SECONDS = 3600


async def emit(conn: Any, key: str, kind: str, data: dict) -> None:
    """Call it inside the transaction of the change, so that both are saved or neither is."""
    if settings.n8n_url:
        await conn.execute(
            "INSERT INTO events (key, type, data) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING",
            key, kind, data,
        )


async def deliver_next(db: Any, client: httpx.AsyncClient) -> bool:
    """Sends the oldest event that is due. Returns False when there is none."""
    event = await db.fetchrow(
        "SELECT * FROM events WHERE delivered_at IS NULL AND next_attempt_at <= now()"
        " AND created_at > now() - make_interval(days => $1) ORDER BY id LIMIT 1",
        MAX_AGE_DAYS,
    )
    if not event:
        return False
    try:
        response = await client.post(
            f"{settings.n8n_url}/webhook/{event['type']}",
            json={"key": event["key"], "type": event["type"], **event["data"]},
            headers={"X-Webhook-Token": settings.webhook_token},
        )
        response.raise_for_status()
    except httpx.HTTPError as e:
        error = (
            f"http_{e.response.status_code}" if isinstance(e, httpx.HTTPStatusError)
            else type(e).__name__
        )
        log.warning("event %s not delivered: %s", event["key"], error)
        wait = min(FIRST_RETRY_SECONDS * 2 ** event["attempts"], LAST_RETRY_SECONDS)
        await db.execute(
            "UPDATE events SET attempts = attempts + 1, last_error = $2,"
            " next_attempt_at = now() + make_interval(secs => $3) WHERE id = $1",
            event["id"], error, wait,
        )
        return True
    await db.execute(
        "UPDATE events SET attempts = attempts + 1, delivered_at = now(), last_error = NULL"
        " WHERE id = $1",
        event["id"],
    )
    return True


async def delete_old(db: Any) -> None:
    await db.execute(
        "DELETE FROM events WHERE created_at < now() - make_interval(days => $1)", KEEP_DAYS
    )
