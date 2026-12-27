"""The outbox, and what n8n may read."""
from datetime import timedelta

import httpx
import pytest

from app import events
from app.automation import today
from app.config import settings

TOKEN = {"Authorization": "Bearer n8n-secret"}
PATHS = ("approvals", "tickets", "invoices", "first-days", "grants", "idle-accounts",
         "weekly-report")


@pytest.fixture(autouse=True)
def connected(monkeypatch):
    monkeypatch.setattr(settings, "automation_token", "n8n-secret")
    monkeypatch.setattr(settings, "webhook_token", "hook-secret")
    monkeypatch.setattr(settings, "n8n_url", "http://n8n")


@pytest.fixture
async def n8n(client_for):
    async with client_for(None) as client:
        async def read(path: str) -> list[dict]:
            r = await client.get(f"/api/automation/{path}", headers=TOKEN)
            assert r.status_code == 200, r.text
            return r.json()

        yield read


@pytest.fixture
def receiver():
    """n8n's webhook: `status` is what it answers with."""
    class Receiver:
        status, received = 200, []

        def __call__(self, request: httpx.Request) -> httpx.Response:
            self.received = [*self.received, request]
            return httpx.Response(self.status)

    return Receiver()


async def deliver(db, receiver) -> bool:
    async with httpx.AsyncClient(transport=httpx.MockTransport(receiver)) as client:
        return await events.deliver_next(db, client)


async def test_an_event_is_sent_until_it_is_received(db, receiver):
    await events.emit(db, "k1", "incident", {"code": "INC-0001"})
    await events.emit(db, "k1", "incident", {"code": "INC-0001"})
    receiver.status = 503
    assert await deliver(db, receiver)
    row = await db.fetchrow("SELECT * FROM events")
    assert (row["attempts"], row["last_error"], row["delivered_at"]) == (1, "http_503", None)
    # Waits before trying again.
    assert not await deliver(db, receiver)
    receiver.status = 200
    await db.execute("UPDATE events SET next_attempt_at = now()")
    assert await deliver(db, receiver)
    assert not await deliver(db, receiver)
    assert len(receiver.received) == 2
    request = receiver.received[-1]
    assert request.url == "http://n8n/webhook/incident"
    assert request.headers["x-webhook-token"] == "hook-secret"
    assert b'"key":"k1"' in request.content.replace(b": ", b":")


async def test_an_event_is_undone_with_its_change(db):
    with pytest.raises(RuntimeError):
        async with db.acquire() as conn, conn.transaction():
            await events.emit(conn, "k", "incident", {})
            raise RuntimeError
    assert await db.fetchval("SELECT count(*) FROM events") == 0


async def test_old_news_is_not_sent(db, receiver):
    await events.emit(db, "k", "incident", {})
    await db.execute("UPDATE events SET created_at = now() - interval '4 days'")
    assert not await deliver(db, receiver)


async def test_without_n8n_nothing_piles_up(db, monkeypatch):
    monkeypatch.setattr(settings, "n8n_url", "")
    await events.emit(db, "k", "incident", {})
    assert await db.fetchval("SELECT count(*) FROM events") == 0


@pytest.mark.parametrize("path", PATHS)
async def test_a_signed_in_admin_is_not_n8n(client_for, path):
    async with client_for("admin") as client:
        assert (await client.get(f"/api/automation/{path}")).status_code == 401


async def test_nothing_to_say_means_no_messages(n8n, office):
    for path in PATHS[:-1]:
        assert await n8n(path) == [], path


async def _workflow(db, kind, creator, department, data, status="waiting", hours=30) -> int:
    return await db.fetchval(
        "INSERT INTO workflows (kind, department_id, created_by, data, status, version,"
        " submitted_by, submitted_at, job_status) VALUES ($1, $2, $3, $4, $5, 1, $3,"
        " now() - make_interval(hours => $6), 'done') RETURNING id",
        kind, department, creator, data, status, hours,
    )


async def test_approvers_are_reminded_after_a_day(n8n, db, people, office):
    data = {"full_name": "Bùi Ngọc Ánh", "start_date": "2099-01-01"}
    await _workflow(db, "onboarding", people["user"], office["Sales"], data)
    await _workflow(db, "onboarding", people["user"], office["Sales"], data, hours=2)
    [reminder] = await n8n("approvals")
    assert reminder["to"] == "boss@test.vn"
    assert [i["code"] for i in reminder["items"]] == ["WF-0001"]
    # Messages leave the application, so they carry codes and no names from the request.
    assert "Ánh" not in str(reminder)
    assert (await n8n("approvals"))[0]["key"] == reminder["key"]


async def test_overdue_tickets_go_to_the_one_working_on_them(n8n, db, people, office):
    agent = await db.fetchval("SELECT id FROM users WHERE email = 'agent@test.vn'")
    for assignee in (agent, None):
        await db.execute(
            "INSERT INTO tickets (requester_id, title, description, due_at, assignee_id)"
            " VALUES ($1, 'Máy in', 'Bí mật', now() - interval '1 hour', $2)",
            people["user"], assignee,
        )
    reminders = {r["to"]: [i["code"] for i in r["items"]] for r in await n8n("tickets")}
    assert reminders == {
        "admin@test.vn": ["IT-0002"], "agent@test.vn": ["IT-0001", "IT-0002"],
    }


async def test_invoices_are_for_their_own_department(n8n, db, people, apps, departments):
    for department, days in (("Sales", 5), ("Sales", 1), ("HR", 5)):
        await db.execute(
            "INSERT INTO invoices (department_id, uploaded_by, name, sha256, size, created_at)"
            " VALUES ($1, $2, 'a.pdf', $3, 1, now() - make_interval(days => $4))",
            departments[department], people["seller"], f"{department}{days}", days,
        )
    [reminder] = await n8n("invoices")
    assert (reminder["to"], len(reminder["items"])) == ("seller@test.vn", 1)


async def test_hr_is_reminded_before_the_first_day(n8n, db, people, office):
    for days, status in ((1, "waiting"), (10, "waiting"), (1, "stopped")):
        start = (today() + timedelta(days=days)).isoformat()
        await _workflow(
            db, "onboarding", people["user"], office["Sales"], {"start_date": start}, status
        )
    reminders = await n8n("first-days")
    assert {r["to"] for r in reminders} == {"manager@test.vn", "user@test.vn"}
    assert [i["code"] for i in reminders[0]["items"]] == ["WF-0001"]


async def test_managers_hear_about_ending_access(n8n, db, people, office):
    workflow = await _workflow(db, "access", people["user"], office["Sales"], {})
    for person, days in (("user", 3), ("admin", 30)):
        await db.execute(
            "INSERT INTO document_grants (user_id, owner_id, workflow_id, granted_by, expires_at)"
            " VALUES ($1, $2, $3, $4, now() + make_interval(days => $5))",
            people[person], office["Sales"], workflow, people["admin"], days,
        )
    [reminder] = await n8n("grants")
    assert (reminder["to"], len(reminder["items"])) == ("boss@test.vn", 1)


async def test_idle_accounts_are_counted_not_named(n8n, db, people):
    await db.execute("UPDATE users SET last_login_at = now() - interval '70 days'"
                     " WHERE email IN ('user@test.vn', 'seller@test.vn')")
    await db.execute("UPDATE users SET is_active = false WHERE email = 'seller@test.vn'")
    [reminder] = await n8n("idle-accounts")
    assert (reminder["to"], reminder["count"]) == ("admin@test.vn", 1)
    assert "user@test.vn" not in str(reminder)


async def test_the_weekly_report_covers_what_each_reader_may_see(n8n, db, people, departments):
    last_week = today() - timedelta(days=today().weekday() + 4)
    for person, department in (("user", "HR"), ("seller", "Sales"), ("seller", "Sales")):
        await db.execute(
            "INSERT INTO llm_requests (user_id, department_id, purpose, model, status, at, found)"
            " VALUES ($1, $2, 'documents', 'm', 'ok', $3::date + interval '10 hours', false)",
            people[person], departments[department], last_week,
        )
    reports = {r["to"]: r for r in await n8n("weekly-report")}
    assert set(reports) == {"admin@test.vn", "manager@test.vn"}
    company, hr = reports["admin@test.vn"]["numbers"], reports["manager@test.vn"]["numbers"]
    assert (company["questions"], company["people"], company["incidents"]) == (3, 2, 0)
    assert (hr["questions"], hr["not_found"]) == (1, 1)
    assert "incidents" not in hr
