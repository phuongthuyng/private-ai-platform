import hmac
from collections.abc import Callable
from dataclasses import dataclass
from datetime import timedelta
from typing import Annotated, Any, Literal

import asyncpg
from fastapi import Depends, HTTPException, Request

from . import audit
from .config import settings
from .security import hash_token

SESSION_COOKIE = "session"
App = Literal["hr", "helpdesk", "invoices", "sheets", "onboarding"]


@dataclass(frozen=True)
class User:
    id: int
    email: str
    full_name: str
    role: str
    department_id: int
    department: str
    must_change_password: bool
    session_id: int = 0
    apps: tuple[str, ...] = ()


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
                  d.name AS department, u.must_change_password, s.id AS session_id,
                  ARRAY(SELECT app FROM department_apps WHERE department_id = d.id) AS apps
        """,
        hash_token(token),
        timedelta(minutes=settings.session_idle_minutes),
    )
    if not row:
        raise api_error(401, "not_authenticated")
    return User(**{**row, "apps": tuple(row["apps"])})


# For the few endpoints a user needs before choosing their own password.
SessionUser = Annotated[User, Depends(session_user)]


async def current_user(user: SessionUser) -> User:
    if user.must_change_password:
        raise api_error(403, "password_change_required")
    return user


CurrentUser = Annotated[User, Depends(current_user)]


async def is_last_admin(conn: Any, user_id: int) -> bool:
    """Locks every admin row, so that two requests cannot remove the last two admins."""
    admins = await conn.fetch(
        "SELECT id FROM users WHERE role = 'admin' AND is_active ORDER BY id FOR UPDATE"
    )
    return [a["id"] for a in admins] == [user_id]


def can_use(user: User, app: str) -> bool:
    # Managers read reports about their department whatever it does.
    return app in user.apps or (app == "sheets" and user.role == "dept_manager")


def _require(allowed: Callable[[User], bool]):
    async def check(request: Request, user: CurrentUser, db: Db, ip: ClientIp) -> User:
        if not allowed(user):
            await audit.record(
                db, "access", actor=user, outcome="denied", ip=ip,
                target=f"{request.method} {request.url.path}",
            )
            raise api_error(403, "forbidden")
        return user

    return check


def require_role(*roles: str):
    return _require(lambda user: user.role in roles)


def require_app(app: App) -> Any:
    return Depends(_require(lambda user: can_use(user, app)))


def require_token(setting: str) -> Any:
    """For other services. The token is a setting; without one the endpoint does not exist."""
    async def check(request: Request) -> None:
        token = getattr(settings, setting)
        if not token:
            raise api_error(404, "not_found")
        given = request.headers.get("authorization", "")
        if not hmac.compare_digest(given.encode(), f"Bearer {token}".encode()):
            raise api_error(401, "not_authenticated")

    return Depends(check)


Admin = Annotated[User, Depends(require_role("admin"))]
Manager = Annotated[User, Depends(require_role("admin", "dept_manager"))]
