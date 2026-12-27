"""Numbers for Prometheus, and one log line per request."""
import logging
import shutil
import time
from contextlib import suppress
from typing import Any

from prometheus_client import Counter, Gauge, Histogram
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from .config import settings
from .events import MAX_AGE_DAYS

log = logging.getLogger("http")

REQUESTS = Counter("http_requests_total", "Requests answered", ["method", "route", "status"])
DURATION = Histogram(
    "http_request_duration_seconds", "Time until the whole answer was sent", ["route"],
    buckets=(0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60, 120, 300),
)
MODEL_DURATION = Histogram(
    "model_request_duration_seconds", "Time for one model request, waiting included",
    ["purpose", "status"], buckets=(1, 2, 5, 10, 20, 30, 60, 120, 300),
)
MODEL_TOKENS = Counter("model_tokens_total", "Tokens read and written", ["kind"])
JOBS_FINISHED = Counter("jobs_finished_total", "Background jobs finished", ["queue", "status"])

JOBS_QUEUED = Gauge("jobs_queued", "Background jobs waiting", ["queue"])
EVENTS_WAITING = Gauge("events_waiting", "Events not delivered yet")
EVENTS_OLDEST = Gauge("events_oldest_seconds", "Age of the oldest event not delivered yet")
DEPENDENCY_UP = Gauge("dependency_up", "1 when the service answers", ["name"])
DEPENDENCY_INFO = Gauge("dependency_info", "Version of a service", ["name", "version"])
DATABASE_STARTED = Gauge("database_start_time_seconds", "When the database was started")
DISK_SIZE = Gauge("disk_size_bytes", "Size of the disk that holds the documents")
DISK_AVAILABLE = Gauge("disk_available_bytes", "Free space on the same disk")
APP_INFO = Gauge("app_build_info", "Version of the application", ["version"])

QUEUES = ("documents", "tickets", "invoices", "sheets", "workflows", "incidents")
UNLOGGED = ("/health/live", "/metrics")


def setup_logging() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)


class RequestMetrics:
    """Plain ASGI, so that streamed answers are measured to the end and never buffered."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or scope["path"] in UNLOGGED:
            return await self.app(scope, receive, send)
        started, status = time.monotonic(), 500

        async def count(message: Message) -> None:
            nonlocal status
            if message["type"] == "http.response.start":
                status = message["status"]
            await send(message)

        try:
            await self.app(scope, receive, count)
        finally:
            seconds = time.monotonic() - started
            # The pattern, not the address: one series per endpoint instead of one per ticket.
            route = getattr(scope.get("route"), "path", "other")
            REQUESTS.labels(scope["method"], route, status).inc()
            DURATION.labels(route).observe(seconds)
            # Without the query string, which may hold what somebody typed.
            log.log(
                logging.ERROR if status >= 500 else logging.INFO,
                "%s %s %s %.2fs", scope["method"], scope["path"], status, seconds,
            )


async def refresh(db: Any, checks: dict[str, str], versions: dict[str, str]) -> None:
    """Reads what only the database knows, when Prometheus asks."""
    for name in ("postgres", "ollama"):
        DEPENDENCY_UP.labels(name).set(checks.get(name) == "ok")
    DEPENDENCY_INFO.clear()
    for name, version in versions.items():
        DEPENDENCY_INFO.labels(name, version).set(1)
    # Docker keeps the volumes of the database and the documents on one disk.
    with suppress(FileNotFoundError):
        disk = shutil.disk_usage(settings.documents_dir)
        DISK_SIZE.set(disk.total)
        DISK_AVAILABLE.set(disk.free)
    if checks.get("postgres") != "ok":
        return
    for queue in QUEUES:
        column = "status" if queue == "documents" else "job_status"
        JOBS_QUEUED.labels(queue).set(await db.fetchval(
            f"SELECT count(*) FROM {queue} WHERE {column} IN ('queued', 'processing')"
        ))
    waiting = await db.fetchrow(
        "SELECT count(*) AS n, coalesce(extract(epoch FROM now() - min(created_at)), 0)::float"
        " AS age FROM events WHERE delivered_at IS NULL"
        " AND created_at > now() - make_interval(days => $1)",
        MAX_AGE_DAYS,
    )
    EVENTS_WAITING.set(waiting["n"])
    EVENTS_OLDEST.set(waiting["age"])
    DATABASE_STARTED.set(await db.fetchval(
        "SELECT extract(epoch FROM pg_postmaster_start_time())::float"
    ))
