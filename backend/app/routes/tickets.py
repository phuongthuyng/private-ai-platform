"""IT support: people report problems, the helpdesk answers them."""
from datetime import UTC, datetime
from typing import Annotated, Any, Literal

import asyncpg
from fastapi import APIRouter
from pydantic import BaseModel, StringConstraints

from .. import audit
from ..deps import ClientIp, CurrentUser, Db, User, api_error, can_use, require_app
from ..helpdesk import Category, Priority, due_at

router = APIRouter(prefix="/api/tickets")
Agent = Annotated[User, require_app("helpdesk")]

FIELDS = """
    SELECT t.*, u.full_name AS requester, d.name AS department, a.full_name AS assignee
    FROM tickets t JOIN users u ON u.id = t.requester_id
    JOIN departments d ON d.id = u.department_id
    LEFT JOIN users a ON a.id = t.assignee_id
"""
# What the person who sent the ticket does not see.
HELPDESK_ONLY = ("ai", "job_status", "job_error")


class TicketCreate(BaseModel):
    title: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)
    ]
    description: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=4_000)
    ]
    device: Annotated[str, StringConstraints(strip_whitespace=True, max_length=60)] | None = None


class TicketUpdate(BaseModel):
    category: Category = "other"
    priority: Priority = "medium"
    status: Literal["new", "in_progress", "done"] = "new"
    assignee_id: int | None = None


class MessageCreate(BaseModel):
    content: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=4_000)
    ]
    internal: bool = False


def _code(ticket_id: int) -> str:
    return f"IT-{ticket_id:04d}"


def _shown(ticket: asyncpg.Record, agent: bool) -> dict:
    hidden = {"job_attempts", *(() if agent else HELPDESK_ONLY)}
    return {k: v for k, v in ticket.items() if k not in hidden}


async def _get(db: Any, user: User, ticket_id: int) -> asyncpg.Record:
    """404 for other people's tickets, so their existence is not revealed."""
    ticket = await db.fetchrow(FIELDS + " WHERE t.id = $1", ticket_id)
    if not ticket or (ticket["requester_id"] != user.id and not can_use(user, "helpdesk")):
        raise api_error(404, "not_found")
    return ticket


@router.get("")
async def list_tickets(
    user: CurrentUser, db: Db, scope: Literal["mine", "queue"] = "mine", closed: bool = False
) -> list[dict]:
    """"mine" lists what the user sent, "queue" everyone's open or closed tickets."""
    if scope == "queue":
        if not can_use(user, "helpdesk"):
            raise api_error(403, "forbidden")
        where = "t.status = 'done'" if closed else "t.status <> 'done'"
        order = "t.closed_at DESC" if closed else "t.due_at"
        rows = await db.fetch(f"{FIELDS} WHERE {where} ORDER BY {order}, t.id LIMIT 200")
        return [_shown(r, True) for r in rows]
    rows = await db.fetch(
        FIELDS + " WHERE t.requester_id = $1 ORDER BY t.id DESC LIMIT 100", user.id
    )
    return [_shown(r, False) for r in rows]


@router.get("/summary")
async def summary(user: CurrentUser, db: Db) -> dict:
    """Open tickets, for the number in the menu."""
    return {
        "mine": await db.fetchval(
            "SELECT count(*) FROM tickets WHERE requester_id = $1 AND status <> 'done'", user.id
        ),
        "queue": await db.fetchval("SELECT count(*) FROM tickets WHERE status <> 'done'")
        if can_use(user, "helpdesk") else None,
    }


@router.get("/agents")
async def agents(_: Agent, db: Db) -> list[dict]:
    rows = await db.fetch(
        "SELECT u.id, u.full_name FROM users u JOIN department_apps a"
        " ON a.department_id = u.department_id AND a.app = 'helpdesk'"
        " WHERE u.is_active ORDER BY u.full_name, u.id"
    )
    return [dict(r) for r in rows]


@router.post("", status_code=201)
async def create_ticket(body: TicketCreate, user: CurrentUser, db: Db, ip: ClientIp) -> dict:
    async with db.acquire() as conn, conn.transaction():
        ticket_id = await conn.fetchval(
            "INSERT INTO tickets (requester_id, title, description, device, due_at)"
            " VALUES ($1, $2, $3, $4, $5) RETURNING id",
            user.id, body.title, body.description, body.device or None,
            due_at(datetime.now(UTC), "medium"),
        )
        await audit.record(conn, "ticket.create", actor=user, target=_code(ticket_id), ip=ip)
    return _shown(await _get(db, user, ticket_id), False)


@router.get("/{ticket_id}")
async def get_ticket(ticket_id: int, user: CurrentUser, db: Db) -> dict:
    ticket = await _get(db, user, ticket_id)
    agent = can_use(user, "helpdesk")
    messages = await db.fetch(
        "SELECT m.id, m.content, m.internal, m.created_at, m.author_id, u.full_name AS author"
        " FROM ticket_messages m JOIN users u ON u.id = m.author_id"
        " WHERE m.ticket_id = $1 AND (NOT m.internal OR $2) ORDER BY m.id",
        ticket_id, agent,
    )
    similar = await db.fetchval(
        "SELECT count(*) FROM tickets WHERE id <> $1 AND category = $2"
        " AND created_at > now() - interval '30 days'",
        ticket_id, ticket["category"] or ticket["ai"].get("category"),
    ) if agent else None
    return {
        **_shown(ticket, agent), "messages": [dict(m) for m in messages], "similar": similar,
    }


@router.patch("/{ticket_id}")
async def update_ticket(
    ticket_id: int, body: TicketUpdate, user: CurrentUser, db: Db, ip: ClientIp
) -> dict:
    """The helpdesk changes anything; the person who sent it can only close it."""
    changes = body.model_dump(exclude_unset=True)
    async with db.acquire() as conn, conn.transaction():
        await conn.execute("SELECT 1 FROM tickets WHERE id = $1 FOR UPDATE", ticket_id)
        ticket = await _get(conn, user, ticket_id)
        agent = can_use(user, "helpdesk")
        if not agent and changes != {"status": "done"}:
            raise api_error(403, "forbidden")
        if not agent and await conn.fetchval(
            "SELECT 1 FROM workflow_steps WHERE action = 'return_equipment'"
            " AND (result->>'ticket_id')::int = $1", ticket_id,
        ):
            # Closing it says that the equipment is back and the accounts are locked.
            raise api_error(403, "helpdesk_confirms")
        if changes.get("assignee_id") and not await conn.fetchval(
            "SELECT 1 FROM users u JOIN department_apps a ON a.department_id = u.department_id"
            " WHERE u.id = $1 AND u.is_active AND a.app = 'helpdesk'",
            changes["assignee_id"],
        ):
            raise api_error(422, "not_an_agent")
        new = {k: ticket[k] for k in ("category", "priority", "status", "assignee_id")} | changes
        due = due_at(ticket["created_at"], new["priority"] or "medium")
        await conn.execute(
            "UPDATE tickets SET category = $2, priority = $3, status = $4, assignee_id = $5,"
            " due_at = $6, closed_at = CASE WHEN $4 = 'done' THEN coalesce(closed_at, now()) END"
            " WHERE id = $1",
            ticket_id, new["category"], new["priority"], new["status"], new["assignee_id"], due,
        )
        await audit.record(
            conn, "ticket.update", actor=user, target=_code(ticket_id), ip=ip,
            before={k: ticket[k] for k in changes}, after=changes,
        )
    return _shown(await _get(db, user, ticket_id), agent)


@router.post("/{ticket_id}/messages", status_code=201)
async def add_message(
    ticket_id: int, body: MessageCreate, user: CurrentUser, db: Db
) -> dict:
    async with db.acquire() as conn, conn.transaction():
        await conn.execute("SELECT 1 FROM tickets WHERE id = $1 FOR UPDATE", ticket_id)
        ticket = await _get(conn, user, ticket_id)
        if body.internal and not can_use(user, "helpdesk"):
            raise api_error(403, "forbidden")
        message_id = await conn.fetchval(
            "INSERT INTO ticket_messages (ticket_id, author_id, content, internal)"
            " VALUES ($1, $2, $3, $4) RETURNING id",
            ticket_id, user.id, body.content, body.internal,
        )
        if user.id == ticket["requester_id"]:
            # Writing again means it is not solved yet.
            await conn.execute(
                "UPDATE tickets SET status = 'in_progress', closed_at = NULL"
                " WHERE id = $1 AND status = 'done'",
                ticket_id,
            )
        elif not body.internal:
            await conn.execute(
                "UPDATE tickets SET assignee_id = coalesce(assignee_id, $2),"
                " status = CASE status WHEN 'new' THEN 'in_progress' ELSE status END"
                " WHERE id = $1",
                ticket_id, user.id,
            )
    return {"id": message_id}


@router.post("/{ticket_id}/draft", status_code=202)
async def redraft(ticket_id: int, _: Agent, db: Db) -> None:
    """Asks for the suggestions again, for example after a guide was added."""
    if not await db.fetchval(
        "UPDATE tickets SET job_status = 'queued', job_attempts = 0, job_error = NULL"
        " WHERE id = $1 RETURNING id",
        ticket_id,
    ):
        raise api_error(404, "not_found")
