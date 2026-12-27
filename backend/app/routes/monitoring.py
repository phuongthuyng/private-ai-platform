"""Health of the servers, their logs, and incidents."""
from datetime import datetime
from typing import Annotated, Any, Literal

import httpx
from fastapi import APIRouter, Query, Response
from pydantic import BaseModel, StringConstraints

from .. import audit, monitoring
from ..config import settings
from ..deps import Admin, ClientIp, Db, api_error, require_token

router = APIRouter()

SELECT = (
    "SELECT i.*, u.full_name AS closed_by_name FROM incidents i"
    " LEFT JOIN users u ON u.id = i.closed_by"
)
HIDDEN = ("fingerprint", "job_attempts")


class Alert(BaseModel):
    status: Literal["firing", "resolved"]
    labels: dict[str, str]
    annotations: dict[str, str] = {}
    fingerprint: str
    startsAt: datetime
    endsAt: datetime


class Alerts(BaseModel):
    alerts: list[Alert]


class Conclusion(BaseModel):
    text: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1_000)
    ]


@router.post(
    "/internal/alerts", status_code=204, dependencies=[require_token("alert_token")],
)
async def receive_alerts(body: Alerts, db: Db) -> None:
    """From Alertmanager, which sends an alert again until this answers."""
    async with db.acquire() as conn, conn.transaction():
        for alert in body.alerts:
            await monitoring.report(conn, alert.model_dump())


@router.get("/api/admin/session", status_code=204)
async def check_admin(admin: Admin, response: Response) -> None:
    """nginx asks this before it lets someone open Grafana."""
    response.headers["X-User"] = admin.email


@router.get("/api/admin/monitoring")
async def overview(_: Admin) -> dict:
    if not settings.prometheus_url:
        return {"enabled": False}
    try:
        return {"enabled": True, **await monitoring.overview()}
    except httpx.HTTPError:
        raise api_error(503, "monitoring_unavailable") from None


@router.get("/api/admin/logs")
async def logs(
    _: Admin, service: Literal[monitoring.SERVICES] | None = None, problems: bool = False,
    limit: int = Query(50, ge=1, le=200),
) -> list[dict]:
    if not settings.loki_url:
        return []
    try:
        return await monitoring.logs(service, problems, limit=limit)
    except httpx.HTTPError:
        raise api_error(503, "monitoring_unavailable") from None


def _shown(incident: Any) -> dict:
    return {k: v for k, v in incident.items() if k not in HIDDEN}


@router.get("/api/admin/incidents")
async def list_incidents(_: Admin, db: Db) -> list[dict]:
    """Those still going on first, then the latest."""
    rows = await db.fetch(
        f"{SELECT} ORDER BY i.status = 'open' DESC, i.started_at DESC, i.id DESC LIMIT 100"
    )
    return [{k: v for k, v in _shown(r).items() if k != "evidence"} for r in rows]


@router.get("/api/admin/incidents/summary")
async def summary(_: Admin, db: Db) -> dict:
    """For the number in the menu."""
    return {"open": await db.fetchval("SELECT count(*) FROM incidents WHERE status = 'open'")}


@router.get("/api/admin/incidents/{incident_id}")
async def get_incident(incident_id: int, _: Admin, db: Db) -> dict:
    row = await db.fetchrow(f"{SELECT} WHERE i.id = $1", incident_id)
    if not row:
        raise api_error(404, "not_found")
    return {**_shown(row), "steps": monitoring.STEPS.get(row["alert"], [])}


@router.post("/api/admin/incidents/{incident_id}/close", status_code=204)
async def close(
    incident_id: int, body: Conclusion, admin: Admin, db: Db, ip: ClientIp
) -> None:
    """Writes down the cause. Only possible once the alert has ended."""
    async with db.acquire() as conn, conn.transaction():
        status = await conn.fetchval(
            "SELECT status FROM incidents WHERE id = $1 FOR UPDATE", incident_id
        )
        if not status:
            raise api_error(404, "not_found")
        if status == "open":
            raise api_error(409, "incident_open")
        await conn.execute(
            "UPDATE incidents SET status = 'closed', conclusion = $2, closed_by = $3,"
            " closed_at = now() WHERE id = $1",
            incident_id, body.text, admin.id,
        )
        await audit.record(
            conn, "incident.close", actor=admin, target=monitoring.code(incident_id), ip=ip
        )
