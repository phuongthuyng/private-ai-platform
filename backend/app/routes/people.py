"""Users and departments."""
from typing import Annotated, Literal

import asyncpg
from fastapi import APIRouter
from pydantic import BaseModel, Field, StringConstraints

from .. import audit
from ..deps import Admin, App, ClientIp, Db, Manager, api_error
from ..security import hash_password, temporary_password

router = APIRouter(prefix="/api/admin")

Role = Literal["admin", "dept_manager", "user"]
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
Email = Annotated[
    str,
    StringConstraints(
        strip_whitespace=True, to_lower=True, max_length=254, pattern=r"^[^@\s]+@[^@\s]+$"
    ),
]
Limit = Annotated[int, Field(ge=0, le=10**12)]
DailyLimit = Annotated[int, Field(ge=0, le=100_000)]

USER_FIELDS = """
    SELECT u.id, u.email, u.full_name, u.role, u.department_id, d.name AS department,
           u.is_active, u.must_change_password, u.last_login_at
    FROM users u JOIN departments d ON d.id = u.department_id
"""


class DepartmentCreate(BaseModel):
    name: Name
    monthly_token_quota: Limit | None = None
    daily_requests_per_user: DailyLimit | None = None


class DepartmentUpdate(BaseModel):
    name: Name = ""
    monthly_token_quota: Limit | None = None
    daily_requests_per_user: DailyLimit | None = None


class DepartmentApps(BaseModel):
    apps: set[App]


class UserCreate(BaseModel):
    email: Email
    full_name: Name
    role: Role = "user"
    department_id: int


class UserUpdate(BaseModel):
    full_name: Name = ""
    role: Role = "user"
    department_id: int = 0
    is_active: bool = True


@router.get("/departments")
async def list_departments(_: Admin, db: Db) -> list[dict]:
    rows = await db.fetch(
        "SELECT d.*, count(u.id) FILTER (WHERE u.is_active) AS active_users,"
        " ARRAY(SELECT owner_id FROM department_access WHERE reader_id = d.id ORDER BY 1)"
        " AS readable_departments,"
        " ARRAY(SELECT app FROM department_apps WHERE department_id = d.id ORDER BY 1) AS apps"
        " FROM departments d LEFT JOIN users u ON u.department_id = d.id"
        " GROUP BY d.id ORDER BY d.name"
    )
    return [dict(r) for r in rows]


@router.post("/departments", status_code=201)
async def create_department(body: DepartmentCreate, admin: Admin, db: Db, ip: ClientIp) -> dict:
    try:
        async with db.acquire() as conn, conn.transaction():
            row = await conn.fetchrow(
                "INSERT INTO departments (name, monthly_token_quota, daily_requests_per_user)"
                " VALUES ($1, $2, $3) RETURNING *",
                body.name, body.monthly_token_quota, body.daily_requests_per_user,
            )
            await audit.record(
                conn, "department.create", actor=admin, target=body.name, ip=ip,
                **body.model_dump(exclude={"name"}),
            )
    except asyncpg.UniqueViolationError:
        raise api_error(409, "department_exists") from None
    return dict(row)


@router.patch("/departments/{department_id}")
async def update_department(
    department_id: int, body: DepartmentUpdate, admin: Admin, db: Db, ip: ClientIp
) -> dict:
    changes = body.model_dump(exclude_unset=True)
    try:
        async with db.acquire() as conn, conn.transaction():
            old = await conn.fetchrow(
                "SELECT * FROM departments WHERE id = $1 FOR UPDATE", department_id
            )
            if not old:
                raise api_error(404, "not_found")
            new = {**old, **changes}
            row = await conn.fetchrow(
                "UPDATE departments SET name = $2, monthly_token_quota = $3,"
                " daily_requests_per_user = $4 WHERE id = $1 RETURNING *",
                department_id, new["name"], new["monthly_token_quota"],
                new["daily_requests_per_user"],
            )
            await audit.record(
                conn, "department.update", actor=admin, target=old["name"], ip=ip,
                before={k: old[k] for k in changes}, after=changes,
            )
    except asyncpg.UniqueViolationError:
        raise api_error(409, "department_exists") from None
    return dict(row)


@router.put("/departments/{department_id}/apps")
async def set_apps(
    department_id: int, body: DepartmentApps, admin: Admin, db: Db, ip: ClientIp
) -> dict:
    """Replaces the list of apps this department runs."""
    apps = sorted(body.apps)
    async with db.acquire() as conn, conn.transaction():
        name = await conn.fetchval(
            "SELECT name FROM departments WHERE id = $1 FOR UPDATE", department_id
        )
        if not name:
            raise api_error(404, "not_found")
        before = await conn.fetch(
            "DELETE FROM department_apps WHERE department_id = $1 RETURNING app", department_id
        )
        await conn.executemany(
            "INSERT INTO department_apps (department_id, app) VALUES ($1, $2)",
            [(department_id, app) for app in apps],
        )
        await audit.record(
            conn, "department.apps", actor=admin, target=name, ip=ip,
            before=sorted(r["app"] for r in before), after=apps,
        )
    return {"apps": apps}


@router.get("/users")
async def list_users(user: Manager, db: Db) -> list[dict]:
    """Managers only see their own department."""
    scope = None if user.role == "admin" else user.department_id
    rows = await db.fetch(
        USER_FIELDS + " WHERE $1::int IS NULL OR u.department_id = $1 ORDER BY u.full_name, u.id",
        scope,
    )
    return [dict(r) for r in rows]


@router.post("/users", status_code=201)
async def create_user(body: UserCreate, admin: Admin, db: Db, ip: ClientIp) -> dict:
    password = temporary_password()
    password_hash = await hash_password(password)
    try:
        async with db.acquire() as conn, conn.transaction():
            user_id = await conn.fetchval(
                "INSERT INTO users (email, full_name, password_hash, role, department_id)"
                " VALUES ($1, $2, $3, $4, $5) RETURNING id",
                body.email, body.full_name, password_hash, body.role, body.department_id,
            )
            await audit.record(
                conn, "user.create", actor=admin, target=body.email, ip=ip,
                role=body.role, department_id=body.department_id,
            )
            row = await conn.fetchrow(USER_FIELDS + " WHERE u.id = $1", user_id)
    except asyncpg.UniqueViolationError:
        raise api_error(409, "email_exists") from None
    except asyncpg.ForeignKeyViolationError:
        raise api_error(422, "unknown_department") from None
    # Shown once; the user has to replace it at first login.
    return {**row, "temporary_password": password}


@router.patch("/users/{user_id}")
async def update_user(
    user_id: int, body: UserUpdate, admin: Admin, db: Db, ip: ClientIp
) -> dict:
    changes = body.model_dump(exclude_unset=True)
    try:
        async with db.acquire() as conn, conn.transaction():
            # Locking every admin row keeps two requests from removing the last two admins.
            admins = await conn.fetch(
                "SELECT id FROM users WHERE role = 'admin' AND is_active ORDER BY id FOR UPDATE"
            )
            old = await conn.fetchrow("SELECT * FROM users WHERE id = $1 FOR UPDATE", user_id)
            if not old:
                raise api_error(404, "not_found")
            new = {**old, **changes}
            stays_admin = new["role"] == "admin" and new["is_active"]
            if [a["id"] for a in admins] == [user_id] and not stays_admin:
                raise api_error(409, "last_admin")
            await conn.execute(
                "UPDATE users SET full_name = $2, role = $3, department_id = $4, is_active = $5"
                " WHERE id = $1",
                user_id, new["full_name"], new["role"], new["department_id"], new["is_active"],
            )
            if not new["is_active"]:
                await conn.execute("DELETE FROM sessions WHERE user_id = $1", user_id)
            await audit.record(
                conn, "user.update", actor=admin, target=old["email"], ip=ip,
                before={k: old[k] for k in changes}, after=changes,
            )
            row = await conn.fetchrow(USER_FIELDS + " WHERE u.id = $1", user_id)
    except asyncpg.ForeignKeyViolationError:
        raise api_error(422, "unknown_department") from None
    return dict(row)


@router.post("/users/{user_id}/reset-password")
async def reset_password(user_id: int, admin: Admin, db: Db, ip: ClientIp) -> dict:
    password = temporary_password()
    password_hash = await hash_password(password)
    async with db.acquire() as conn, conn.transaction():
        email = await conn.fetchval(
            "UPDATE users SET password_hash = $2, must_change_password = true"
            " WHERE id = $1 RETURNING email",
            user_id, password_hash,
        )
        if not email:
            raise api_error(404, "not_found")
        await conn.execute("DELETE FROM sessions WHERE user_id = $1", user_id)
        await audit.record(conn, "user.reset_password", actor=admin, target=email, ip=ip)
    return {"temporary_password": password}
