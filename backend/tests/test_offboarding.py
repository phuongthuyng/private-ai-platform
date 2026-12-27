"""Someone leaves: what is locked, when, and what must not be left behind."""
from datetime import date

import asyncpg
import pytest

from app import automation
from tests.test_workflows import decide, statuses, view

TODAY = date(2027, 1, 15)
STEPS = ["lock_account", "revoke_access", "return_equipment", "hand_over", "confirm_return"]


@pytest.fixture
def clock(monkeypatch):
    """Moves the day. It starts on 15 January 2027."""
    def set_day(day: date) -> None:
        monkeypatch.setattr(automation, "today", lambda: day)
        monkeypatch.setattr("app.routes.workflows.today", lambda: day)

    set_day(TODAY)
    return set_day


@pytest.fixture
def work(db, run_jobs):
    """What the worker does on every round."""
    async def run() -> None:
        await automation.wake(db)
        await run_jobs()

    return run


async def ask(hr, user_id: int, **changes):
    return await hr.post("/api/offboarding", json={
        "user_id": user_id, "leave_date": "2027-01-15", "reason": "Hết hợp đồng",
        "equipment": ["laptop"],
    } | changes)


async def leaving(client_for, user_id: int, approver: str = "boss", **changes) -> str:
    """An approved request. Returns its id."""
    async with client_for("user") as hr, client_for(approver) as manager:
        r = await ask(hr, user_id, **changes)
        assert r.status_code == 201, r.text
        assert (await decide(manager, r.json()["id"])).status_code == 204
    return str(r.json()["id"])


async def user_id(db, name: str) -> int:
    return await db.fetchval("SELECT id FROM users WHERE full_name = $1", name)


async def close_ticket(client_for, ticket_id: int) -> None:
    async with client_for("agent") as agent:
        r = await agent.patch(f"/api/tickets/{ticket_id}", json={"status": "done"})
        assert r.status_code == 200, r.text


async def test_everything_waits_for_the_leaving_date(
    client_for, office, people, db, clock, work
):
    async with client_for("seller") as seller, client_for("user") as hr:
        workflow = await leaving(client_for, people["seller"], leave_date="2027-01-31")
        await work()
        assert (await view(hr, workflow))["status"] == "scheduled"
        clock(date(2027, 1, 30))
        await work()
        assert (await seller.get("/api/me")).status_code == 200

        clock(date(2027, 1, 31))
        await work()
        # Signed out everywhere, and cannot sign in again.
        assert (await seller.get("/api/me")).status_code == 401
        assert await db.fetchval(
            "SELECT count(*) FROM sessions WHERE user_id = $1", people["seller"]
        ) == 0
        seen = await view(hr, workflow)
        assert seen["status"] == "running"
        assert list(statuses(seen).items()) == [
            *((s, "done") for s in STEPS[:-1]), ("confirm_return", "pending"),
        ]
        ticket_id = seen["steps"][2]["result"]["ticket_id"]
        ticket = (await hr.get(f"/api/tickets/{ticket_id}")).json()
        assert "laptop" in ticket["description"] and "seller@test.vn" in ticket["description"]
        # The reason stays between HR and the manager.
        assert "Hết hợp đồng" not in ticket["description"]

        # HR sent the ticket, but only the helpdesk can say that it is done.
        r = await hr.patch(f"/api/tickets/{ticket_id}", json={"status": "done"})
        assert r.json()["detail"]["code"] == "helpdesk_confirms"
        await work()
        assert (await view(hr, workflow))["status"] == "running"
        await close_ticket(client_for, ticket_id)
        await work()
        done = await view(hr, workflow)
    assert done["status"] == "done" and set(statuses(done).values()) == {"done"}
    log = await db.fetchrow("SELECT * FROM audit_log WHERE action = 'user.update'")
    assert (log["actor_email"], log["target"]) == ("boss@test.vn", "seller@test.vn")
    assert log["detail"]["via"] == automation.code(int(workflow))


async def test_nothing_happens_without_approval_even_when_the_day_comes(
    client_for, office, people, db, clock, work
):
    async with client_for("user") as hr:
        workflow = (await ask(hr, people["seller"], leave_date="2027-01-16")).json()["id"]
        clock(date(2027, 1, 20))
        await work()
        assert (await view(hr, workflow))["status"] == "waiting"
        assert await db.fetchval("SELECT is_active FROM users WHERE id = $1", people["seller"])
        async with client_for("boss") as boss:
            seen = await view(boss, workflow)
            assert seen["leaver"] == {
                "role": "user", "approvals": 0, "tickets": 0, "documents": [],
            }
            # Approved late, so it runs at once.
            await decide(boss, workflow)
        await work()
        assert (await view(hr, workflow))["status"] == "running"
    with pytest.raises(asyncpg.CheckViolationError):
        await db.execute(
            "UPDATE workflows SET status = 'scheduled', decided_by = NULL WHERE id = $1", workflow
        )


async def test_a_new_date_needs_a_new_approval(client_for, office, people, db, clock, work):
    workflow = await leaving(client_for, people["seller"], leave_date="2027-01-20")
    async with client_for("user") as hr, client_for("boss") as boss:
        path = f"/api/offboarding/{workflow}"
        body = {"leave_date": "2027-01-25", "reason": "Bàn giao thêm", "equipment": []}
        r = await hr.put(path, json=body | {"leave_date": "2027-01-14"})
        assert r.json()["detail"]["code"] == "date_passed"
        assert (await view(hr, workflow))["status"] == "scheduled"
        assert (await boss.put(path, json=body)).status_code == 403
        assert (await hr.put(path, json=body)).status_code == 204
        clock(date(2027, 1, 20))
        await work()
        assert (await view(hr, workflow))["status"] == "waiting"
        # The page that still shows the old date cannot approve the new one.
        assert (await decide(boss, workflow, version=1)).status_code == 409
        assert (await decide(boss, workflow)).status_code == 204
        await work()
        assert (await view(hr, workflow))["status"] == "scheduled"
        clock(date(2027, 1, 25))
        await work()
        # Too late to change or cancel: the account is locked.
        assert (await hr.put(path, json=body)).status_code == 409
        r = await hr.post(f"/api/workflows/{workflow}/stop")
        assert r.json()["detail"]["code"] == "already_left"
    log = await db.fetchrow("SELECT * FROM audit_log WHERE action = 'workflow.change'")
    assert log["detail"] == {
        "before": {"leave_date": "2027-01-20"}, "after": {"leave_date": "2027-01-25"},
    }


async def test_cancelled_before_the_date_changes_nothing(
    client_for, office, people, db, clock, work
):
    workflow = await leaving(client_for, people["seller"], leave_date="2027-01-20")
    async with client_for("user") as hr:
        r = await ask(hr, people["seller"])
        assert r.json()["detail"]["code"] == "already_leaving"
        assert (await hr.post(f"/api/workflows/{workflow}/stop")).status_code == 204
        clock(date(2027, 1, 20))
        await work()
        assert (await view(hr, workflow))["status"] == "stopped"
        assert await db.fetchval("SELECT is_active FROM users WHERE id = $1", people["seller"])
        assert (await ask(hr, people["seller"], leave_date="2027-02-01")).status_code == 201


async def test_who_may_ask_and_decide(client_for, office, people, db, clock):
    async with (
        client_for("user") as hr, client_for("manager") as hr_manager,
        client_for("boss") as boss, client_for("admin") as admin,
    ):
        assert (await boss.post("/api/offboarding", json={})).status_code == 403
        assert (await boss.get("/api/offboarding/people")).status_code == 403
        r = await ask(hr, people["user"])
        assert r.json()["detail"]["code"] == "own_leaving"
        people_shown = (await hr.get("/api/offboarding/people")).json()
        assert "user" not in [p["full_name"] for p in people_shown]

        # Managers do not decide about themselves; without another one an admin does.
        about_boss = (await ask(hr, await user_id(db, "boss"))).json()["id"]
        assert (await boss.get(f"/api/workflows/{about_boss}")).status_code == 404
        assert (await decide(admin, about_boss)).status_code == 204

        # Someone from HR does not find their own among the others.
        own = (await ask(hr_manager, people["user"])).json()["id"]
        assert (await hr.get(f"/api/workflows/{own}")).status_code == 404
        listed = (await hr.get("/api/workflows?scope=offboarding")).json()
        assert [w["id"] for w in listed] == [about_boss]
        assert (await hr.post(f"/api/workflows/{own}/stop")).status_code == 404


async def test_last_admin_is_never_locked(
    client_for, office, people, db, clock, work, password_hash
):
    async with client_for("user") as hr:
        r = await ask(hr, people["admin"])
        assert r.json()["detail"]["code"] == "last_admin"
        await db.execute(
            "INSERT INTO users (email, full_name, password_hash, role, department_id,"
            " must_change_password) VALUES ('admin2@test.vn', 'admin2', $1, 'admin', $2, false)",
            password_hash, office["IT"],
        )
        workflow = await leaving(
            client_for, people["admin"], "admin2", leave_date="2027-01-16"
        )
        # The other one was removed in the meantime.
        await db.execute("UPDATE users SET is_active = false WHERE full_name = 'admin2'")
        clock(date(2027, 1, 16))
        await work()
        failed = await view(hr, workflow)
        assert (failed["status"], failed["steps"][0]["error"]) == ("failed", "last_admin")
        assert await db.fetchval("SELECT is_active FROM users WHERE id = $1", people["admin"])
        r = await hr.post(f"/api/workflows/{workflow}/skip", json={"reason": "x"})
        assert r.status_code == 409
        await db.execute("UPDATE users SET is_active = true WHERE full_name = 'admin2'")
        await hr.post(f"/api/workflows/{workflow}/retry", json={})
        await work()
        assert (await view(hr, workflow))["steps"][0]["status"] == "done"


async def test_requests_waiting_for_the_leaver_go_to_someone_else(
    client_for, office, people, db, clock, work
):
    boss_id = await user_id(db, "boss")
    async with (
        client_for("user") as hr, client_for("admin") as admin, client_for("agent") as agent,
    ):
        # An open request that only this manager may decide on.
        pending = (await ask(hr, people["seller"], leave_date="2027-02-01")).json()["id"]
        workflow = await leaving(client_for, boss_id, "admin", leave_date="2027-01-16")
        assert (await view(hr, workflow))["leaver"]["approvals"] == 1
        await db.execute("UPDATE users SET is_active = false WHERE id = $1", people["admin"])
        clock(date(2027, 1, 16))
        await work()
        # Nobody is left to decide. The account is locked all the same.
        failed = await view(hr, workflow)
        assert failed["steps"][3]["error"] == "no_approver_left"
        assert not await db.fetchval("SELECT is_active FROM users WHERE id = $1", boss_id)
        await close_ticket(client_for, failed["steps"][2]["result"]["ticket_id"])
        await work()
        assert (await view(hr, workflow))["status"] == "failed"

        await db.execute("UPDATE users SET is_active = true WHERE id = $1", people["admin"])
        await hr.post(f"/api/workflows/{workflow}/retry", json={})
        await work()
        done = await view(hr, workflow)
        assert done["status"] == "done"
        assert done["steps"][3]["result"] == {
            "approvals": 1, "approvers": ["admin"], "tickets": 0,
        }
        assert (await decide(admin, pending)).status_code == 204
        assert (await agent.get(f"/api/workflows/{pending}")).status_code == 404


async def test_leaver_keeps_no_access_and_no_tickets(
    client_for, office, people, db, clock, work
):
    agent_id = await user_id(db, "agent")
    async with client_for("seller") as seller, client_for("agent") as agent:
        ticket = (await seller.post("/api/tickets", json={"title": "a", "description": "b"})).json()
        body = {"department_id": office["HR"], "reason": "x"}
        first = (await agent.post(f"/api/tickets/{ticket['id']}/access", json=body)).json()["id"]
        async with client_for("manager") as manager:
            await decide(manager, first)
        await work()
        await db.execute("UPDATE tickets SET status = 'in_progress' WHERE id = $1", ticket["id"])
        body["department_id"] = office["IT"]
        second = (await agent.post(f"/api/tickets/{ticket['id']}/access", json=body)).json()["id"]
    workflow = await leaving(client_for, people["seller"])
    await work()
    assert await db.fetchval("SELECT count(*) FROM document_grants") == 0
    assert await db.fetchval("SELECT status FROM workflows WHERE id = $1", second) == "stopped"
    assert await db.fetchval("SELECT count(*) FROM audit_log WHERE action = 'access.revoke'") == 1
    async with client_for("user") as hr:
        result = (await view(hr, workflow))["steps"][1]["result"]
    assert result == {"departments": ["HR"], "stopped": 1}

    # Now the one from IT who had taken the ticket.
    await leaving(client_for, agent_id, "admin")
    await work()
    assert await db.fetchval(
        "SELECT assignee_id FROM tickets WHERE id = $1", ticket["id"]
    ) is None


async def test_equipment_comes_from_the_first_day(client_for, office, db, clock, work):
    async with client_for("user") as hr, client_for("boss") as boss:
        start = (await hr.post("/api/onboarding", json={
            "full_name": "Bùi Ngọc Ánh", "position": "Nhân viên", "department_id": office["Sales"],
            "start_date": "2027-01-05", "contract": "Thử việc", "note": "",
            "email": "anh@test.vn", "equipment": [], "documents": [],
        })).json()["id"]
        data = (await view(hr, start))["data"] | {"equipment": ["laptop", "chuột"]}
        assert (await hr.put(f"/api/onboarding/{start}", json=data)).status_code == 204
        await hr.post(f"/api/onboarding/{start}/submit")
        await decide(boss, start)
        await work()
        found = {p["full_name"]: p for p in (await hr.get("/api/offboarding/people")).json()}
    assert found["Bùi Ngọc Ánh"]["equipment"] == ["laptop", "chuột"]
    assert found["seller"]["equipment"] == []
