"""Which department runs which app, and the HR and IT assistants."""
import pytest

from tests.conftest import events
from tests.test_documents import QUESTION, upload


async def test_apps_follow_the_department(client_for, apps):
    async def mine(name):
        async with client_for(name) as client:
            return (await client.get("/api/me")).json()["apps"]

    assert await mine("admin") == ["helpdesk"]
    assert await mine("seller") == ["invoices", "sheets"]
    # Every manager can make reports.
    assert await mine("manager") == ["hr", "sheets"]
    assert await mine("user") == ["hr"]


@pytest.mark.parametrize(("name", "path"), [
    ("admin", "/api/invoices"), ("user", "/api/invoices"),
    ("admin", "/api/sheets"), ("user", "/api/sheets"),
    ("seller", "/api/tickets?scope=queue"), ("user", "/api/tickets/agents"),
])
async def test_other_departments_are_kept_out(client_for, apps, name, path):
    async with client_for(name) as client:
        assert (await client.get(path)).status_code == 403


async def test_admin_assigns_apps_and_it_is_logged(client_for, apps, db):
    hr = await db.fetchval("SELECT id FROM departments WHERE name = 'HR'")
    path = f"/api/admin/departments/{hr}/apps"
    async with client_for("admin") as admin, client_for("user") as user:
        assert (await user.put(path, json={"apps": ["invoices"]})).status_code == 403
        assert (await admin.put(path, json={"apps": ["payroll"]})).status_code == 422
        r = await admin.put(path, json={"apps": ["invoices"]})
        assert r.json() == {"apps": ["invoices"]}
        # Applies at once, in both directions.
        assert (await user.get("/api/invoices")).status_code == 200
        assert (await user.get("/api/me")).json()["apps"] == ["invoices"]
    entry = await db.fetchrow("SELECT * FROM audit_log WHERE action = 'department.apps'")
    assert entry["detail"] == {"before": ["hr"], "after": ["invoices"]}


async def test_hr_assistant_only_uses_hr_documents(
    client_for, apps, index_all, model_server
):
    async with client_for("manager") as manager, client_for("admin") as admin:
        await upload(manager, company_wide="true")
        await upload(admin, name="it.txt", company_wide="true")
        await index_all()
        async with client_for("seller") as seller:
            assert (await seller.get("/api/me")).json()["hr_documents"] == 1

            async def names(assistant):
                r = await seller.post(
                    "/api/chat", json={"message": QUESTION, "assistant": assistant}
                )
                sources = next(e["sources"] for e in events(r) if "sources" in e)
                return {s["name"] for s in sources}, r.headers["x-conversation-id"]

            found, _ = await names("it")
            assert found == {"it.txt"}
            found, conversation = await names("hr")
            assert len(found) == 1 and "it.txt" not in found

            # A follow-up stays with the same assistant.
            r = await seller.post("/api/chat", json={
                "message": QUESTION, "conversation_id": int(conversation),
            })
            sources = next(e["sources"] for e in events(r) if "sources" in e)
            assert {s["name"] for s in sources} == found
            saved = (await seller.get(f"/api/conversations/{conversation}")).json()
            assert saved["assistant"] == "hr"


async def test_hr_assistant_does_not_widen_access(client_for, apps, index_all):
    async with client_for("manager") as manager, client_for("seller") as seller:
        await upload(manager)
        await index_all()
        r = await seller.post("/api/chat", json={"message": QUESTION, "assistant": "hr"})
        assert not any("sources" in e for e in events(r))
        assert events(r)[-1]["found"] is False


async def test_it_assistant_asks_for_steps(client_for, apps, index_all, model_server):
    model_server.tokens = ["1. Mở khay 2.\n2. Mở nắp sau."]
    async with client_for("admin") as admin:
        await upload(admin)
        await index_all()
        r = await admin.post("/api/chat", json={"message": QUESTION, "assistant": "it"})
    assert "danh sách đánh số" in model_server.calls[-1]["messages"][1]["content"]
    # The numbers of the list itself are not claims to check.
    assert "1" not in events(r)[-1]["unverified_numbers"]
