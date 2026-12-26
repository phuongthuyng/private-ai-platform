from dataclasses import dataclass
from datetime import timedelta
from typing import Annotated, Any

import asyncpg
from fastapi import Depends, HTTPException, Request

from . import audit
from .config import settings
from .security import hash_token

SESSION_COOKIE = "session"


@dataclass(frozen=True)
class User:
    id: int
    email: str
    full_name: str
    role: str
    department_id: int
    department: str
    must_change_password: bool
    session_id: int


def api_error(status: int, code: str, **extra: Any) -> HTTPException:
    return HTTPException(status, {"code": code, **extra})


def get_db(request: Request) -> asyncpg.Pool:
    return request.app.state.db


def client_ip(request: Request) -> str | None:
    # Only nginx can reach the backend, and it always overwrites this header.
    return request.headers.get("x-real-ip") or (request.client and request.client.host)


Db = Annotated[asyncpg.Pool, Depends(get_db)]
ClientIp = Annotated[str | None, Depends(client_ip)]


async def session_user(request: Request, db: Db) -> User:
    """Role, department and status are read on every request, so changes apply at once."""
    token = request.cookies.get(SESSION_COOKIE)
    row = token and await db.fetchrow(
        """
        UPDATE sessions s SET last_seen_at = now()
        FROM users u JOIN departments d ON d.id = u.department_id
        WHERE s.token_hash = $1 AND u.id = s.user_id AND u.is_active
          AND s.expires_at > now() AND s.last_seen_at > now() - $2::interval
        RETURNING u.id, u.email, u.full_name, u.role, u.department_id,
                  d.name AS department, u.must_change_password, s.id AS session_id
        """,
        hash_token(token),
        timedelta(minutes=settings.session_idle_minutes),
    )
    if not row:
        raise api_error(401, "not_authenticated")
    return User(**row)


# For the few endpoints a user needs before choosing their own password.
SessionUser = Annotated[User, Depends(session_user)]


async def current_user(user: SessionUser) -> User:
    if user.must_change_password:
        raise api_error(403, "password_change_required")
    return user


CurrentUser = Annotated[User, Depends(current_user)]


def require_role(*roles: str):
    async def check(request: Request, user: CurrentUser, db: Db, ip: ClientIp) -> User:
        if user.role not in roles:
            await audit.record(
                db, "access", actor=user, outcome="denied", ip=ip,
                target=f"{request.method} {request.url.path}",
            )
            raise api_error(403, "forbidden")
        return user

    return check


Admin = Annotated[User, Depends(require_role("admin"))]
Manager = Annotated[User, Depends(require_role("admin", "dept_manager"))]
