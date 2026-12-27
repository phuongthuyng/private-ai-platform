from datetime import timedelta
from typing import get_args

from fastapi import APIRouter, Request, Response
from pydantic import BaseModel, Field

from .. import audit
from ..config import settings
from ..deps import (
    SESSION_COOKIE,
    App,
    ClientIp,
    CurrentUser,
    Db,
    SessionUser,
    api_error,
    can_use,
)
from ..documents import READABLE
from ..security import hash_password, new_token, verify_password

router = APIRouter(prefix="/api")


class LoginRequest(BaseModel):
    email: str = Field(max_length=254)
    password: str = Field(max_length=128)


class PasswordChange(BaseModel):
    current_password: str = Field(max_length=128)
    new_password: str = Field(min_length=12, max_length=128)


@router.post("/auth/login", status_code=204)
async def login(
    body: LoginRequest, request: Request, response: Response, db: Db, ip: ClientIp
) -> None:
    email = body.email.strip().lower()
    # Counted per address and IP, so nobody can lock a colleague out from another machine.
    failures = await db.fetchval(
        """
        WITH attempts AS (
            SELECT id, outcome FROM audit_log
            WHERE action = 'auth.login' AND target = $1 AND ip IS NOT DISTINCT FROM $2
              AND at > now() - $3::interval
        )
        SELECT count(*) FROM attempts WHERE outcome = 'denied'
          AND id > coalesce((SELECT max(id) FROM attempts WHERE outcome = 'ok'), 0)
        """,
        email, ip, timedelta(minutes=settings.login_window_minutes),
    )
    if failures >= settings.login_max_failures:
        await audit.record(db, "auth.login_blocked", target=email, outcome="denied", ip=ip)
        raise api_error(
            429, "too_many_attempts", retry_after_minutes=settings.login_window_minutes
        )

    row = await db.fetchrow("SELECT * FROM users WHERE email = $1", email)
    password_ok = await verify_password(row and row["password_hash"], body.password)
    if not password_ok or not row["is_active"]:
        reason = "unknown_user" if not row else "disabled" if password_ok else "wrong_password"
        await audit.record(
            db, "auth.login", target=email, outcome="denied", ip=ip, reason=reason
        )
        raise api_error(401, "invalid_credentials")

    token, token_hash = new_token()
    max_age = timedelta(hours=settings.session_max_hours)
    async with db.acquire() as conn, conn.transaction():
        await conn.execute(
            "DELETE FROM sessions WHERE user_id = $1 AND expires_at < now()", row["id"]
        )
        await conn.execute(
            "INSERT INTO sessions (token_hash, user_id, expires_at, ip, user_agent)"
            " VALUES ($1, $2, now() + $3::interval, $4, $5)",
            token_hash, row["id"], max_age, ip, request.headers.get("user-agent", "")[:300],
        )
        await conn.execute("UPDATE users SET last_login_at = now() WHERE id = $1", row["id"])
        await conn.execute(
            "INSERT INTO audit_log (actor_id, actor_email, action, target, outcome, ip)"
            " VALUES ($1, $2, 'auth.login', $2, 'ok', $3)",
            row["id"], email, ip,
        )
    response.set_cookie(
        SESSION_COOKIE, token, max_age=int(max_age.total_seconds()),
        httponly=True, secure=settings.cookie_secure, samesite="strict",
    )


@router.post("/auth/logout", status_code=204)
async def logout(user: SessionUser, response: Response, db: Db, ip: ClientIp) -> None:
    await db.execute("DELETE FROM sessions WHERE id = $1", user.session_id)
    await audit.record(db, "auth.logout", actor=user, ip=ip)
    response.delete_cookie(SESSION_COOKIE)


@router.get("/me")
async def me(user: SessionUser, request: Request, db: Db) -> dict:
    readable = await db.fetch(
        "SELECT d.name FROM department_access a JOIN departments d ON d.id = a.owner_id"
        " WHERE a.reader_id = $1 ORDER BY d.name",
        user.department_id,
    )
    grants = await db.fetch(
        "SELECT d.name AS department, g.expires_at FROM document_grants g"
        " JOIN departments d ON d.id = g.owner_id"
        " WHERE g.user_id = $1 AND g.expires_at > now() ORDER BY d.name",
        user.id,
    )
    return {
        "id": user.id,
        "email": user.email,
        "full_name": user.full_name,
        "role": user.role,
        "department": user.department,
        "department_id": user.department_id,
        "readable_departments": [r["name"] for r in readable],
        "document_grants": [dict(g) for g in grants],
        "must_change_password": user.must_change_password,
        "apps": [app for app in get_args(App) if can_use(user, app)],
        "hr_documents": await db.fetchval(
            f"SELECT count(*) FROM documents d JOIN department_apps o"
            f" ON o.department_id = d.department_id AND o.app = 'hr'"
            f" WHERE {READABLE} AND EXISTS (SELECT 1 FROM chunks WHERE document_id = d.id)",
            user.id,
        ),
        "document_model": await request.app.state.gateway.model_for("documents"),
        "chat_model": await request.app.state.gateway.model_for("chat"),
        "max_upload_mb": settings.max_upload_mb,
        "conversation_days": settings.conversation_days,
    }


@router.post("/me/password", status_code=204)
async def change_password(body: PasswordChange, user: SessionUser, db: Db, ip: ClientIp) -> None:
    stored = await db.fetchval("SELECT password_hash FROM users WHERE id = $1", user.id)
    if not await verify_password(stored, body.current_password):
        await audit.record(db, "auth.password_change", actor=user, outcome="denied", ip=ip)
        raise api_error(400, "wrong_password")
    if body.new_password == body.current_password:
        raise api_error(400, "password_unchanged")
    new_hash = await hash_password(body.new_password)
    async with db.acquire() as conn, conn.transaction():
        await conn.execute(
            "UPDATE users SET password_hash = $2, must_change_password = false WHERE id = $1",
            user.id, new_hash,
        )
        # Whoever knew the old password is signed out everywhere else.
        await conn.execute(
            "DELETE FROM sessions WHERE user_id = $1 AND id <> $2", user.id, user.session_id
        )
        await audit.record(conn, "auth.password_change", actor=user, ip=ip)


@router.get("/me/sessions")
async def list_sessions(user: CurrentUser, db: Db) -> list[dict]:
    rows = await db.fetch(
        "SELECT id, created_at, last_seen_at, ip, user_agent, id = $2 AS current"
        " FROM sessions WHERE user_id = $1 AND expires_at > now()"
        " AND last_seen_at > now() - $3::interval ORDER BY last_seen_at DESC",
        user.id, user.session_id, timedelta(minutes=settings.session_idle_minutes),
    )
    return [dict(r) for r in rows]


@router.delete("/me/sessions/{session_id}", status_code=204)
async def revoke_session(session_id: int, user: CurrentUser, db: Db, ip: ClientIp) -> None:
    deleted = await db.fetchval(
        "DELETE FROM sessions WHERE id = $1 AND user_id = $2 RETURNING id", session_id, user.id
    )
    if not deleted:
        raise api_error(404, "not_found")
    await audit.record(db, "auth.session_revoke", actor=user, ip=ip)
