"""New and leaving employees, approvals, and access to other departments' documents."""
from datetime import date
from typing import Annotated, Any, Literal

import asyncpg
from fastapi import APIRouter
from pydantic import BaseModel, Field, StringConstraints

from .. import audit
from ..automation import (
    APPROVERS,
    approvers,
    code,
    steps_of,
    submit_access,
    suggest_email,
    today,
    write_steps,
)
from ..deps import (
    ClientIp,
    CurrentUser,
    Db,
    Manager,
    User,
    api_error,
    can_use,
    is_last_admin,
    require_app,
)
from ..jobs import JobError
from .people import Email

router = APIRouter(prefix="/api")
HR = Annotated[User, require_app("onboarding")]
Agent = Annotated[User, require_app("helpdesk")]

Line = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
Item = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]
Text = Annotated[str, StringConstraints(strip_whitespace=True, max_length=1_000)]
Reason = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]

LISTING = f"""
    SELECT w.*, d.name AS department, c.full_name AS created_by_name,
           s.full_name AS submitted_by_name, a.full_name AS decided_by_name,
           (SELECT count(*) FROM workflow_steps WHERE workflow_id = w.id) AS step_count,
           (SELECT count(*) FROM workflow_steps WHERE workflow_id = w.id
               AND status IN ('done', 'skipped')) AS steps_finished,
           w.status = 'waiting' AND $1 IN (SELECT id FROM (
               {APPROVERS.replace("$1", "w.department_id").replace("$2", "w.submitted_by")
                .replace("$3::int", "(w.data->>'user_id')::int")}) p) AS can_decide
    FROM workflows w JOIN departments d ON d.id = w.department_id
    JOIN users c ON c.id = w.created_by
    LEFT JOIN users s ON s.id = w.submitted_by LEFT JOIN users a ON a.id = w.decided_by
"""
EDITABLE = ("draft", "rejected")
OPEN = ("draft", "waiting", "rejected", "scheduled", "running", "failed")


class NewEmployee(BaseModel):
    full_name: Line
    position: Line
    department_id: int
    start_date: date
    contract: Line
    note: Text = ""


class NewEmployeeUpdate(NewEmployee):
    email: Email
    equipment: list[Item] = Field(max_length=10)
    documents: set[int] = Field(max_length=20)


class Leaving(BaseModel):
    leave_date: date
    reason: Reason
    equipment: list[Item] = Field(default=[], max_length=10)


class NewLeaving(Leaving):
    user_id: int


class Decision(BaseModel):
    approve: bool
    # The version on the screen, so that nobody approves something else.
    version: int
    note: Text = ""


class Retry(BaseModel):
    email: Email | None = None


class Skip(BaseModel):
    reason: Reason


class AccessRequest(BaseModel):
    department_id: int
    days: Literal[30, 90, 180, 365] = 90
    reason: Reason


def _manages(user: User, workflow: Any) -> bool:
    if workflow["kind"] == "onboarding":
        return can_use(user, "onboarding")
    if workflow["kind"] == "offboarding":
        # Not even someone from HR looks after their own.
        return can_use(user, "onboarding") and workflow["data"]["user_id"] != user.id
    return can_use(user, "helpdesk") or workflow["submitted_by"] == user.id


async def _get(db: Any, user: User, workflow_id: int) -> asyncpg.Record:
    """404 for people it does not concern, so its existence is not revealed."""
    workflow = await db.fetchrow(LISTING + " WHERE w.id = $2", user.id, workflow_id)
    if not workflow or not (
        _manages(user, workflow) or workflow["can_decide"] or workflow["decided_by"] == user.id
    ):
        raise api_error(404, "not_found")
    return workflow


async def _managed(conn: Any, user: User, workflow_id: int, *statuses: str) -> asyncpg.Record:
    """Locks a workflow this person looks after, in one of the statuses."""
    await conn.execute("SELECT 1 FROM workflows WHERE id = $1 FOR UPDATE", workflow_id)
    workflow = await _get(conn, user, workflow_id)
    if not _manages(user, workflow):
        raise api_error(403, "forbidden")
    if workflow["status"] not in statuses:
        raise api_error(409, "workflow_changed")
    return workflow


def _shown(workflow: asyncpg.Record, user: User) -> dict:
    return {
        **{k: v for k, v in workflow.items() if k != "job_attempts"},
        "can_manage": _manages(user, workflow),
    }


async def _names(db: Any) -> dict[int, str]:
    return {r["id"]: r["name"] for r in await db.fetch("SELECT id, name FROM departments")}


@router.get("/workflows")
async def list_workflows(
    user: CurrentUser, db: Db, scope: Literal["onboarding", "offboarding", "waiting", "decided"]
) -> list[dict]:
    """Who starts or leaves, for HR; what waits for this person; what this person decided."""
    if scope in ("onboarding", "offboarding"):
        if not can_use(user, "onboarding"):
            raise api_error(403, "forbidden")
        where = f"kind = '{scope}' ORDER BY id DESC"
    elif scope == "waiting":
        where = "can_decide ORDER BY submitted_at, id"
    else:
        where = "decided_by = $1 AND status <> 'waiting' ORDER BY decided_at DESC, id DESC"
    rows = await db.fetch(f"SELECT * FROM ({LISTING}) w WHERE {where} LIMIT 200", user.id)
    return [
        _shown(r, user) for r in rows if scope != "offboarding" or _manages(user, r)
    ]


@router.get("/workflows/summary")
async def summary(user: CurrentUser, db: Db) -> dict:
    """For the number in the menu."""
    return {"waiting": await db.fetchval(
        f"SELECT count(*) FROM ({LISTING}) w WHERE can_decide", user.id
    )}


@router.get("/workflows/departments")
async def list_departments(user: CurrentUser, db: Db) -> list[dict]:
    """To choose from when asking for something. Names only."""
    if not (can_use(user, "onboarding") or can_use(user, "helpdesk")):
        raise api_error(403, "forbidden")
    return [dict(r) for r in await db.fetch("SELECT id, name FROM departments ORDER BY name")]


@router.get("/workflows/{workflow_id}")
async def get_workflow(workflow_id: int, user: CurrentUser, db: Db) -> dict:
    workflow = await _get(db, user, workflow_id)
    if workflow["status"] == "draft":
        planned = steps_of(workflow["kind"], workflow["data"], None, await _names(db))
        steps = [
            {"id": -i, "action": action, "args": args, "status": "pending", "attempts": 0,
             "error": None, "result": {}, "skip_reason": None, "finished_at": None}
            for i, (action, args) in enumerate(planned, 1)
        ]
    else:
        steps = [dict(r) for r in await db.fetch(
            "SELECT s.id, s.action, s.args, s.status, s.attempts, s.error, s.result,"
            " s.skip_reason, s.finished_at, w.status AS request_status"
            " FROM workflow_steps s LEFT JOIN workflows w"
            " ON w.id = (s.result->>'workflow_id')::int"
            " WHERE s.workflow_id = $1 ORDER BY s.position",
            workflow_id,
        )]
    data = workflow["data"]
    access = leaver = None
    if workflow["kind"] == "offboarding":
        leaver = await _leaver(db, data["user_id"])
    if workflow["kind"] == "access":
        # What the approver needs to know before opening the documents to someone.
        access = {
            "person_department": await db.fetchval(
                "SELECT d.name FROM users u JOIN departments d ON d.id = u.department_id"
                " WHERE u.id = $1", data["user_id"],
            ),
            "documents": {r["confidentiality"]: r["n"] for r in await db.fetch(
                "SELECT confidentiality, count(*) AS n FROM documents"
                " WHERE department_id = $1 AND NOT company_wide GROUP BY 1",
                data["department_id"],
            )},
            "expires_at": await db.fetchval(
                "SELECT expires_at FROM document_grants WHERE user_id = $1 AND owner_id = $2"
                " AND expires_at > now()", data["user_id"], data["department_id"],
            ),
        }
    return {
        **_shown(workflow, user), "steps": steps, "access": access, "leaver": leaver,
        "approvers": [r["full_name"] for r in await approvers(
            db, {**workflow, "submitted_by": workflow["submitted_by"] or user.id}
        )],
    }


async def _check_departments(conn: Any, department_id: int, others: set[int] = frozenset()) -> None:
    known = await _names(conn)
    if department_id not in known or not others <= known.keys() - {department_id}:
        raise api_error(422, "unknown_department")


@router.post("/onboarding", status_code=201)
async def create_onboarding(body: NewEmployee, user: HR, db: Db, ip: ClientIp) -> dict:
    """Starts a draft. The worker reads the note; HR checks the result, then submits it."""
    async with db.acquire() as conn, conn.transaction():
        await _check_departments(conn, body.department_id)
        data = {
            **body.model_dump(mode="json"), "equipment": [], "documents": [],
            "email": await suggest_email(conn, body.full_name, user.email.split("@")[1]),
        }
        workflow_id = await conn.fetchval(
            "INSERT INTO workflows (kind, department_id, created_by, data, job_status)"
            " VALUES ('onboarding', $1, $2, $3, $4) RETURNING id",
            body.department_id, user.id, data, "queued" if body.note else "done",
        )
        await audit.record(conn, "workflow.create", actor=user, target=code(workflow_id), ip=ip)
    return {"id": workflow_id}


@router.put("/onboarding/{workflow_id}", status_code=204)
async def update_onboarding(
    workflow_id: int, body: NewEmployeeUpdate, user: HR, db: Db
) -> None:
    async with db.acquire() as conn, conn.transaction():
        workflow = await _managed(conn, user, workflow_id, *EDITABLE)
        if workflow["kind"] != "onboarding":
            raise api_error(404, "not_found")
        if workflow["job_status"] in ("queued", "processing"):
            raise api_error(409, "still_planning")
        await _check_departments(conn, body.department_id, body.documents)
        data = body.model_dump(mode="json") | {"documents": sorted(body.documents)}
        await conn.execute(
            "UPDATE workflows SET data = $2, department_id = $3, status = 'draft' WHERE id = $1",
            workflow_id, {**workflow["data"], **data}, body.department_id,
        )


@router.post("/onboarding/{workflow_id}/submit", status_code=204)
async def submit(workflow_id: int, user: HR, db: Db, ip: ClientIp) -> None:
    async with db.acquire() as conn, conn.transaction():
        workflow = await _managed(conn, user, workflow_id, "draft")
        if workflow["job_status"] in ("queued", "processing"):
            raise api_error(409, "still_planning")
        if await conn.fetchval(
            "SELECT 1 FROM users WHERE email = $1", workflow["data"]["email"]
        ):
            raise api_error(409, "email_exists")
        if not await approvers(conn, {**workflow, "submitted_by": user.id}):
            raise api_error(409, "no_approver")
        await write_steps(conn, workflow, await _names(conn))
        await conn.execute(
            "UPDATE workflows SET status = 'waiting', version = version + 1, submitted_by = $2,"
            " submitted_at = now(), decided_by = NULL, decided_at = NULL, note = NULL"
            " WHERE id = $1",
            workflow_id, user.id,
        )
        await audit.record(conn, "workflow.submit", actor=user, target=code(workflow_id), ip=ip)


async def _leaver(db: Any, user_id: int) -> dict:
    """What this person still holds, for the one who decides."""
    return {
        "role": await db.fetchval("SELECT role FROM users WHERE id = $1", user_id),
        "approvals": await db.fetchval(
            f"SELECT count(*) FROM ({LISTING}) w WHERE can_decide", user_id
        ),
        "tickets": await db.fetchval(
            "SELECT count(*) FROM tickets WHERE assignee_id = $1 AND status <> 'done'", user_id
        ),
        "documents": [r["name"] for r in await db.fetch(
            "SELECT d.name FROM document_grants g JOIN departments d ON d.id = g.owner_id"
            " WHERE g.user_id = $1 AND g.expires_at > now() ORDER BY 1", user_id,
        )],
    }


@router.get("/offboarding/people")
async def list_people(user: HR, db: Db) -> list[dict]:
    """Who can be chosen, with the equipment they asked for when they started."""
    return [dict(r) for r in await db.fetch(
        "SELECT u.id, u.full_name, d.name AS department, coalesce("
        "  (SELECT w.data->'equipment' FROM workflow_steps s"
        "   JOIN workflows w ON w.id = s.workflow_id WHERE s.action = 'create_account'"
        "   AND (s.result->>'user_id')::int = u.id), '[]') AS equipment"
        " FROM users u JOIN departments d ON d.id = u.department_id"
        " WHERE u.is_active AND u.id <> $1 ORDER BY u.full_name, u.id",
        user.id,
    )]


async def _check_leaving(conn: Any, user: User, workflow: Any) -> None:
    if date.fromisoformat(workflow["data"]["leave_date"]) < today():
        raise api_error(422, "date_passed")
    if await is_last_admin(conn, workflow["data"]["user_id"]):
        raise api_error(409, "last_admin")
    if not await approvers(conn, {**workflow, "submitted_by": user.id}):
        raise api_error(409, "no_approver")


@router.post("/offboarding", status_code=201)
async def create_offboarding(body: NewLeaving, user: HR, db: Db, ip: ClientIp) -> dict:
    """Goes straight to the manager: there is nothing for the model to read here."""
    if body.user_id == user.id:
        raise api_error(403, "own_leaving")
    try:
        async with db.acquire() as conn, conn.transaction():
            person = await conn.fetchrow(
                "SELECT * FROM users WHERE id = $1 AND is_active", body.user_id
            )
            if not person:
                raise api_error(422, "user_inactive")
            workflow = await conn.fetchrow(
                "INSERT INTO workflows (kind, department_id, created_by, data, status, version,"
                " submitted_by, submitted_at, job_status) VALUES ('offboarding', $1, $2, $3,"
                " 'waiting', 1, $2, now(), 'done') RETURNING *",
                person["department_id"], user.id,
                {**body.model_dump(mode="json"), "person": person["full_name"],
                 "email": person["email"]},
            )
            await _check_leaving(conn, user, workflow)
            await write_steps(conn, workflow, {})
            await audit.record(
                conn, "workflow.submit", actor=user, target=code(workflow["id"]), ip=ip,
                kind="offboarding", leave_date=body.leave_date.isoformat(),
            )
    except asyncpg.UniqueViolationError:
        raise api_error(409, "already_leaving") from None
    return {"id": workflow["id"]}


@router.put("/offboarding/{workflow_id}", status_code=204)
async def update_offboarding(
    workflow_id: int, body: Leaving, user: HR, db: Db, ip: ClientIp
) -> None:
    """A new date is a new request: the manager decides again, whatever was decided before."""
    async with db.acquire() as conn, conn.transaction():
        workflow = await _managed(conn, user, workflow_id, "waiting", "rejected", "scheduled")
        if workflow["kind"] != "offboarding":
            raise api_error(404, "not_found")
        before = workflow["data"]["leave_date"]
        workflow = await conn.fetchrow(
            "UPDATE workflows SET data = $2, status = 'waiting', version = version + 1,"
            " submitted_by = $3, submitted_at = now(), decided_by = NULL, decided_at = NULL,"
            " note = NULL WHERE id = $1 RETURNING *",
            workflow_id, {**workflow["data"], **body.model_dump(mode="json")}, user.id,
        )
        await _check_leaving(conn, user, workflow)
        await write_steps(conn, workflow, {})
        await audit.record(
            conn, "workflow.change", actor=user, target=code(workflow_id), ip=ip,
            before={"leave_date": before}, after={"leave_date": body.leave_date.isoformat()},
        )


@router.post("/tickets/{ticket_id}/access", status_code=201)
async def request_access(
    ticket_id: int, body: AccessRequest, user: Agent, db: Db, ip: ClientIp
) -> dict:
    """Sends the request of a ticket to the manager of the department that owns the documents."""
    async with db.acquire() as conn, conn.transaction():
        ticket = await conn.fetchrow(
            "SELECT t.*, u.department_id FROM tickets t JOIN users u ON u.id = t.requester_id"
            " WHERE t.id = $1 FOR UPDATE OF t", ticket_id,
        )
        if not ticket:
            raise api_error(404, "not_found")
        if ticket["requester_id"] == user.id:
            # Someone else from the helpdesk has to check it.
            raise api_error(403, "own_request")
        await _check_departments(conn, ticket["department_id"], {body.department_id})
        if await conn.fetchval(
            "SELECT 1 FROM workflows WHERE ticket_id = $1 AND status = ANY($2::text[])",
            ticket_id, OPEN,
        ):
            raise api_error(409, "already_requested")
        try:
            workflow_id = await submit_access(
                conn, user.id, body.department_id, ticket["requester_id"], body.days,
                body.reason, ticket_id,
            )
        except JobError as e:
            raise api_error(409, str(e)) from None
        await conn.execute(
            "UPDATE tickets SET assignee_id = coalesce(assignee_id, $2), status = 'in_progress',"
            " closed_at = NULL WHERE id = $1",
            ticket_id, user.id,
        )
    return {"id": workflow_id}


@router.get("/tickets/{ticket_id}/access")
async def ticket_access(ticket_id: int, _: Agent, db: Db) -> dict | None:
    """The latest access request of a ticket."""
    row = await db.fetchrow(
        "SELECT id, status, data->>'department' AS department, note FROM workflows"
        " WHERE ticket_id = $1 ORDER BY id DESC LIMIT 1", ticket_id,
    )
    return dict(row) if row else None


@router.post("/workflows/{workflow_id}/decision", status_code=204)
async def decide(
    workflow_id: int, body: Decision, user: CurrentUser, db: Db, ip: ClientIp
) -> None:
    async with db.acquire() as conn, conn.transaction():
        await conn.execute("SELECT 1 FROM workflows WHERE id = $1 FOR UPDATE", workflow_id)
        workflow = await _get(conn, user, workflow_id)
        if workflow["status"] != "waiting" or workflow["version"] != body.version:
            raise api_error(409, "workflow_changed")
        if not workflow["can_decide"]:
            raise api_error(403, "forbidden")
        if not body.approve and not body.note:
            raise api_error(422, "reason_required")
        later = (
            workflow["kind"] == "offboarding"
            and date.fromisoformat(workflow["data"]["leave_date"]) > today()
        )
        status = "rejected" if not body.approve else "scheduled" if later else "running"
        await conn.execute(
            "UPDATE workflows SET status = $2, decided_by = $3, decided_at = now(), note = $4,"
            " job_status = $5, job_attempts = 0, job_error = NULL WHERE id = $1",
            workflow_id, status, user.id, body.note or None,
            "queued" if status == "running" else "done",
        )
        if not body.approve and workflow["ticket_id"]:
            await conn.execute(
                "INSERT INTO ticket_messages (ticket_id, author_id, content, internal)"
                " VALUES ($1, $2, $3, true)",
                workflow["ticket_id"], user.id,
                f"Từ chối cấp quyền đọc tài liệu phòng {workflow['data']['department']}:"
                f" {body.note}",
            )
        await audit.record(
            conn, "workflow.approve" if body.approve else "workflow.reject", actor=user,
            target=code(workflow_id), ip=ip,
        )


@router.post("/workflows/{workflow_id}/retry", status_code=204)
async def retry(
    workflow_id: int, body: Retry, user: CurrentUser, db: Db, ip: ClientIp
) -> None:
    """Goes on from the step that failed. Steps that are done are not run again."""
    async with db.acquire() as conn, conn.transaction():
        workflow = await _managed(conn, user, workflow_id, "draft", "running", "failed")
        if workflow["status"] != "failed" and workflow["job_status"] != "failed":
            raise api_error(409, "workflow_changed")
        failed = await conn.fetchrow(
            "SELECT * FROM workflow_steps WHERE workflow_id = $1 AND status = 'failed'",
            workflow_id,
        )
        if body.email:
            # The only part of an approved step that may change afterwards.
            if not failed or failed["action"] != "create_account":
                raise api_error(409, "workflow_changed")
            await conn.execute(
                "UPDATE workflow_steps SET args = $2 WHERE id = $1",
                failed["id"], {"email": body.email},
            )
            await conn.execute(
                "UPDATE workflows SET data = data || jsonb_build_object('email', $2::text)"
                " WHERE id = $1", workflow_id, body.email,
            )
        await _continue(conn, workflow, "pending")
        await audit.record(
            conn, "workflow.retry", actor=user, target=code(workflow_id), ip=ip,
            **({"step": failed["action"]} if failed else {}),
            **({"before": failed["args"]["email"], "after": body.email} if body.email else {}),
        )


@router.post("/workflows/{workflow_id}/skip", status_code=204)
async def skip(workflow_id: int, body: Skip, user: HR, db: Db, ip: ClientIp) -> None:
    async with db.acquire() as conn, conn.transaction():
        workflow = await _managed(conn, user, workflow_id, "failed")
        if workflow["kind"] != "onboarding":
            raise api_error(409, "workflow_changed")
        action = await _continue(conn, workflow, "skipped", body.reason)
        await audit.record(
            conn, "workflow.skip", actor=user, target=code(workflow_id), ip=ip,
            step=action, reason=body.reason,
        )


async def _continue(
    conn: Any, workflow: Any, step_status: str, reason: str | None = None
) -> str | None:
    action = await conn.fetchval(
        "UPDATE workflow_steps SET status = $2, skip_reason = $3, error = NULL, attempts = 0,"
        " finished_at = CASE WHEN $2 = 'skipped' THEN now() END"
        " WHERE workflow_id = $1 AND status = 'failed' RETURNING action",
        workflow["id"], step_status, reason,
    )
    await conn.execute(
        "UPDATE workflows SET status = $2, job_status = 'queued', job_attempts = 0,"
        " job_error = NULL WHERE id = $1",
        workflow["id"], "draft" if workflow["status"] == "draft" else "running",
    )
    return action


@router.post("/workflows/{workflow_id}/stop", status_code=204)
async def stop(workflow_id: int, user: CurrentUser, db: Db, ip: ClientIp) -> None:
    """Steps that are done stay done; the rest never runs."""
    async with db.acquire() as conn, conn.transaction():
        workflow = await _managed(conn, user, workflow_id, *OPEN)
        if workflow["kind"] == "offboarding" and workflow["steps_finished"]:
            # The account is locked already. What is left has to be done, not forgotten.
            raise api_error(409, "already_left")
        await conn.execute(
            "UPDATE workflows SET status = 'stopped', finished_at = now(), job_status = 'done'"
            " WHERE id = $1", workflow_id,
        )
        await audit.record(conn, "workflow.stop", actor=user, target=code(workflow_id), ip=ip)


@router.get("/grants")
async def list_grants(user: Manager, db: Db) -> list[dict]:
    """Access that people were given to documents. Managers see their own department's."""
    rows = await db.fetch(
        "SELECT g.id, g.created_at, g.expires_at, g.workflow_id, u.full_name AS person,"
        " p.name AS person_department, d.name AS department, a.full_name AS granted_by"
        " FROM document_grants g JOIN users u ON u.id = g.user_id"
        " JOIN departments p ON p.id = u.department_id JOIN departments d ON d.id = g.owner_id"
        " JOIN users a ON a.id = g.granted_by"
        " WHERE g.expires_at > now() AND ($1::int IS NULL OR g.owner_id = $1)"
        " ORDER BY g.expires_at, g.id",
        None if user.role == "admin" else user.department_id,
    )
    return [dict(r) for r in rows]


@router.delete("/grants/{grant_id}", status_code=204)
async def revoke(grant_id: int, user: Manager, db: Db, ip: ClientIp) -> None:
    async with db.acquire() as conn, conn.transaction():
        grant = await conn.fetchrow(
            "DELETE FROM document_grants WHERE id = $1 AND ($2::int IS NULL OR owner_id = $2)"
            " RETURNING user_id, owner_id",
            grant_id, None if user.role == "admin" else user.department_id,
        )
        if not grant:
            raise api_error(404, "not_found")
        await audit.record(
            conn, "access.revoke", actor=user, ip=ip,
            target=await conn.fetchval("SELECT email FROM users WHERE id = $1", grant["user_id"]),
            department=(await _names(conn))[grant["owner_id"]],
        )
