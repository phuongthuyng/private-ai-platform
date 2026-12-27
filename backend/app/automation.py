"""Workflows with approval: a new employee's first day, access to documents, someone leaving.

Each step and its record are saved in one transaction, so a step that is done is
never run again, whatever happens in between.
"""
import asyncio
import logging
import re
import secrets
import unicodedata
from collections.abc import Awaitable, Callable
from datetime import UTC, date, datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

import httpx
from fastapi import HTTPException

from . import audit, jobs, tools
from .config import settings
from .deps import is_last_admin
from .gateway import Gateway, ModelError
from .helpdesk import due_at
from .rag import plain
from .security import hash_password

log = logging.getLogger("worker")

GRANT_DAYS = 90
RETRY_SECONDS = 5

# Who may decide on a workflow: the managers of the department, or the admins when it
# has no other manager. Never the person who asked, nor the one who gets the access.
# $1 is the department, $2 who asks, $3 who gets the access.
APPROVERS = """
    WITH candidates AS (
        SELECT id, full_name, role, department_id FROM users
        WHERE is_active AND id <> $2 AND id IS DISTINCT FROM $3::int
    ), managers AS (
        SELECT id, full_name FROM candidates WHERE role = 'dept_manager' AND department_id = $1
    )
    SELECT * FROM managers
    UNION ALL
    SELECT id, full_name FROM candidates
    WHERE role = 'admin' AND NOT EXISTS (SELECT 1 FROM managers)
    ORDER BY full_name, id
"""

WELCOME = """Bạn là phòng Nhân sự. Viết một hoặc hai câu ngắn chào mừng nhân viên mới có thông tin \
ở trên.
Gọi người đó là "bạn", giọng thân thiện. Không nhắc ngày giờ, không hứa hẹn, không ký tên."""
# The person reading must not get facts or promises that the model made up, nor a
# letter written as if the new employee sent it.
UNWANTED = re.compile(r"\d|\b(tôi|em|sẽ|trân trọng)\b", re.IGNORECASE)


def code(workflow_id: int) -> str:
    return f"WF-{workflow_id:04d}"


def show_date(value: date) -> str:
    return f"{value:%d/%m/%Y}"


def today() -> date:
    return datetime.now(ZoneInfo(settings.timezone)).date()


async def approvers(db: Any, workflow: Any) -> list[Any]:
    return await db.fetch(
        APPROVERS, workflow["department_id"], workflow["submitted_by"] or 0,
        workflow["data"].get("user_id"),
    )


async def suggest_email(db: Any, full_name: str, domain: str) -> str:
    """Bùi Ngọc Ánh becomes anh.bui@, or anh.bui2@ when that one is taken."""
    text = unicodedata.normalize("NFD", full_name.lower().replace("đ", "d"))
    words = re.findall(r"[a-z0-9]+", "".join(c for c in text if not unicodedata.combining(c)))
    name = f"{words[-1]}.{words[0]}" if len(words) > 1 else "".join(words) or "nhanvien"
    number = 1
    while True:
        email = f"{name}{number if number > 1 else ''}@{domain}"
        if not await db.fetchval("SELECT 1 FROM users WHERE email = $1", email):
            return email
        number += 1


def steps_of(kind: str, data: dict, ticket_id: int | None, names: dict[int, str]) -> list[tuple]:
    """The actions a workflow would run, in order."""
    if kind == "access":
        steps: list[tuple[str, dict]] = [("grant_documents", {
            k: data[k] for k in ("user_id", "person", "department_id", "department", "days")
        })]
        return steps + ([("answer_ticket", {"ticket_id": ticket_id})] if ticket_id else [])
    if kind == "offboarding":
        # What protects the company comes first, what may have to wait for people last.
        return [
            ("lock_account", {"email": data["email"]}),
            ("revoke_access", {}),
            ("return_equipment", {"equipment": data["equipment"]}),
            ("hand_over", {}),
            ("confirm_return", {}),
        ]
    return [
        ("create_account", {"email": data["email"]}),
        *(("request_documents", {"department_id": d, "department": names[d], "days": GRANT_DAYS})
          for d in data["documents"]),
        ("create_ticket", {"equipment": data["equipment"]}),
        ("draft_welcome", {}),
    ]


async def plan(db: Any, gateway: Gateway, workflow: Any) -> dict[str, Any]:
    """Adds what the note asks for to a draft. HR checks it before sending it on."""
    data = workflow["data"]
    creator = await jobs.load_user(db, workflow["created_by"])
    departments = {r["name"]: r["id"] for r in await db.fetch(
        "SELECT id, name FROM departments WHERE id <> $1 ORDER BY name", data["department_id"]
    )}
    found = await tools.read_note(gateway, creator, data["note"], departments)
    return {"data": {**data, **found, "proposed": found}}


# Actions. Each gets the open transaction, the workflow and the step, and returns what
# to keep. Raising JobError undoes everything the step did.

async def _create_account(conn: Any, workflow: Any, step: Any) -> dict:
    data, email = workflow["data"], step["args"]["email"]
    # Nobody knows this password. IT issues a temporary one when handing over the account.
    password_hash = await hash_password(secrets.token_urlsafe(32))
    user_id = await conn.fetchval(
        "INSERT INTO users (email, full_name, password_hash, role, department_id)"
        " VALUES ($1, $2, $3, 'user', $4) ON CONFLICT (email) DO NOTHING RETURNING id",
        email, data["full_name"], password_hash, data["department_id"],
    )
    if not user_id:
        raise jobs.JobError("email_exists")
    await audit.record(
        conn, "user.create", actor=await jobs.load_user(conn, workflow["decided_by"]),
        target=email, role="user", department_id=data["department_id"], via=code(workflow["id"]),
    )
    return {"user_id": user_id, "email": email}


async def _account(conn: Any, workflow_id: int) -> dict | None:
    return await conn.fetchval(
        "SELECT result FROM workflow_steps WHERE workflow_id = $1 AND action = 'create_account'"
        " AND status = 'done'",
        workflow_id,
    )


async def _request_documents(conn: Any, workflow: Any, step: Any) -> dict:
    """Asks the department that owns the documents: this workflow's approver may not decide."""
    account = await _account(conn, workflow["id"])
    if not account:
        raise jobs.JobError("no_account")
    args = step["args"]
    return {"workflow_id": await submit_access(
        conn, workflow["submitted_by"], args["department_id"], account["user_id"], args["days"],
        f"Nhân viên mới, {workflow['data']['position']}, quy trình {code(workflow['id'])}.",
    )}


async def _open_ticket(conn: Any, workflow: Any, title: str, lines: list[str]) -> dict:
    return {"ticket_id": await conn.fetchval(
        "INSERT INTO tickets (requester_id, title, description, due_at)"
        " VALUES ($1, $2, $3, $4) RETURNING id",
        workflow["submitted_by"], title[:120],
        "\n".join([*lines, f"Quy trình {code(workflow['id'])}."]),
        due_at(datetime.now(UTC), "medium"),
    )}


async def _create_ticket(conn: Any, workflow: Any, step: Any) -> dict:
    data, account = workflow["data"], await _account(conn, workflow["id"])
    department = await conn.fetchval(
        "SELECT name FROM departments WHERE id = $1", data["department_id"]
    )
    start = show_date(date.fromisoformat(data["start_date"]))
    return await _open_ticket(conn, workflow, f"Chuẩn bị cho nhân viên mới: {data['full_name']}", [
        f"Nhân viên mới: {data['full_name']}, {data['position']}, {department}.",
        f"Bắt đầu làm việc: {start}.",
        f"Thiết bị: {', '.join(step['args']['equipment']) or 'không yêu cầu'}.",
        f"Tài khoản: {account['email']}. Cấp mật khẩu tạm khi bàn giao."
        if account else "Tài khoản: chưa tạo.",
    ])


async def _grant_documents(conn: Any, workflow: Any, step: Any) -> dict:
    args = step["args"]
    reader = await conn.fetchrow(
        "SELECT email FROM users WHERE id = $1 AND is_active", args["user_id"]
    )
    if not reader:
        raise jobs.JobError("user_inactive")
    expires = datetime.now(UTC) + timedelta(days=args["days"])
    expires = await conn.fetchval(
        "INSERT INTO document_grants (user_id, owner_id, workflow_id, granted_by, expires_at)"
        " VALUES ($1, $2, $3, $4, $5) ON CONFLICT (user_id, owner_id) DO UPDATE SET"
        " workflow_id = $3, granted_by = $4, created_at = now(),"
        " expires_at = greatest(document_grants.expires_at, $5) RETURNING expires_at",
        args["user_id"], args["department_id"], workflow["id"], workflow["decided_by"], expires,
    )
    await audit.record(
        conn, "access.grant", actor=await jobs.load_user(conn, workflow["decided_by"]),
        target=reader["email"], department=args["department"], expires_at=expires.isoformat(),
        via=code(workflow["id"]),
    )
    return {"expires_at": expires.isoformat()}


async def _answer_ticket(conn: Any, workflow: Any, step: Any) -> dict:
    data, ticket_id = workflow["data"], step["args"]["ticket_id"]
    expires = datetime.fromisoformat(await conn.fetchval(
        "SELECT result->>'expires_at' FROM workflow_steps WHERE workflow_id = $1"
        " AND action = 'grant_documents'",
        workflow["id"],
    )).astimezone(ZoneInfo(settings.timezone))
    approver = await jobs.load_user(conn, workflow["decided_by"])
    await conn.execute(
        "INSERT INTO ticket_messages (ticket_id, author_id, content) VALUES ($1, $2, $3)",
        ticket_id, workflow["submitted_by"],
        f"Bạn đã đọc được tài liệu của phòng {data['department']} đến hết {show_date(expires)}."
        f" Người duyệt: {approver.full_name}.",
    )
    await conn.execute(
        "UPDATE tickets SET status = 'done', closed_at = coalesce(closed_at, now()),"
        " assignee_id = coalesce(assignee_id, $2) WHERE id = $1",
        ticket_id, workflow["submitted_by"],
    )
    return {"ticket_id": ticket_id}


def welcome_letter(sentences: str, name: str, facts: list[str]) -> str:
    """The model only writes the warm words. Everything factual comes from the code."""
    warm = [t for t in tools.SENTENCE_END.split(sentences.strip()) if not UNWANTED.search(t)][:2]
    parts = [f"Chào {name},", " ".join(warm), " ".join(facts), "Phòng Nhân sự"]
    return "\n\n".join(p for p in parts if p)


async def _write_welcome(db: Any, gateway: Gateway, workflow: Any) -> dict:
    """Only a draft: HR reads it and sends it."""
    data, account = workflow["data"], await _account(db, workflow["id"])
    department = await db.fetchval(
        "SELECT name FROM departments WHERE id = $1", data["department_id"]
    )
    manager = await jobs.load_user(db, workflow["decided_by"])
    sender = await jobs.load_user(db, workflow["submitted_by"])
    known = plain(f"Vị trí: {data['position']}\nPhòng ban: {department}")
    text = await gateway.complete(sender, "automation", [
        {"role": "user", "content": f"<thong_tin>\n{known}\n</thong_tin>\n\n{WELCOME}"},
    ])
    start = show_date(date.fromisoformat(data["start_date"]))
    return {"text": welcome_letter(text, data["full_name"], [
        f"Bạn bắt đầu làm việc ngày {start}, vị trí {data['position']}, phòng {department}.",
        # Without a manager of its own, the department's request goes to an admin.
        *([f"Người quản lý của bạn là {manager.full_name}."]
          if manager.department_id == data["department_id"] else []),
        *([f"Email công ty của bạn là {account['email']}, bộ phận IT đưa mật khẩu khi bàn giao."]
          if account else []),
    ])}


async def _result(db: Any, workflow_id: int, action: str) -> dict:
    return await db.fetchval(
        "SELECT result FROM workflow_steps WHERE workflow_id = $1 AND action = $2",
        workflow_id, action,
    )


async def _lock_account(conn: Any, workflow: Any, step: Any) -> dict:
    user_id = workflow["data"]["user_id"]
    if await is_last_admin(conn, user_id):
        raise jobs.JobError("last_admin")
    # Noted before the account is locked: afterwards nobody could tell whose they were.
    approvals = [
        w["id"] for w in await conn.fetch("SELECT * FROM workflows WHERE status = 'waiting'")
        if user_id in [a["id"] for a in await approvers(conn, w)]
    ]
    was_active = await conn.fetchval(
        "SELECT is_active FROM users WHERE id = $1 FOR UPDATE", user_id
    )
    await conn.execute("UPDATE users SET is_active = false WHERE id = $1", user_id)
    sessions = await conn.fetch("DELETE FROM sessions WHERE user_id = $1 RETURNING id", user_id)
    await audit.record(
        conn, "user.update", actor=await jobs.load_user(conn, workflow["decided_by"]),
        target=step["args"]["email"], before={"is_active": was_active},
        after={"is_active": False}, via=code(workflow["id"]),
    )
    return {"sessions": len(sessions), "approvals": approvals}


async def _revoke_access(conn: Any, workflow: Any, step: Any) -> dict:
    """Also ends requests for this person that are still open."""
    data = workflow["data"]
    grants = await conn.fetch(
        "DELETE FROM document_grants g USING departments d"
        " WHERE g.user_id = $1 AND d.id = g.owner_id RETURNING d.name",
        data["user_id"],
    )
    stopped = await conn.fetch(
        "UPDATE workflows SET status = 'stopped', finished_at = now(), job_status = 'done'"
        " WHERE kind = 'access' AND (data->>'user_id')::int = $1"
        " AND status NOT IN ('done', 'stopped') RETURNING id",
        data["user_id"],
    )
    actor = await jobs.load_user(conn, workflow["decided_by"])
    for grant in grants:
        await audit.record(
            conn, "access.revoke", actor=actor, target=data["email"], department=grant["name"],
            via=code(workflow["id"]),
        )
    for request in stopped:
        await audit.record(
            conn, "workflow.stop", actor=actor, target=code(request["id"]),
            via=code(workflow["id"]),
        )
    return {"departments": [g["name"] for g in grants], "stopped": len(stopped)}


async def _return_equipment(conn: Any, workflow: Any, step: Any) -> dict:
    data = workflow["data"]
    department = await conn.fetchval(
        "SELECT name FROM departments WHERE id = $1", workflow["department_id"]
    )
    leave = show_date(date.fromisoformat(data["leave_date"]))
    return await _open_ticket(conn, workflow, f"Thu hồi khi nghỉ việc: {data['person']}", [
        f"Nhân viên nghỉ việc: {data['person']}, {department}, từ ngày {leave}.",
        f"Thiết bị cần thu hồi: {', '.join(data['equipment']) or 'chưa ghi, cần kiểm tra lại'}.",
        f"Khóa email và VPN của {data['email']}.",
        "Tài khoản trên hệ thống này đã khóa. Chỉ đóng yêu cầu khi đã làm xong tất cả.",
    ])


async def _hand_over(conn: Any, workflow: Any, step: Any) -> dict:
    """Requests go to whoever may decide now, tickets back to the queue."""
    locked = await _result(conn, workflow["id"], "lock_account")
    waiting = await conn.fetch(
        "SELECT * FROM workflows WHERE id = ANY($1::int[]) AND status = 'waiting' ORDER BY id",
        locked["approvals"],
    )
    names: list[str] = []
    for request in waiting:
        found = [a["full_name"] for a in await approvers(conn, request)]
        if not found:
            raise jobs.JobError("no_approver_left")
        names += [n for n in found if n not in names]
    tickets = await conn.fetch(
        "UPDATE tickets SET assignee_id = NULL WHERE assignee_id = $1 AND status <> 'done'"
        " RETURNING id",
        workflow["data"]["user_id"],
    )
    return {"approvals": len(waiting), "approvers": names, "tickets": len(tickets)}


async def _confirm_return(conn: Any, workflow: Any, step: Any) -> dict:
    return await _result(conn, workflow["id"], "return_equipment")


async def _returned(db: Any, workflow_id: int) -> bool:
    ticket = await _result(db, workflow_id, "return_equipment")
    return await db.fetchval(
        "SELECT status = 'done' FROM tickets WHERE id = $1", ticket["ticket_id"]
    )


ACTIONS: dict[str, Callable[[Any, Any, Any], Awaitable[dict]]] = {
    "create_account": _create_account,
    "request_documents": _request_documents,
    "create_ticket": _create_ticket,
    "grant_documents": _grant_documents,
    "answer_ticket": _answer_ticket,
    "lock_account": _lock_account,
    "revoke_access": _revoke_access,
    "return_equipment": _return_equipment,
    "hand_over": _hand_over,
    "confirm_return": _confirm_return,
}


async def submit_access(
    conn: Any, submitted_by: int, department_id: int, user_id: int, days: int, reason: str,
    ticket_id: int | None = None,
) -> int:
    """Asks the department's manager to let one person read its documents."""
    data = {
        "user_id": user_id, "department_id": department_id, "days": days, "reason": reason,
        "person": await conn.fetchval("SELECT full_name FROM users WHERE id = $1", user_id),
        "department": await conn.fetchval(
            "SELECT name FROM departments WHERE id = $1", department_id
        ),
    }
    workflow = await conn.fetchrow(
        "INSERT INTO workflows (kind, department_id, created_by, ticket_id, data, status,"
        " version, submitted_by, submitted_at, job_status)"
        " VALUES ('access', $1, $2, $3, $4, 'waiting', 1, $2, now(), 'done') RETURNING *",
        department_id, submitted_by, ticket_id, data,
    )
    if not await approvers(conn, workflow):
        raise jobs.JobError("no_approver")
    await write_steps(conn, workflow, {})
    await audit.record(
        conn, "workflow.submit", actor=await jobs.load_user(conn, submitted_by),
        target=code(workflow["id"]), kind="access",
    )
    return workflow["id"]


async def write_steps(conn: Any, workflow: Any, names: dict[int, str]) -> None:
    await conn.execute("DELETE FROM workflow_steps WHERE workflow_id = $1", workflow["id"])
    steps = steps_of(workflow["kind"], workflow["data"], workflow["ticket_id"], names)
    await conn.executemany(
        "INSERT INTO workflow_steps (workflow_id, position, action, args)"
        " VALUES ($1, $2, $3, $4)",
        [(workflow["id"], i, action, args) for i, (action, args) in enumerate(steps, 1)],
    )


async def _locked(conn: Any, workflow_id: int) -> Any:
    """The workflow, if it is approved and was not stopped. Holds it until the commit."""
    return await conn.fetchrow(
        "SELECT * FROM workflows WHERE id = $1 AND status = 'running'"
        " AND decided_by IS NOT NULL FOR UPDATE",
        workflow_id,
    )


async def _run_step(db: Any, gateway: Gateway, workflow: Any, step: Any) -> None:
    # The model may take minutes, so it is asked before the workflow is locked.
    written = (
        await _write_welcome(db, gateway, workflow) if step["action"] == "draft_welcome" else None
    )
    async with db.acquire() as conn, conn.transaction():
        workflow = await _locked(conn, workflow["id"])
        if not workflow:
            return
        result = written or await ACTIONS[step["action"]](conn, workflow, step)
        await conn.execute(
            "UPDATE workflow_steps SET status = 'done', error = NULL, result = $2,"
            " finished_at = now() WHERE id = $1",
            step["id"], result,
        )
        await audit.record(
            conn, "workflow.step", actor=await jobs.load_user(conn, workflow["decided_by"]),
            target=code(workflow["id"]), step=step["action"],
        )


async def _error_of(db: Any, gateway: Gateway, workflow: Any, step: Any) -> str | None:
    """Runs a step. Returns why it failed, after trying again when that could help."""
    for left in reversed(range(jobs.MAX_ATTEMPTS)):
        await db.execute(
            "UPDATE workflow_steps SET attempts = attempts + 1 WHERE id = $1", step["id"]
        )
        try:
            await _run_step(db, gateway, workflow, step)
            return None
        except jobs.JobError as e:
            return str(e)
        except HTTPException as e:
            return e.detail["code"]
        except (httpx.HTTPError, ModelError) as e:
            log.warning("%s %s: %r", code(workflow["id"]), step["action"], e)
            error = str(e) if isinstance(e, ModelError) else "model_unavailable"
            if left:
                await asyncio.sleep(RETRY_SECONDS)
        except Exception:
            log.exception("%s %s", code(workflow["id"]), step["action"])
            return "internal_error"
    return error


async def execute(db: Any, gateway: Gateway, workflow_id: int) -> None:
    """Runs the steps in order until the end, a failure, a stop or a wait for the helpdesk."""
    while workflow := await db.fetchrow(
        "SELECT * FROM workflows WHERE id = $1 AND status = 'running'", workflow_id
    ):
        step = await db.fetchrow(
            "SELECT * FROM workflow_steps WHERE workflow_id = $1 AND status = 'pending'"
            " ORDER BY position LIMIT 1",
            workflow_id,
        )
        if not step:
            await db.execute(
                "UPDATE workflows SET status = 'done', finished_at = now()"
                " WHERE id = $1 AND status = 'running'",
                workflow_id,
            )
            return
        if step["action"] == "confirm_return" and not await _returned(db, workflow_id):
            return
        error = await _error_of(db, gateway, workflow, step)
        if not error:
            continue
        async with db.acquire() as conn, conn.transaction():
            if not await _locked(conn, workflow_id):
                return
            await conn.execute(
                "UPDATE workflow_steps SET status = 'failed', error = $2 WHERE id = $1",
                step["id"], error,
            )
            await conn.execute("UPDATE workflows SET status = 'failed' WHERE id = $1", workflow_id)
            await audit.record(
                conn, "workflow.step_failed", target=code(workflow_id), step=step["action"],
                error=error,
            )


async def wake(db: Any) -> None:
    """Queues what was approved for today, and what waited for a ticket that is now closed."""
    await db.execute(
        "UPDATE workflows SET status = 'running', job_status = 'queued', job_attempts = 0,"
        " job_error = NULL WHERE status = 'scheduled' AND (data->>'leave_date')::date <= $1",
        today(),
    )
    await db.execute(
        "UPDATE workflows w SET job_status = 'queued', job_attempts = 0"
        " FROM workflow_steps s JOIN tickets t ON t.id = (s.result->>'ticket_id')::int"
        " WHERE w.kind = 'offboarding' AND w.status = 'running' AND w.job_status = 'done'"
        " AND s.workflow_id = w.id AND s.action = 'return_equipment' AND t.status = 'done'"
    )


async def advance(db: Any, gateway: Gateway, workflow: Any) -> dict[str, Any]:
    """The worker's job: plans a draft, or runs what was approved."""
    if workflow["status"] == "draft":
        return await plan(db, gateway, workflow)
    await execute(db, gateway, workflow["id"])
    return {}
