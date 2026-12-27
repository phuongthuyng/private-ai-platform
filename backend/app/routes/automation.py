"""What n8n may read: who to remind and of what. It changes nothing, and names things only by
their codes, because the messages leave this application."""
from datetime import date, datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

from fastapi import APIRouter

from ..automation import approvers, code, today
from ..config import settings
from ..deps import Db, require_token

router = APIRouter(prefix="/api/automation", dependencies=[require_token("automation_token")])

APPROVAL_HOURS = 24
INVOICE_DAYS = 3
GRANT_DAYS = 7
FIRST_DAY_DAYS = 2
IDLE_DAYS = 60


def _reminder(kind: str, email: str, name: str, items: list[dict], page: str) -> dict:
    """The key is the same all day, so running a workflow twice sends one message."""
    return {
        "key": f"{kind}:{today().isoformat()}:{email}", "to": email, "name": name,
        "items": items, "url": settings.app_url + page,
    }


async def _users_of(db: Any, app: str) -> list[Any]:
    return await db.fetch(
        "SELECT u.email, u.full_name, u.department_id FROM users u JOIN department_apps a"
        " ON a.department_id = u.department_id AND a.app = $1 WHERE u.is_active ORDER BY u.id",
        app,
    )


@router.get("/approvals")
async def overdue_approvals(db: Db) -> list[dict]:
    """Requests nobody has decided on, for each person who may."""
    waiting = await db.fetch(
        "SELECT * FROM workflows WHERE status = 'waiting'"
        " AND submitted_at < now() - make_interval(hours => $1) ORDER BY submitted_at",
        APPROVAL_HOURS,
    )
    emails = {r["id"]: r["email"] for r in await db.fetch("SELECT id, email FROM users")}
    people: dict[int, tuple[str, list[dict]]] = {}
    for workflow in waiting:
        for person in await approvers(db, workflow):
            _, items = people.setdefault(person["id"], (person["full_name"], []))
            items.append({
                "code": code(workflow["id"]), "kind": workflow["kind"],
                "since": workflow["submitted_at"].isoformat(),
            })
    return [
        _reminder("approvals", emails[i], name, items, "/approvals")
        for i, (name, items) in people.items()
    ]


@router.get("/tickets")
async def overdue_tickets(db: Db) -> list[dict]:
    """To the person working on it, or to the whole helpdesk when there is none."""
    tickets = await db.fetch(
        "SELECT t.id, t.due_at, u.email AS assignee FROM tickets t"
        " LEFT JOIN users u ON u.id = t.assignee_id AND u.is_active"
        " WHERE t.status <> 'done' AND t.due_at < now() ORDER BY t.due_at"
    )
    reminders = []
    for person in await _users_of(db, "helpdesk"):
        items = [
            {"code": f"IT-{t['id']:04d}", "since": t["due_at"].isoformat()}
            for t in tickets if t["assignee"] in (None, person["email"])
        ]
        if items:
            reminders.append(_reminder(
                "tickets", person["email"], person["full_name"], items, "/support/queue"
            ))
    return reminders


@router.get("/invoices")
async def waiting_invoices(db: Db) -> list[dict]:
    invoices = await db.fetch(
        "SELECT department_id, created_at FROM invoices WHERE status = 'review'"
        " AND created_at < now() - make_interval(days => $1) ORDER BY created_at",
        INVOICE_DAYS,
    )
    reminders = []
    for person in await _users_of(db, "invoices"):
        items = [
            {"since": i["created_at"].isoformat()} for i in invoices
            if i["department_id"] == person["department_id"]
        ]
        if items:
            reminders.append(_reminder(
                "invoices", person["email"], person["full_name"], items, "/invoices"
            ))
    return reminders


@router.get("/first-days")
async def unfinished_first_days(db: Db) -> list[dict]:
    """New employees who start soon, or have started, while something is still open."""
    rows = await db.fetch(
        "SELECT id, status, data->>'start_date' AS start_date FROM workflows"
        " WHERE kind = 'onboarding' AND status NOT IN ('done', 'stopped')"
        " AND (data->>'start_date')::date <= $1 ORDER BY 3, id",
        today() + timedelta(days=FIRST_DAY_DAYS),
    )
    items = [
        {"code": code(r["id"]), "status": r["status"], "date": r["start_date"]} for r in rows
    ]
    return [
        _reminder("first-days", p["email"], p["full_name"], items, "/onboarding")
        for p in await _users_of(db, "onboarding")
    ] if items else []


@router.get("/grants")
async def ending_grants(db: Db) -> list[dict]:
    """To the managers of the department whose documents are read."""
    rows = await db.fetch(
        "SELECT u.email, u.full_name, g.workflow_id, g.expires_at FROM document_grants g"
        " JOIN users u ON u.department_id = g.owner_id AND u.role = 'dept_manager'"
        " AND u.is_active WHERE g.expires_at BETWEEN now()"
        " AND now() + make_interval(days => $1) ORDER BY g.expires_at",
        GRANT_DAYS,
    )
    people: dict[str, tuple[str, list[dict]]] = {}
    for r in rows:
        _, items = people.setdefault(r["email"], (r["full_name"], []))
        items.append({"code": code(r["workflow_id"]), "until": r["expires_at"].isoformat()})
    return [
        _reminder("grants", email, name, items, "/approvals")
        for email, (name, items) in people.items()
    ]


@router.get("/idle-accounts")
async def idle_accounts(db: Db) -> list[dict]:
    """Only how many: the names are in the application."""
    idle = await db.fetchval(
        "SELECT count(*) FROM users WHERE is_active"
        " AND coalesce(last_login_at, created_at) < now() - make_interval(days => $1)",
        IDLE_DAYS,
    )
    return [
        {**_reminder("idle-accounts", r["email"], r["full_name"], [], "/admin/users"),
         "count": idle, "days": IDLE_DAYS}
        for r in await db.fetch(
            "SELECT email, full_name FROM users WHERE role = 'admin' AND is_active ORDER BY id"
        )
    ] if idle else []


async def _week(db: Any, start: datetime, end: datetime, department_id: int | None) -> dict:
    row = await db.fetchrow(
        """
        SELECT
            (SELECT count(*) FROM llm_requests r WHERE r.at >= $1 AND r.at < $2
                AND purpose IN ('chat', 'documents') AND status <> 'rejected'
                AND ($3::int IS NULL OR department_id = $3)) AS questions,
            (SELECT count(DISTINCT user_id) FROM llm_requests r WHERE r.at >= $1 AND r.at < $2
                AND purpose IN ('chat', 'documents') AND status <> 'rejected'
                AND ($3::int IS NULL OR department_id = $3)) AS people,
            (SELECT count(*) FROM llm_requests r WHERE r.at >= $1 AND r.at < $2 AND NOT found
                AND ($3::int IS NULL OR department_id = $3)) AS not_found,
            (SELECT count(*) FROM tickets t JOIN users u ON u.id = t.requester_id
                WHERE t.created_at >= $1 AND t.created_at < $2
                AND ($3::int IS NULL OR u.department_id = $3)) AS tickets_opened,
            (SELECT count(*) FROM tickets t JOIN users u ON u.id = t.requester_id
                WHERE t.closed_at >= $1 AND t.closed_at < $2
                AND ($3::int IS NULL OR u.department_id = $3)) AS tickets_closed,
            (SELECT count(*) FROM workflows w WHERE w.finished_at >= $1 AND w.finished_at < $2
                AND w.status = 'done' AND ($3::int IS NULL OR w.department_id = $3))
                AS workflows_done,
            (SELECT count(*) FROM workflows w WHERE w.status = 'waiting'
                AND ($3::int IS NULL OR w.department_id = $3)) AS workflows_waiting
        """,
        start, end, department_id,
    )
    return dict(row)


@router.get("/weekly-report")
async def weekly_report(db: Db) -> list[dict]:
    """Last week, Monday to Sunday: managers get their department, admins the company."""
    monday: date = today() - timedelta(days=today().weekday() + 7)
    zone = ZoneInfo(settings.timezone)
    start = datetime.combine(monday, datetime.min.time(), zone)
    end = datetime.combine(monday + timedelta(days=7), datetime.min.time(), zone)
    readers = await db.fetch(
        "SELECT u.email, u.full_name, u.role, u.department_id, d.name AS department"
        " FROM users u JOIN departments d ON d.id = u.department_id"
        " WHERE u.is_active AND u.role IN ('admin', 'dept_manager') ORDER BY u.id"
    )
    incidents = await db.fetchval(
        "SELECT count(*) FROM incidents WHERE started_at >= $1 AND started_at < $2", start, end
    )
    reports = []
    for r in readers:
        admin = r["role"] == "admin"
        numbers = await _week(db, start, end, None if admin else r["department_id"])
        reports.append({
            "key": f"weekly-report:{monday.isoformat()}:{r['email']}", "to": r["email"],
            "name": r["full_name"], "scope": "Toàn công ty" if admin else r["department"],
            "from": monday.isoformat(), "until": (monday + timedelta(days=6)).isoformat(),
            "numbers": numbers | ({"incidents": incidents} if admin else {}),
            "url": settings.app_url + "/admin/usage",
        })
    return reports

