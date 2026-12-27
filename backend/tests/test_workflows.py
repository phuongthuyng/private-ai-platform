"""New employees, approvals and access to documents, up to the point of a crash."""
import asyncpg
import pytest

from app import automation, tools
from tests.test_documents import QUESTION, ask, upload, used_sources

NOTE = "Cần laptop và màn hình 24 inch, đọc tài liệu phòng IT."
CALLS = [
    ("prepare_equipment", {"items": ["laptop", "Màn hình 24 inch", "điện thoại"]}),
    ("request_documents", {"department": "IT"}),
    ("request_documents", {"department": "Sales"}),
    ("delete_user", {"id": 1}),
]
WARM = "Phòng Kinh doanh rất vui được đón bạn! Tôi là Ánh. Gọi số 1080 nhé."


@pytest.fixture
async def office(db, people, departments, password_hash, monkeypatch) -> dict[str, int]:
    """HR runs onboarding, IT the helpdesk; Sales has a manager. Returns department ids."""
    monkeypatch.setattr(automation, "RETRY_SECONDS", 0)
    await db.execute(
        "INSERT INTO department_apps VALUES ($1, 'onboarding'), ($2, 'helpdesk')",
        departments["HR"], departments["IT"],
    )
    await db.execute(
        "INSERT INTO users"
        " (email, full_name, password_hash, role, department_id, must_change_password)"
        " VALUES ('boss@test.vn', 'boss', $1, 'dept_manager', $2, false),"
        " ('agent@test.vn', 'agent', $1, 'user', $3, false)",
        password_hash, departments["Sales"], departments["IT"],
    )
    return departments


async def start(hr, office, run_jobs=None, **changes) -> str:
    """A draft for a new employee of Sales. Returns its path below /api."""
    r = await hr.post("/api/onboarding", json={
        "full_name": "Bùi Ngọc Ánh", "position": "Nhân viên kinh doanh",
        "department_id": office["Sales"], "start_date": "2027-01-05",
        "contract": "Thử việc 2 tháng", "note": "",
    } | changes)
    assert r.status_code == 201, r.text
    if run_jobs:
        await run_jobs()
    return str(r.json()["id"])


async def view(client, workflow) -> dict:
    r = await client.get(f"/api/workflows/{workflow}")
    assert r.status_code == 200, r.text
    return r.json()


async def submit(hr, workflow) -> None:
    r = await hr.post(f"/api/onboarding/{workflow}/submit")
    assert r.status_code == 204, r.text


async def decide(client, workflow, approve=True, note="", version=None):
    version = version or (await view(client, workflow))["version"]
    return await client.post(
        f"/api/workflows/{workflow}/decision",
        json={"approve": approve, "note": note, "version": version},
    )


def statuses(workflow: dict) -> dict[str, str]:
    return {s["action"]: s["status"] for s in workflow["steps"]}


# Planning

async def test_model_only_suggests_what_the_note_says(
    client_for, office, run_jobs, model_server
):
    model_server.replies = [CALLS[:1], CALLS[1:]]
    async with client_for("user") as hr:
        draft = await view(hr, await start(hr, office, run_jobs, note=NOTE))
    # The phone, the unnamed department and the unknown tool are gone.
    assert draft["data"]["equipment"] == ["laptop", "Màn hình 24 inch"]
    assert draft["data"]["documents"] == [office["IT"]]
    assert draft["data"]["email"] == "anh.bui@test.vn"
    assert draft["status"] == "draft"
    # One tool at a time, and only the department that the note names.
    [[equipment], [documents]] = [c["tools"] for c in model_server.calls]
    assert equipment["function"]["name"] == "prepare_equipment"
    offered = documents["function"]["parameters"]["properties"]["department"]["enum"]
    assert offered == ["IT"]


@pytest.mark.parametrize("calls", [
    [], [("prepare_equipment", {"items": "laptop"}), ("request_documents", {"department": ["IT"]})],
])
async def test_bad_tool_calls_add_nothing(client_for, office, run_jobs, model_server, calls):
    model_server.replies = [calls, calls]
    async with client_for("user") as hr:
        data = (await view(hr, await start(hr, office, run_jobs, note=NOTE)))["data"]
    assert (data["equipment"], data["documents"]) == ([], [])


async def test_draft_works_without_the_model(client_for, office, run_jobs, model_server):
    model_server.fail = True
    async with client_for("user") as hr:
        workflow = await start(hr, office, run_jobs, note=NOTE)
        draft = await view(hr, workflow)
        assert (draft["job_status"], draft["job_error"]) == ("failed", "model_unavailable")
        fields = ("full_name", "position", "department_id", "start_date", "contract", "note")
        r = await hr.put(f"/api/onboarding/{workflow}", json={
            **{k: draft["data"][k] for k in fields},
            "email": "anh@test.vn", "equipment": ["laptop"], "documents": [office["IT"]],
        })
        assert r.status_code == 204, r.text
        await submit(hr, workflow)
        assert list(statuses(await view(hr, workflow))) == [
            "create_account", "request_documents", "create_ticket", "draft_welcome",
        ]


async def test_email_suggestion_avoids_taken_ones(db, people):
    assert await automation.suggest_email(db, "Đỗ Thị Hường", "test.vn") == "huong.do@test.vn"
    await db.execute("UPDATE users SET email = 'huong.do@test.vn' WHERE full_name = 'user'")
    assert await automation.suggest_email(db, "Đỗ Thị Hường", "test.vn") == "huong.do2@test.vn"


def test_departments_are_matched_as_whole_words():
    calls = [("t", {"department": "IT"})]
    assert tools.named_departments(calls, "t", "Ngồi gần exit, thêm suIT", {"IT": 1}) == []
    assert tools.named_departments(calls, "t", "đọc tài liệu phòng it", {"IT": 1}) == [1]


def test_only_sentences_about_documents_reach_the_model():
    note = "Ngồi cạnh phòng IT. Cần đọc tài liệu phòng Sales.\nHồ sơ cá nhân nộp sau."
    assert tools.about_documents(note, {"IT": 1, "Sales": 2}) == "Cần đọc tài liệu phòng Sales."
    assert tools.about_documents("Ngồi cạnh phòng IT.", {"IT": 1}) == ""


# Approval

async def test_nothing_happens_before_the_approval(client_for, office, run_jobs, db):
    before = await db.fetchval("SELECT count(*) FROM users")
    async with client_for("user") as hr, client_for("boss") as boss:
        workflow = await start(hr, office)
        await run_jobs()
        await submit(hr, workflow)
        await run_jobs()
        assert set(statuses(await view(hr, workflow)).values()) == {"pending"}
        assert await db.fetchval("SELECT count(*) FROM users") == before
        assert await db.fetchval("SELECT count(*) FROM tickets") == 0
        assert (await boss.get("/api/workflows/summary")).json() == {"waiting": 1}
        assert (await decide(boss, workflow)).status_code == 204
        await run_jobs()
        done = await view(hr, workflow)
    assert done["status"] == "done" and set(statuses(done).values()) == {"done"}
    assert await db.fetchval("SELECT count(*) FROM users") == before + 1


async def test_database_refuses_to_run_without_a_decision(client_for, office, db):
    async with client_for("user") as hr:
        workflow = int(await start(hr, office))
        await submit(hr, workflow)
    with pytest.raises(asyncpg.CheckViolationError):
        await db.execute("UPDATE workflows SET status = 'running' WHERE id = $1", workflow)
    with pytest.raises(asyncpg.CheckViolationError):
        await db.execute("UPDATE workflows SET decided_by = submitted_by WHERE id = $1", workflow)


async def test_only_the_departments_manager_decides(client_for, office):
    async with (
        client_for("user") as hr, client_for("manager") as hr_manager, client_for("boss") as boss,
        client_for("admin") as admin, client_for("seller") as seller,
    ):
        workflow = await start(hr, office)
        await submit(hr, workflow)
        # HR sees it but does not decide, not even its manager.
        for person in (hr, hr_manager):
            assert (await decide(person, workflow)).status_code == 403
        for person in (admin, seller):
            assert (await person.get(f"/api/workflows/{workflow}")).status_code == 404
            assert (await person.get("/api/workflows?scope=waiting")).json() == []
            assert (await decide(person, workflow, version=1)).status_code == 404
        assert (await seller.get("/api/workflows?scope=onboarding")).status_code == 403
        assert (await seller.post("/api/onboarding", json={})).status_code == 403
        assert (await decide(boss, workflow)).status_code == 204
        assert (await decide(boss, workflow)).status_code == 409


async def test_nobody_approves_their_own_request(client_for, office, db):
    async with client_for("manager") as hr_manager, client_for("admin") as admin:
        workflow = await start(hr_manager, office, department_id=office["HR"])
        await submit(hr_manager, workflow)
        assert (await decide(hr_manager, workflow)).status_code == 403
        # Without another manager an admin decides.
        assert (await decide(admin, workflow)).status_code == 204
        await db.execute("UPDATE users SET is_active = false WHERE full_name = 'admin'")
        other = await start(hr_manager, office, department_id=office["HR"])
        r = await hr_manager.post(f"/api/onboarding/{other}/submit")
    assert r.json()["detail"]["code"] == "no_approver"


async def test_rejection_needs_a_reason_and_can_be_sent_again(client_for, office, run_jobs):
    async with client_for("user") as hr, client_for("boss") as boss:
        workflow = await start(hr, office)
        await submit(hr, workflow)
        r = await decide(boss, workflow, approve=False)
        assert r.json()["detail"]["code"] == "reason_required"
        assert (await decide(boss, workflow, False, "Sai ngày")).status_code == 204
        await run_jobs()
        rejected = await view(hr, workflow)
        assert (rejected["status"], rejected["note"]) == ("rejected", "Sai ngày")
        data = {k: v for k, v in rejected["data"].items() if k != "proposed"}
        r = await hr.put(f"/api/onboarding/{workflow}", json=data | {"start_date": "2027-01-12"})
        assert r.status_code == 204, r.text
        await submit(hr, workflow)
        # A page still showing the first version cannot approve the second one.
        assert (await decide(boss, workflow, version=1)).status_code == 409
        assert (await decide(boss, workflow, version=2)).status_code == 204


async def test_waiting_request_cannot_be_changed(client_for, office):
    async with client_for("user") as hr:
        workflow = await start(hr, office)
        data = (await view(hr, workflow))["data"]
        await submit(hr, workflow)
        r = await hr.put(f"/api/onboarding/{workflow}", json=data | {"email": "x@test.vn"})
        assert r.status_code == 409


# Running

async def approved(client_for, office, run_jobs, **changes) -> str:
    async with client_for("user") as hr, client_for("boss") as boss:
        workflow = await start(hr, office, **changes)
        await submit(hr, workflow)
        assert (await decide(boss, workflow)).status_code == 204
    return workflow


async def test_a_run_leaves_everything_ready(client_for, office, run_jobs, model_server, db):
    model_server.replies = [CALLS[:1], CALLS[1:], WARM]
    async with client_for("user") as hr, client_for("boss") as boss:
        workflow = await start(hr, office, run_jobs, note=NOTE)
        await submit(hr, workflow)
        await decide(boss, workflow)
        await run_jobs()
        done = await view(hr, workflow)
        account, documents, ticket, letter = (s["result"] for s in done["steps"])
        assert letter["text"] == (
            "Chào Bùi Ngọc Ánh,\n\nPhòng Kinh doanh rất vui được đón bạn!\n\n"
            "Bạn bắt đầu làm việc ngày 05/01/2027, vị trí Nhân viên kinh doanh, phòng Sales."
            " Người quản lý của bạn là boss. Email công ty của bạn là anh.bui@test.vn,"
            " bộ phận IT đưa mật khẩu khi bàn giao.\n\nPhòng Nhân sự"
        )
        created = await db.fetchrow("SELECT * FROM users WHERE id = $1", account["user_id"])
        assert (created["email"], created["role"]) == ("anh.bui@test.vn", "user")
        assert created["must_change_password"]
        text = (await hr.get(f"/api/tickets/{ticket['ticket_id']}")).json()["description"]
        assert "laptop, Màn hình 24 inch" in text and "05/01/2027" in text
        # The owner of the documents decides on them, not the new employee's manager.
        assert (await boss.get(f"/api/workflows/{documents['workflow_id']}")).status_code == 404
        assert done["steps"][1]["request_status"] == "waiting"
        assert await db.fetchval("SELECT count(*) FROM document_grants") == 0
        async with client_for("admin") as admin:
            assert (await decide(admin, documents["workflow_id"])).status_code == 204
            await run_jobs()
        assert await db.fetchval("SELECT user_id FROM document_grants") == account["user_id"]
    log = await db.fetch(
        "SELECT action, actor_email FROM audit_log WHERE action = 'user.create' OR"
        " action LIKE 'workflow.%' ORDER BY id"
    )
    # What the system did carries the name of the person who approved it.
    assert ("user.create", "boss@test.vn") in [tuple(r) for r in log]


async def test_retry_goes_on_from_the_failed_step(client_for, office, run_jobs, db):
    workflow = await approved(client_for, office, run_jobs)
    await db.execute("UPDATE users SET email = 'anh.bui@test.vn' WHERE full_name = 'seller'")
    async with client_for("user") as hr:
        await run_jobs()
        failed = await view(hr, workflow)
        assert failed["status"] == "failed"
        assert failed["steps"][0]["error"] == "email_exists"
        # The steps after it wait.
        assert [s["status"] for s in failed["steps"][1:]] == ["pending", "pending"]
        assert await db.fetchval("SELECT count(*) FROM tickets") == 0
        path = f"/api/workflows/{workflow}/retry"
        assert (await hr.post(path, json={"email": "anh.bui2@test.vn"})).status_code == 204
        await run_jobs()
        assert (await view(hr, workflow))["status"] == "done"
        assert (await hr.post(path, json={})).status_code == 409
    assert await db.fetchval("SELECT count(*) FROM users WHERE email = 'anh.bui2@test.vn'") == 1


async def test_finished_steps_do_not_run_again(client_for, office, run_jobs, model_server, db):
    model_server.fail = True
    workflow = await approved(client_for, office, run_jobs)
    async with client_for("user") as hr:
        await run_jobs()
        failed = await view(hr, workflow)
        assert statuses(failed) == {
            "create_account": "done", "create_ticket": "done", "draft_welcome": "failed",
        }
        assert failed["steps"][2]["attempts"] == 3
        for _ in range(2):
            assert (await hr.post(f"/api/workflows/{workflow}/retry", json={})).status_code == 204
            await run_jobs()
        model_server.fail = False
        await hr.post(f"/api/workflows/{workflow}/retry", json={})
        await run_jobs()
        assert (await view(hr, workflow))["status"] == "done"
    assert await db.fetchval("SELECT count(*) FROM tickets") == 1
    assert await db.fetchval("SELECT count(*) FROM users WHERE email = 'anh.bui@test.vn'") == 1


async def test_crash_inside_a_step_leaves_no_half_done_work(
    client_for, office, run_jobs, db, monkeypatch
):
    """The account and the record of the step are saved together or not at all."""
    workflow = await approved(client_for, office, run_jobs)
    record, crashed = automation.audit.record, []

    async def crash(conn, action, **values):
        await record(conn, action, **values)
        if action == "workflow.step" and not crashed:
            crashed.append(action)
            raise asyncpg.InterfaceError("connection lost")

    monkeypatch.setattr(automation.audit, "record", crash)
    await run_jobs()
    assert await db.fetchval("SELECT count(*) FROM users WHERE email = 'anh.bui@test.vn'") == 0
    async with client_for("user") as hr:
        assert (await view(hr, workflow))["steps"][0]["error"] == "internal_error"
        await hr.post(f"/api/workflows/{workflow}/retry", json={})
        await run_jobs()
        assert (await view(hr, workflow))["status"] == "done"
    assert await db.fetchval("SELECT count(*) FROM users WHERE email = 'anh.bui@test.vn'") == 1


async def test_skipping_needs_a_reason_and_is_logged(client_for, office, run_jobs, db):
    workflow = await approved(client_for, office, run_jobs)
    await db.execute("UPDATE users SET email = 'anh.bui@test.vn' WHERE full_name = 'seller'")
    async with client_for("user") as hr, client_for("boss") as boss:
        await run_jobs()
        path = f"/api/workflows/{workflow}/skip"
        assert (await hr.post(path, json={"reason": " "})).status_code == 422
        assert (await boss.post(path, json={"reason": "x"})).status_code == 403
        assert (await hr.post(path, json={"reason": "Đã có tài khoản"})).status_code == 204
        await run_jobs()
        done = await view(hr, workflow)
    assert done["status"] == "done"
    assert (done["steps"][0]["status"], done["steps"][0]["skip_reason"]) == (
        "skipped", "Đã có tài khoản"
    )
    entry = await db.fetchrow("SELECT * FROM audit_log WHERE action = 'workflow.skip'")
    assert entry["detail"] == {"step": "create_account", "reason": "Đã có tài khoản"}


async def test_stopped_workflow_never_goes_on(client_for, office, run_jobs, db):
    workflow = await approved(client_for, office, run_jobs)
    async with client_for("user") as hr:
        assert (await hr.post(f"/api/workflows/{workflow}/stop")).status_code == 204
        await run_jobs()
        # Even a job that had already picked it up.
        await automation.execute(db, None, int(workflow))
        stopped = await view(hr, workflow)
        assert (await hr.post(f"/api/workflows/{workflow}/retry", json={})).status_code == 409
    assert stopped["status"] == "stopped" and set(statuses(stopped).values()) == {"pending"}
    assert await db.fetchval("SELECT count(*) FROM tickets") == 0


# Access to documents

@pytest.fixture
async def ticket(client_for, office) -> int:
    async with client_for("user") as user:
        r = await user.post("/api/tickets", json={
            "title": "Cần tài liệu phòng Sales", "description": "Không mở được bảng giá.",
        })
    return r.json()["id"]


async def test_model_proposes_access_for_a_ticket(
    client_for, office, ticket, run_jobs, model_server
):
    model_server.replies = [
        {"category": "access", "priority": "low", "reason": "Có thể thiếu quyền."},
        [("grant_document_access", {"department": "Sales"})],
    ]
    await run_jobs()
    async with client_for("agent") as agent:
        seen = (await agent.get(f"/api/tickets/{ticket}")).json()
        assert seen["ai"]["access_department_id"] == office["Sales"]
        assert (await agent.get(f"/api/tickets/{ticket}/access")).json() is None


async def test_access_is_granted_after_the_owner_agrees_and_expires(
    client_for, office, ticket, run_jobs, index_all, db
):
    async with (
        client_for("user") as user, client_for("agent") as agent, client_for("boss") as boss,
        client_for("manager") as manager,
    ):
        document = (await upload(boss)).json()["id"]
        await index_all()
        body = {"department_id": office["Sales"], "days": 30, "reason": "Đối chiếu bảng giá"}
        path = f"/api/tickets/{ticket}/access"
        assert (await user.post(path, json=body)).status_code == 403
        workflow = (await agent.post(path, json=body)).json()["id"]
        assert (await agent.post(path, json=body)).json()["detail"]["code"] == "already_requested"
        await run_jobs()
        assert not used_sources(await ask(user, QUESTION))
        assert (await user.get(f"/api/documents/{document}")).status_code == 404

        seen = await view(boss, workflow)
        assert seen["access"]["documents"] == {"internal": 1}
        assert (seen["data"]["person"], seen["access"]["person_department"]) == ("user", "HR")
        assert (await decide(boss, workflow)).status_code == 204
        await run_jobs()

        assert used_sources(await ask(user, QUESTION))
        assert (await user.get(f"/api/documents/{document}/text")).status_code == 200
        # For this person only, not for the whole department.
        assert (await manager.get(f"/api/documents/{document}")).status_code == 404
        closed = (await user.get(f"/api/tickets/{ticket}")).json()
        assert closed["status"] == "done"
        assert "Người duyệt: boss" in closed["messages"][0]["content"]
        assert [g["department"] for g in (await user.get("/api/me")).json()["document_grants"]] == [
            "Sales"
        ]
        await db.execute("UPDATE document_grants SET expires_at = now()")
        assert (await user.get(f"/api/documents/{document}")).status_code == 404
        assert not used_sources(await ask(user, QUESTION))


async def test_owner_takes_access_back(client_for, office, ticket, run_jobs, db):
    async with (
        client_for("agent") as agent, client_for("boss") as boss,
        client_for("manager") as manager, client_for("user") as user,
    ):
        body = {"department_id": office["Sales"], "reason": "x"}
        workflow = (await agent.post(f"/api/tickets/{ticket}/access", json=body)).json()["id"]
        await decide(boss, workflow)
        await run_jobs()
        [grant] = (await boss.get("/api/grants")).json()
        assert (grant["person"], grant["granted_by"]) == ("user", "boss")
        assert (await manager.get("/api/grants")).json() == []
        assert (await manager.delete(f"/api/grants/{grant['id']}")).status_code == 404
        assert (await user.delete(f"/api/grants/{grant['id']}")).status_code == 403
        assert (await boss.delete(f"/api/grants/{grant['id']}")).status_code == 204
        assert (await user.get("/api/me")).json()["document_grants"] == []
    entry = await db.fetchrow("SELECT * FROM audit_log WHERE action = 'access.revoke'")
    assert (entry["target"], entry["detail"]) == ("user@test.vn", {"department": "Sales"})


async def test_refused_access_tells_the_helpdesk_only(client_for, office, ticket, run_jobs, db):
    async with (
        client_for("agent") as agent, client_for("boss") as boss, client_for("user") as user,
    ):
        path = f"/api/tickets/{ticket}/access"
        body = {"department_id": office["Sales"], "reason": "x"}
        workflow = (await agent.post(path, json=body)).json()["id"]
        await decide(boss, workflow, approve=False, note="Dùng bản tóm tắt")
        await run_jobs()
        assert await db.fetchval("SELECT count(*) FROM document_grants") == 0
        assert (await agent.get(path)).json()["status"] == "rejected"
        notes = (await agent.get(f"/api/tickets/{ticket}")).json()["messages"]
        assert "Dùng bản tóm tắt" in notes[0]["content"]
        assert (await user.get(f"/api/tickets/{ticket}")).json()["messages"] == []


async def test_helpdesk_cannot_ask_for_itself(client_for, office):
    async with client_for("agent") as agent:
        ticket = (await agent.post("/api/tickets", json={"title": "a", "description": "b"})).json()
        r = await agent.post(
            f"/api/tickets/{ticket['id']}/access",
            json={"department_id": office["Sales"], "reason": "x"},
        )
    assert r.json()["detail"]["code"] == "own_request"
