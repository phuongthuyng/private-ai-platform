import asyncio

import asyncpg
import pytest

from tests.conftest import login

ADMIN_ONLY = [
    ("GET", "/api/admin/departments"),
    ("POST", "/api/admin/departments"),
    ("PATCH", "/api/admin/departments/1"),
    ("POST", "/api/admin/users"),
    ("PATCH", "/api/admin/users/1"),
    ("POST", "/api/admin/users/1/reset-password"),
    ("GET", "/api/admin/audit"),
    ("GET", "/api/admin/overview"),
    ("GET", "/api/admin/models"),
    ("PUT", "/api/admin/routes/chat"),
    ("GET", "/api/admin/sources"),
    ("POST", "/api/admin/sources"),
    ("POST", "/api/admin/sources/1/sync"),
    ("DELETE", "/api/admin/sources/1"),
    ("PUT", "/api/admin/departments/1/readable"),
    ("PUT", "/api/admin/departments/1/apps"),
    ("GET", "/api/admin/session"),
    ("GET", "/api/admin/monitoring"),
    ("GET", "/api/admin/logs"),
    ("GET", "/api/admin/incidents"),
    ("GET", "/api/admin/incidents/summary"),
    ("GET", "/api/admin/incidents/1"),
    ("POST", "/api/admin/incidents/1/close"),
]
MANAGER_TOO = [("GET", "/api/admin/users"), ("GET", "/api/admin/usage")]


def test_every_admin_route_is_covered(app):
    documented = {
        (method.upper(), path.replace("{department_id}", "1").replace("{user_id}", "1")
            .replace("{purpose}", "chat").replace("{source_id}", "1")
            .replace("{incident_id}", "1"))
        for path, methods in app.openapi()["paths"].items()
        if path.startswith("/api/admin") for method in methods
    }
    assert documented == {*ADMIN_ONLY, *MANAGER_TOO}


async def test_signed_out_requests_are_rejected(client_for):
    async with client_for(None) as client:
        for method, path in [*ADMIN_ONLY, *MANAGER_TOO, ("GET", "/api/me"), ("POST", "/api/chat")]:
            assert (await client.request(method, path, json={})).status_code == 401, path


@pytest.mark.parametrize(
    ("role", "routes"), [("user", [*ADMIN_ONLY, *MANAGER_TOO]), ("manager", ADMIN_ONLY)]
)
async def test_lower_roles_are_forbidden_and_logged(client_for, db, role, routes):
    async with client_for(role) as client:
        for method, path in routes:
            assert (await client.request(method, path, json={})).status_code == 403, path
    logged = await db.fetch("SELECT target FROM audit_log WHERE action = 'access'")
    assert [r["target"] for r in logged] == [f"{m} {p}" for m, p in routes]


async def test_manager_only_sees_own_department(client_for):
    async with client_for("manager") as client:
        users = (await client.get("/api/admin/users")).json()
        assert {u["email"] for u in users} == {"manager@test.vn", "user@test.vn"}
        usage = (await client.get("/api/admin/usage")).json()
        assert [d["name"] for d in usage["departments"]] == ["HR"]


async def test_new_user_logs_in_with_the_temporary_password(client_for, db):
    dept = await db.fetchval("SELECT id FROM departments WHERE name = 'Sales'")
    async with client_for("admin") as admin, client_for(None) as client:
        body = {"email": " New@Test.vn ", "full_name": "New", "department_id": dept}
        r = await admin.post("/api/admin/users", json=body)
        assert r.status_code == 201
        assert (await admin.post("/api/admin/users", json=body)).status_code == 409
        assert (await login(client, "new", r.json()["temporary_password"])).status_code == 204
    details = await db.fetchval("SELECT string_agg(detail::text, '') FROM audit_log")
    assert r.json()["temporary_password"] not in details


async def test_disabling_a_user_takes_effect_at_once(client_for, people):
    async with client_for("admin") as admin, client_for("user") as client:
        path = f"/api/admin/users/{people['user']}"
        assert (await admin.patch(path, json={"is_active": False})).status_code == 200
        assert (await client.get("/api/me")).status_code == 401
        assert (await login(client, "user")).status_code == 401


async def test_disabled_user_is_rejected_even_with_a_live_session(client_for, db, people):
    async with client_for("user") as client:
        await db.execute("UPDATE users SET is_active = false WHERE id = $1", people["user"])
        assert (await client.get("/api/me")).status_code == 401


async def test_role_change_applies_to_open_sessions(client_for, people):
    async with client_for("admin") as admin, client_for("user") as client:
        assert (await client.get("/api/admin/users")).status_code == 403
        await admin.patch(f"/api/admin/users/{people['user']}", json={"role": "dept_manager"})
        assert (await client.get("/api/admin/users")).status_code == 200


@pytest.mark.parametrize("change", [{"role": "user"}, {"is_active": False}])
async def test_last_admin_cannot_be_removed(client_for, people, change):
    async with client_for("admin") as admin:
        r = await admin.patch(f"/api/admin/users/{people['admin']}", json=change)
        assert r.json()["detail"]["code"] == "last_admin"


async def test_two_admins_cannot_remove_each_other(client_for, db, people):
    await db.execute("UPDATE users SET role = 'admin' WHERE id = $1", people["seller"])
    async with client_for("admin") as a, client_for("seller") as b:
        # Holding the rows makes both requests wait at the same point, then race.
        async with db.acquire() as conn, conn.transaction():
            await conn.execute("SELECT id FROM users WHERE role = 'admin' FOR UPDATE")
            both = asyncio.gather(
                a.patch(f"/api/admin/users/{people['seller']}", json={"role": "user"}),
                b.patch(f"/api/admin/users/{people['admin']}", json={"role": "user"}),
            )
            await asyncio.sleep(0.5)
        assert sorted(r.status_code for r in await both) == [200, 409]
    assert await db.fetchval("SELECT count(*) FROM users WHERE role = 'admin'") == 1


@pytest.mark.parametrize(
    "sql", ["UPDATE audit_log SET outcome = 'ok'", "DELETE FROM audit_log", "TRUNCATE audit_log"]
)
async def test_audit_log_cannot_be_rewritten(client_for, db, sql):
    async with client_for("admin"):
        with pytest.raises(asyncpg.RaiseError, match="append-only"):
            await db.execute(sql)


async def test_audit_log_records_changes_with_before_and_after(client_for, db):
    dept = await db.fetchval("SELECT id FROM departments WHERE name = 'HR'")
    async with client_for("admin", ip="10.0.1.5") as admin:
        await admin.patch(f"/api/admin/departments/{dept}", json={"monthly_token_quota": 500})
        entry = (await admin.get("/api/admin/audit?action=department.update")).json()[0]
    assert entry["actor_email"] == "admin@test.vn" and entry["ip"] == "10.0.1.5"
    assert entry["detail"] == {
        "before": {"monthly_token_quota": None}, "after": {"monthly_token_quota": 500}
    }
