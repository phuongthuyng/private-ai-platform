import asyncio

import pytest

from app import memory
from app.config import settings
from app.memory import CATALOG, GB, required_bytes, verdict
from app.routes import operations
from tests.conftest import ask, events


async def last_request(db):
    return await db.fetchrow("SELECT * FROM llm_requests ORDER BY id DESC LIMIT 1")


async def set_limits(db, **limits):
    for column, value in limits.items():
        await db.execute(f"UPDATE departments SET {column} = $1 WHERE name = 'HR'", value)


async def test_chat_streams_and_records_the_request(client_for, db, model_server, people):
    async with client_for("user") as client:
        out = events(await ask(client))
    assert "".join(e.get("token", "") for e in out) == "Xin chào"
    assert out[-1]["done"] is True
    row = await last_request(db)
    assert (row["user_id"], row["status"]) == (people["user"], "ok")
    assert (row["prompt_tokens"], row["completion_tokens"]) == (30, 20)
    assert model_server.calls[0]["messages"][0]["role"] == "system"


async def test_client_cannot_choose_the_model_or_inject_a_system_message(client_for, model_server):
    async with client_for("user") as client:
        message = {"role": "user", "content": "x"}
        await client.post("/api/chat", json={"messages": [message], "model": "other"})
        assert model_server.calls[0]["model"] == settings.chat_model
        r = await client.post(
            "/api/chat", json={"messages": [{"role": "system", "content": "x"}, message]}
        )
        assert r.status_code == 422


async def test_daily_limit_counts_parallel_requests(client_for, db, model_server):
    await set_limits(db, daily_requests_per_user=2)
    async with client_for("user") as client, client_for("manager") as colleague:
        codes = [r.status_code for r in await asyncio.gather(*(ask(client) for _ in range(5)))]
        assert sorted(codes) == [200, 200, 429, 429, 429]
        assert (await ask(colleague)).status_code == 200
    assert len(model_server.calls) == 3


async def test_department_quota_blocks_the_whole_department_only(client_for, db):
    await set_limits(db, monthly_token_quota=50)
    async with client_for("user") as user, client_for("manager") as colleague:
        assert (await ask(user)).status_code == 200  # uses exactly 50 tokens
        blocked = await ask(colleague)
        assert blocked.status_code == 429
        assert blocked.json()["detail"]["code"] == "department_quota_reached"
    async with client_for("seller") as other:
        assert (await ask(other)).status_code == 200


async def test_usage_of_earlier_periods_does_not_count(client_for, db):
    await set_limits(db, monthly_token_quota=50, daily_requests_per_user=1)
    async with client_for("user") as client:
        assert (await ask(client)).status_code == 200
        await db.execute("UPDATE llm_requests SET at = at - interval '32 days'")
        assert (await ask(client)).status_code == 200


async def test_model_failure_is_recorded_without_leaking_details(client_for, db, model_server):
    model_server.fail = True
    async with client_for("user") as client:
        r = await ask(client)
    assert events(r) == [{"error": "model_unavailable"}]
    row = await last_request(db)
    assert (row["status"], row["prompt_tokens"]) == ("error", 0)


async def test_stopping_early_still_counts_and_frees_the_slot(app, client_for, db, model_server):
    model_server.gate = asyncio.Event()
    gateway = app.state.gateway
    async with client_for("user") as client:
        user_id = await db.fetchval("SELECT id FROM users WHERE full_name = 'user'")
        dept = await db.fetchval("SELECT department_id FROM users WHERE id = $1", user_id)
        request_id = await db.fetchval(
            "INSERT INTO llm_requests (user_id, department_id, purpose, model)"
            " VALUES ($1, $2, 'chat', 'm') RETURNING id", user_id, dept,
        )
        first_token = asyncio.Event()

        async def read():
            async for _ in gateway.stream(request_id, "m", [{"role": "user", "content": "x" * 40}]):
                first_token.set()

        task = asyncio.create_task(read())
        await first_token.wait()
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)
        row = await last_request(db)
        assert (row["status"], row["prompt_tokens"], row["completion_tokens"]) == (
            "cancelled", 10, 1
        )
        model_server.gate = None
        assert events(await ask(client))[-1]["done"] is True


async def test_waiting_too_long_for_the_model_is_rejected(app, client_for, db, model_server,
                                                          monkeypatch):
    monkeypatch.setattr(settings, "gateway_queue_timeout", 0.1)
    model_server.gate = asyncio.Event()
    async with client_for("user") as first, client_for("seller") as second:
        running = asyncio.create_task(ask(first))
        await model_server.called.wait()
        assert events(await ask(second)) == [{"status": "queued"}, {"error": "model_busy"}]
        assert (await last_request(db))["status"] == "rejected"
        model_server.gate.set()
        assert events(await running)[-1]["done"] is True


async def test_route_change_applies_to_the_next_question(client_for, db, model_server, monkeypatch):
    monkeypatch.setattr(operations, "available_ram", lambda: 6 * GB)
    model_server.models += [
        {"name": "small", "size": 1 * GB}, {"name": "huge", "size": 40 * GB}
    ]
    async with client_for("admin") as client:
        async def route(model):
            r = await client.put("/api/admin/routes/chat", json={"model": model})
            return r.status_code, r.json().get("detail", {}).get("code")

        assert await route("missing") == (409, "model_not_installed")
        assert await route("huge") == (409, "insufficient_memory")
        assert await route("small") == (200, None)
        await ask(client)
        assert model_server.calls[-1]["model"] == "small"
        listing = (await client.get("/api/admin/models")).json()
        assert listing["routes"] == {"chat": "small", "documents": settings.chat_model}
    assert await db.fetchval("SELECT count(*) FROM audit_log WHERE action = 'model.route'") == 1


@pytest.mark.parametrize(
    ("vram", "ram", "expected"),
    [(10, 0, "fast"), (4, 10, "slow"), (0, 10, "slow"), (2, 2, "insufficient")],
)
def test_memory_verdict(vram, ram, expected):
    assert verdict(6 * GB, vram * GB, ram * GB) == expected


def test_context_and_parallel_requests_need_more_memory():
    spec = CATALOG["qwen3:8b"]
    base = required_bytes(spec, 4096, 1)
    # 36 layers x 8 heads x 128 x 2 (key, value) x 2 bytes = 147,456 bytes per token.
    assert base == spec.size + 147_456 * 4096 + memory.OVERHEAD
    assert required_bytes(spec, 8192, 1) == required_bytes(spec, 4096, 2) > base
