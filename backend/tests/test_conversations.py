import asyncio

import pytest

from app import worker
from tests.conftest import events
from tests.test_documents import (  # noqa: F401 - fixtures
    QUESTION,
    TEXT,
    departments,
    document,
    index_all,
    upload,
    used_sources,
)
from tests.test_documents import ask as ask_documents


async def say(client, text, conversation_id=None):
    r = await client.post(
        "/api/chat", json={"message": text, "conversation_id": conversation_id}
    )
    assert r.status_code == 200, r.text
    return int(r.headers["x-conversation-id"])


async def saved(client) -> list[dict]:
    """The messages of the latest conversation."""
    [first, *_] = (await client.get("/api/conversations")).json()
    return (await client.get(f"/api/conversations/{first['id']}")).json()["messages"]


async def test_follow_up_sends_the_saved_history_to_the_model(client_for, model_server):
    async with client_for("user") as user:
        first = await say(user, "Câu một")
        assert await say(user, "Câu hai", first) == first
        [listed] = (await user.get("/api/conversations")).json()
        assert listed["title"] == "Câu một"
        messages = await saved(user)
    assert [m["content"] for m in messages] == ["Câu một", "Xin chào", "Câu hai", "Xin chào"]
    sent = [m["content"] for m in model_server.calls[-1]["messages"][1:]]
    assert sent == ["Câu một", "Xin chào", "Câu hai"]


async def test_history_sent_to_the_model_is_limited(client_for, model_server):
    async with client_for("user") as user:
        first = await say(user, "a" * 4_000)
        await say(user, "b" * 4_000, first)
        await say(user, "c", first)
    sent = "".join(m["content"] for m in model_server.calls[-1]["messages"][1:])
    assert "a" not in sent.replace("Xin chào", "") and "b" in sent


@pytest.mark.parametrize("other", ["admin", "manager"])
async def test_nobody_else_can_open_a_conversation(client_for, model_server, other):
    async with client_for("user") as user, client_for(other) as stranger:
        path = f"/api/conversations/{await say(user, 'Riêng tư')}"
        assert (await stranger.get("/api/conversations")).json() == []
        assert (await stranger.get(path)).status_code == 404
        assert (await stranger.patch(path, json={"title": "x"})).status_code == 404
        assert (await stranger.delete(path)).status_code == 404
        r = await stranger.post(
            "/api/chat", json={"message": "x", "conversation_id": int(path.split("/")[-1])}
        )
        assert r.status_code == 404
        assert len(await saved(user)) == 2
    assert len(model_server.calls) == 1


async def test_rename_and_delete(client_for, db):
    async with client_for("user") as user:
        path = f"/api/conversations/{await say(user, 'Tên cũ')}"
        assert (await user.patch(path, json={"title": "Tên mới"})).status_code == 204
        assert (await user.get(path)).json()["title"] == "Tên mới"
        assert (await user.delete(path)).status_code == 204
        assert (await user.get("/api/conversations")).json() == []
    assert await db.fetchval("SELECT count(*) FROM messages") == 0


async def test_failed_first_question_leaves_no_empty_conversation(client_for, model_server):
    model_server.fail = True
    async with client_for("user") as user:
        await say(user, "x")
        assert (await user.get("/api/conversations")).json() == []


async def test_stopping_keeps_the_part_already_written(app, client_for, people, model_server):
    from app.routes import chat

    model_server.gate = asyncio.Event()
    db = app.state.db
    async with client_for("user") as user:
        me = (await user.get("/api/me")).json()
        conversation_id = await db.fetchval(
            "INSERT INTO conversations (user_id, title) VALUES ($1, 'x') RETURNING id", me["id"]
        )
        request_id = await db.fetchval(
            "INSERT INTO llm_requests (user_id, department_id, purpose, model)"
            " VALUES ($1, $2, 'chat', 'm') RETURNING id", me["id"], me["department_id"],
        )
        first_token = asyncio.Event()
        source = app.state.gateway.stream(request_id, "m", [{"role": "user", "content": "x"}])

        async def read():
            async for _ in chat._events(db, conversation_id, request_id, "Hỏi", "m", source):
                first_token.set()

        task = asyncio.create_task(read())
        await first_token.wait()
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)
        assert [m["content"] for m in await saved(user)] == ["Hỏi", "Xin "]


async def test_deleting_while_the_answer_is_written(client_for, model_server, db):
    model_server.gate = asyncio.Event()
    async with client_for("user") as user:
        running = asyncio.create_task(user.post("/api/chat", json={"message": "x"}))
        await model_server.called.wait()
        [conversation] = (await user.get("/api/conversations")).json()
        await user.delete(f"/api/conversations/{conversation['id']}")
        model_server.gate.set()
        assert events(await running)[-1]["done"] is True
    assert await db.fetchval("SELECT count(*) FROM messages") == 0


async def test_old_conversations_are_deleted(client_for, db):
    async with client_for("user") as user:
        old = await say(user, "Cũ")
        await say(user, "Mới")
        await db.execute(
            "UPDATE conversations SET updated_at = now() - interval '91 days' WHERE id = $1", old
        )
        await worker.delete_old_conversations(db)
        assert [c["title"] for c in (await user.get("/api/conversations")).json()] == ["Mới"]


# Saved sources follow the reader's current rights

async def test_saved_source_text_is_hidden_once_access_is_lost(
    client_for, document, db, model_server, departments  # noqa: F811
):
    model_server.tokens = ["Lương là 18 triệu đồng"]
    async with client_for("user") as user:
        assert used_sources(await ask_documents(user, QUESTION))
        [source] = (await saved(user))[1]["sources"]
        assert source["excerpt"] == TEXT
        await db.execute(
            "UPDATE users SET department_id = $1 WHERE full_name = 'user'", departments["Sales"]
        )
        [source] = (await saved(user))[1]["sources"]
        assert source["excerpt"] is None
    assert TEXT not in str(await db.fetch("SELECT detail FROM messages"))


async def test_document_text_needs_read_access(client_for, document, db):  # noqa: F811
    path = f"/api/documents/{document['id']}/text"
    async with client_for("user") as user, client_for("seller") as seller, \
            client_for("admin") as admin:
        [part] = (await user.get(path)).json()
        assert part["content"] == TEXT
        assert (await seller.get(path)).status_code == 404
        assert (await admin.get(path)).status_code == 403
    outcomes = await db.fetch(
        "SELECT outcome FROM audit_log WHERE action = 'document.read' ORDER BY id"
    )
    assert [r["outcome"] for r in outcomes] == ["ok", "denied"]


async def test_overview_counts_questions(client_for, document, db):  # noqa: F811
    async with client_for("user") as user, client_for("admin") as admin:
        await say(user, "x")
        await ask_documents(user, QUESTION)
        await ask_documents(user, "Thời tiết hôm nay")
        await db.execute(
            "INSERT INTO llm_requests (at, user_id, department_id, purpose, model, status)"
            " SELECT now() - interval '8 days', id, department_id, 'chat', 'm', 'ok'"
            " FROM users WHERE full_name = 'user'"
        )
        days = (await admin.get("/api/admin/overview")).json()
    assert len(days) == 7
    assert sum(d["questions"] for d in days) == 3
    today = days[-1]
    assert (today["active_users"], today["about_documents"], today["not_found"]) == (1, 2, 1)
