import asyncio
import json
import re
import zlib
from contextlib import asynccontextmanager

import asyncpg
import httpx
import pytest

from app import automation, jobs, worker
from app.config import settings
from app.main import create_app
from app.security import hash_password

PASSWORD = "correct-horse-battery"


def _embedding(text: str) -> list[float]:
    """Texts that share words get similar vectors."""
    vector = [0.0] * 1024
    for word in set(re.findall(r"\w+", text.lower())):
        vector[zlib.crc32(word.encode()) % 1024] = 1.0
    return vector


class FakeModelServer:
    """Answers like Ollama, without a model."""

    def __init__(self) -> None:
        self.calls: list[dict] = []
        self.embedded: list[str] = []
        self.called = asyncio.Event()
        self.models = [{"name": "qwen2.5:3b", "size": 1_900_000_000}]
        self.fail = False
        self.gate: asyncio.Event | None = None
        self.tokens = ["Xin ", "chào"]
        # Answers to the next calls, in order; after that "tokens" again.
        # A list is a list of tool calls: (name, arguments).
        self.replies: list[str | dict | list] = []

    async def __call__(self, request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path == "/api/tags":
            return httpx.Response(200, json={"models": self.models})
        if path == "/api/version":
            return httpx.Response(200, json={"version": "0.5.4"})
        if path == "/api/ps":
            return httpx.Response(200, json={"models": []})
        if path == "/api/show":
            return httpx.Response(200, json={"model_info": {
                "general.architecture": "qwen2", "qwen2.block_count": 36,
                "qwen2.attention.head_count": 16, "qwen2.attention.head_count_kv": 2,
                "qwen2.embedding_length": 2048,
            }})
        if path == "/api/embed":
            if self.fail:
                return httpx.Response(500)
            texts = json.loads(request.content)["input"]
            self.embedded += texts
            return httpx.Response(200, json={
                "embeddings": [_embedding(t) for t in texts], "prompt_eval_count": 5 * len(texts),
            })
        self.calls.append(json.loads(request.content))
        self.called.set()
        if self.fail:
            return httpx.Response(500, text="secret internal path /root/.ollama")
        return httpx.Response(200, content=self._answer())

    async def _answer(self):
        tokens = self.tokens
        if self.replies:
            reply = self.replies.pop(0)
            if isinstance(reply, list):
                yield self._line({"message": {"content": "", "tool_calls": [
                    {"function": {"name": name, "arguments": args}} for name, args in reply
                ]}})
            tokens = ["" if isinstance(reply, list) else
                      reply if isinstance(reply, str) else json.dumps(reply)]
        first, *rest = tokens
        yield self._line({"message": {"content": first}})
        if self.gate:
            await self.gate.wait()
        for token in rest:
            yield self._line({"message": {"content": token}})
        yield self._line({
            "message": {"content": ""}, "done": True, "done_reason": "stop",
            "prompt_eval_count": 30, "eval_count": 20, "eval_duration": 2_000_000_000,
        })

    @staticmethod
    def _line(data: dict) -> bytes:
        return (json.dumps(data) + "\n").encode()


@pytest.fixture
def model_server() -> FakeModelServer:
    return FakeModelServer()


@pytest.fixture
async def app(model_server, tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "documents_dir", str(tmp_path / "documents"))
    monkeypatch.setattr(settings, "sources_dir", str(tmp_path / "share"))
    assert settings.database_url.endswith("_test"), "refusing to wipe a non-test database"
    conn = await asyncpg.connect(settings.database_url)
    await conn.execute("DROP SCHEMA public CASCADE; CREATE SCHEMA public")
    await conn.close()
    app = create_app(httpx.MockTransport(model_server))
    async with app.router.lifespan_context(app):
        yield app


@pytest.fixture
def db(app):
    return app.state.db


@pytest.fixture(scope="session")
def password_hash() -> str:
    return asyncio.run(hash_password(PASSWORD))


@pytest.fixture
async def people(db, password_hash) -> dict[str, int]:
    """Two departments; returns user ids by short name."""
    await db.execute("INSERT INTO departments (name) VALUES ('IT'), ('HR'), ('Sales')")
    rows = await db.fetch(
        """
        INSERT INTO users (email, full_name, password_hash, role, department_id,
                           must_change_password)
        SELECT v.name || '@test.vn', v.name, $1, v.role, d.id, false
        FROM (VALUES ('admin', 'admin', 'IT'), ('manager', 'dept_manager', 'HR'),
                     ('user', 'user', 'HR'), ('seller', 'user', 'Sales')) v(name, role, dept)
        JOIN departments d ON d.name = v.dept
        RETURNING full_name, id
        """,
        password_hash,
    )
    return {r["full_name"]: r["id"] for r in rows}


@pytest.fixture
def client_for(app, people):
    """Usage: async with client_for("admin") as client. Pass None to stay signed out."""

    @asynccontextmanager
    async def make(name: str | None, ip: str = "10.0.0.1"):
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app), base_url="http://test",
            headers={"x-real-ip": ip},
        ) as client:
            if name:
                r = await login(client, name)
                assert r.status_code == 204, r.text
            yield client

    return make


@pytest.fixture
async def apps(db, people):
    """IT is the helpdesk, HR answers HR questions and Sales does the invoices."""
    await db.execute(
        "INSERT INTO department_apps SELECT d.id, v.app FROM (VALUES ('IT', 'helpdesk'),"
        " ('HR', 'hr'), ('Sales', 'invoices'), ('Sales', 'sheets')) v(name, app)"
        " JOIN departments d USING (name)"
    )


@pytest.fixture
async def departments(db, people) -> dict[str, int]:
    return {r["name"]: r["id"] for r in await db.fetch("SELECT id, name FROM departments")}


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


@pytest.fixture
def index_all(app):
    async def run() -> None:
        while await worker.index_next(app.state.db, app.state.gateway):
            pass

    return run


@pytest.fixture
def run_jobs(app):
    async def run() -> None:
        for table, handler in worker.JOBS.items():
            while await jobs.run_next(app.state.db, app.state.gateway, table, handler):
                pass

    return run


async def login(client: httpx.AsyncClient, name: str, password: str = PASSWORD) -> httpx.Response:
    return await client.post(
        "/api/auth/login", json={"email": f"{name}@test.vn", "password": password}
    )


async def ask(client: httpx.AsyncClient, text: str = "Chào") -> httpx.Response:
    return await client.post("/api/chat", json={"message": text})


def events(response: httpx.Response) -> list[dict]:
    return [json.loads(x[6:]) for x in response.text.split("\n\n") if x]
