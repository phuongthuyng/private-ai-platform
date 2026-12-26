from datetime import datetime
from zoneinfo import ZoneInfo

import pytest

from app import helpdesk
from tests.test_documents import upload

ZONE = ZoneInfo("Asia/Ho_Chi_Minh")
SUGGESTION = {"category": "printer", "priority": "high", "reason": "Có thể kẹt giấy."}
PROBLEM = {"title": "Máy in kẹt giấy", "description": "Máy in tầng 3 báo kẹt giấy từ sáng."}


async def create(client, **changes) -> dict:
    r = await client.post("/api/tickets", json=PROBLEM | changes)
    assert r.status_code == 201, r.text
    return r.json()


@pytest.mark.parametrize(("start", "priority", "due"), [
    # Wednesday 23/12/2026.
    ("2026-12-23 09:00", "high", "2026-12-23 10:00"),
    ("2026-12-23 11:30", "high", "2026-12-23 14:00"),
    ("2026-12-23 09:00", "medium", "2026-12-24 09:00"),
    ("2026-12-25 18:00", "high", "2026-12-28 09:00"),
    ("2026-12-26 10:00", "medium", "2026-12-28 17:30"),
    ("2026-12-23 08:00", "low", "2026-12-25 17:30"),
])
def test_due_time_counts_working_hours_only(start, priority, due):
    begin = datetime.fromisoformat(start).replace(tzinfo=ZONE)
    assert f"{helpdesk.due_at(begin, priority):%Y-%m-%d %H:%M}" == due


async def test_only_the_sender_and_the_helpdesk_see_a_ticket(client_for, apps):
    async with (
        client_for("user") as user, client_for("manager") as manager,
        client_for("admin") as agent,
    ):
        path = f"/api/tickets/{(await create(user))['id']}"
        assert (await user.get(path)).status_code == 200
        assert (await agent.get(path)).status_code == 200
        # Not even the sender's own manager.
        assert (await manager.get(path)).status_code == 404
        assert (await manager.patch(path, json={"status": "done"})).status_code == 404
        assert (await manager.post(f"{path}/messages", json={"content": "x"})).status_code == 404
        assert (await manager.get("/api/tickets")).json() == []
        assert (await user.get("/api/tickets/summary")).json() == {"mine": 1, "queue": None}
        assert (await agent.get("/api/tickets/summary")).json() == {"mine": 0, "queue": 1}


async def test_suggestions_wait_for_a_person_and_stay_inside_the_helpdesk(
    client_for, apps, run_jobs, model_server
):
    model_server.replies = [SUGGESTION]
    async with client_for("user") as user, client_for("admin") as agent:
        ticket = await create(user)
        path = f"/api/tickets/{ticket['id']}"
        await run_jobs()
        seen = (await agent.get(path)).json()
        assert seen["ai"] == SUGGESTION and seen["job_status"] == "done"
        assert seen["category"] is None and seen["priority"] is None
        await agent.post(f"{path}/messages", json={"content": "Hỏi lại kho", "internal": True})
        await agent.post(f"{path}/messages", json={"content": "Mở khay 2 giúp mình."})
        hidden = (await user.get(path)).json()
        assert "ai" not in hidden and hidden["similar"] is None
        assert [m["content"] for m in hidden["messages"]] == ["Mở khay 2 giúp mình."]
        assert "ai" not in (await user.get("/api/tickets")).json()[0]
        assert (await user.post(f"{path}/draft")).status_code == 403
        assert (
            await user.post(f"{path}/messages", json={"content": "x", "internal": True})
        ).status_code == 403


async def test_draft_uses_what_the_sender_may_read(
    client_for, apps, departments, index_all, run_jobs, model_server
):
    guide = "Máy in tầng 3 báo kẹt giấy: mở khay 2 trước rồi mới mở nắp sau."
    async with (
        client_for("manager") as hr, client_for("user") as user, client_for("seller") as seller,
        client_for("admin") as agent,
    ):
        await upload(agent, guide, name="may-in.txt")
        await agent.put(
            f"/api/admin/departments/{departments['HR']}/readable",
            json={"department_ids": [departments["IT"]]},
        )
        # Looks related, but is not a guide of the helpdesk.
        await upload(hr, f"Nội quy. {guide}", name="noi-quy.txt")
        await index_all()

        async def assisted(sender):
            model_server.replies = [SUGGESTION, "Bạn mở khay 2 trước rồi mới mở nắp sau nhé."]
            ticket = await create(sender)
            await run_jobs()
            return (await agent.get(f"/api/tickets/{ticket['id']}")).json()["ai"]

        # Sales may not read the guide: quoting it would leak it.
        assert "draft" not in await assisted(seller)
        ai = await assisted(user)
    assert ai["draft"].startswith("Bạn mở khay 2")
    assert [s["name"] for s in ai["sources"]] == ["may-in.txt"]
    assert ai["unverified_numbers"] == []


async def test_helpdesk_confirms_and_the_due_time_follows(client_for, apps, people, db):
    async with client_for("user") as user, client_for("admin") as agent:
        ticket = await create(user)
        path = f"/api/tickets/{ticket['id']}"
        r = await agent.patch(path, json={"priority": "high", "category": "printer"})
        changed = r.json()
        assert changed["priority"] == "high" and changed["due_at"] < ticket["due_at"]
        assert (
            await agent.patch(path, json={"assignee_id": people["user"]})
        ).json()["detail"]["code"] == "not_an_agent"
        # Answering takes the ticket.
        await agent.post(f"{path}/messages", json={"content": "Đang xem"})
        answered = (await agent.get(path)).json()
        assert (answered["status"], answered["assignee"]) == ("in_progress", "admin")
    details = await db.fetch("SELECT detail::text d FROM audit_log WHERE action LIKE 'ticket.%'")
    assert not any("kẹt giấy" in r["d"] for r in details)


async def test_sender_can_only_close_and_reopens_by_writing(client_for, apps):
    async with client_for("user") as user, client_for("admin") as agent:
        path = f"/api/tickets/{(await create(user))['id']}"
        assert (await user.patch(path, json={"priority": "high"})).status_code == 403
        assert (await user.patch(path, json={"status": "in_progress"})).status_code == 403
        closed = (await user.patch(path, json={"status": "done"})).json()
        assert closed["closed_at"]
        assert (await agent.get("/api/tickets?scope=queue")).json() == []
        assert len((await agent.get("/api/tickets?scope=queue&closed=true")).json()) == 1
        await user.post(f"{path}/messages", json={"content": "Vẫn bị"})
        reopened = (await user.get(path)).json()
        assert reopened["status"] == "in_progress" and reopened["closed_at"] is None


async def test_ticket_works_without_the_model(client_for, apps, run_jobs, model_server):
    model_server.fail = True
    async with client_for("user") as user, client_for("admin") as agent:
        path = f"/api/tickets/{(await create(user))['id']}"
        await run_jobs()
        seen = (await agent.get(path)).json()
        assert (seen["job_status"], seen["job_error"]) == ("failed", "model_unavailable")
        model_server.fail = False
        model_server.replies = [SUGGESTION]
        assert (await agent.post(f"{path}/draft")).status_code == 202
        await run_jobs()
        assert (await agent.get(path)).json()["job_status"] == "done"


def test_draft_does_not_claim_work_nobody_did():
    draft = "Mình đã kiểm tra lại DNS. Bạn mở lại VPN giúp mình. Mạng sẽ được nối lại trong 1 giờ."
    assert helpdesk.without_claims(draft) == "Bạn mở lại VPN giúp mình."
