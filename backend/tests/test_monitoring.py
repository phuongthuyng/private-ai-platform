from datetime import UTC, datetime, timedelta

import httpx
import pytest

from app import monitoring
from app.config import settings

TOKEN = {"Authorization": "Bearer alert-secret"}
START = datetime(2026, 12, 20, 3, 42, tzinfo=UTC)


@pytest.fixture(autouse=True)
def connected(monkeypatch):
    for name, value in {
        "alert_token": "alert-secret", "prometheus_url": "http://prometheus",
        "loki_url": "http://loki", "n8n_url": "http://n8n",
    }.items():
        monkeypatch.setattr(settings, name, value)


@pytest.fixture
def servers(monkeypatch):
    """Prometheus and Loki. Values by part of the query; log lines as (service, level, line)."""
    state = {"values": {}, "lines": [], "down": False, "queries": []}

    def answer(request: httpx.Request) -> httpx.Response:
        if state["down"]:
            raise httpx.ConnectError("no route")
        expression = request.url.params["query"]
        state["queries"].append(expression)
        if request.url.host == "loki":
            return httpx.Response(200, json={"data": {"result": [
                {"stream": {"service": s, "level": level},
                 "values": [[str(int((START + timedelta(seconds=i)).timestamp() * 1e9)), line]]}
                for i, (s, level, line) in enumerate(state["lines"])
            ]}})
        result = next((v for k, v in state["values"].items() if k in expression), [])
        return httpx.Response(200, json={"data": {"result": [
            {"metric": labels, "value": [0, str(value)]} for labels, value in result
        ]}})

    monkeypatch.setattr(monitoring, "transport", httpx.MockTransport(answer))
    return state


def alert(status: str = "firing", name: str = "HostMemoryHigh", fingerprint: str = "f1") -> dict:
    return {"alerts": [{
        "status": status, "fingerprint": fingerprint,
        "labels": {"alertname": name, "severity": "critical", "target": "host"},
        "annotations": {"summary": "RAM máy chủ gần đầy"},
        "startsAt": START.isoformat(),
        "endsAt": (START + timedelta(minutes=9)).isoformat() if status == "resolved"
        else "0001-01-01T00:00:00Z",
    }]}


async def send(client, **kwargs) -> int:
    return (await client.post("/internal/alerts", json=alert(**kwargs), headers=TOKEN)).status_code


async def test_only_alertmanager_can_report_alerts(client_for, db, monkeypatch):
    async with client_for("admin") as client:
        assert (await client.post("/internal/alerts", json=alert())).status_code == 401
        wrong = {"Authorization": "Bearer nope"}
        r = await client.post("/internal/alerts", json=alert(), headers=wrong)
        assert r.status_code == 401
        monkeypatch.setattr(settings, "alert_token", "")
        empty = {"Authorization": "Bearer "}
        r = await client.post("/internal/alerts", json=alert(), headers=empty)
        assert r.status_code == 404
    assert await db.fetchval("SELECT count(*) FROM incidents") == 0


async def test_an_alert_is_one_incident_until_it_ends(client_for, db):
    async with client_for("admin") as client:
        for _ in range(3):
            assert await send(client) == 204
        assert (await client.get("/api/admin/incidents/summary")).json() == {"open": 1}
        assert await send(client, status="resolved") == 204
        assert await send(client, status="resolved") == 204
        assert (await client.get("/api/admin/incidents/summary")).json() == {"open": 0}
        # Firing again later is something new.
        assert await send(client) == 204
        assert len((await client.get("/api/admin/incidents")).json()) == 2
    keys = [r["key"] for r in await db.fetch("SELECT key FROM events ORDER BY id")]
    assert [k.split(":")[2] for k in keys] == ["opened", "resolved", "opened"]


async def test_the_summary_keeps_only_what_the_logs_show(
    client_for, db, servers, model_server, run_jobs
):
    servers["values"] = {"MemAvailable": [({}, 94.2)], "cpu_seconds": [({}, 58)]}
    servers["lines"] = [
        ("worker", "ERROR", "2026-12-20 03:42:00,123 ERROR document 7\nTraceback\nKeyError"),
        ("worker", "ERROR", "2026-12-20 03:42:01,123 ERROR document 8\nTraceback\nKeyError"),
    ]
    model_server.replies = [
        "Worker báo lỗi KeyError khi đọc tài liệu 7. RAM lên 94%."
        " Có 250 người bị ảnh hưởng. Dịch vụ postgres cũng ngừng."
    ]
    async with client_for("admin") as client:
        await send(client)
        await run_jobs()
        incident = (await client.get("/api/admin/incidents/1")).json()
    assert incident["summary"] == "Worker báo lỗi KeyError khi đọc tài liệu 7. RAM lên 94%."
    # Two lines that differ only in a number are shown once.
    assert [x["text"] for x in incident["evidence"]["logs"]] == ["document 7 … KeyError"]
    assert incident["evidence"]["lines_read"] == 2
    assert incident["steps"]
    event = await db.fetchrow("SELECT * FROM events WHERE key = 'incident:1:analysed'")
    assert event["data"]["summary"] == incident["summary"]
    assert event["data"]["to"] == ["admin@test.vn"]
    usage = await db.fetchrow("SELECT * FROM llm_requests WHERE purpose = 'incidents'")
    assert usage["user_id"] is None and usage["status"] == "ok"


async def test_the_evidence_is_kept_and_summarised_once_the_model_is_back(
    client_for, db, servers, model_server, run_jobs
):
    servers["lines"] = [("ollama", "ERROR", "2026-12-20 03:42:00,1 ERROR out of memory")]
    model_server.fail = True
    async with client_for("admin") as client:
        await send(client)
        await run_jobs()
        incident = (await client.get("/api/admin/incidents/1")).json()
        assert incident["job_status"] == "failed" and incident["summary"] is None
        assert incident["evidence"]["logs"][0]["text"] == "out of memory"
        model_server.fail = False
        model_server.replies = ["Ollama hết bộ nhớ."]
        await send(client, status="resolved")
        await run_jobs()
        incident = (await client.get("/api/admin/incidents/1")).json()
    assert (incident["status"], incident["summary"]) == ("resolved", "Ollama hết bộ nhớ.")
    # It has ended, so nobody needs another message about it.
    assert not await db.fetchval("SELECT count(*) FROM events WHERE key LIKE '%:analysed'")


async def test_without_log_lines_the_model_is_not_asked(
    client_for, servers, model_server, run_jobs
):
    async with client_for("admin") as client:
        await send(client)
        await run_jobs()
        assert (await client.get("/api/admin/incidents/1")).json()["summary"] is None
    assert model_server.calls == []


async def test_an_end_that_alertmanager_never_reported_is_noticed(client_for, db, servers):
    async with client_for("admin") as client:
        await send(client)
        servers["values"] = {"ALERTS": [({"alertname": "HostMemoryHigh", "target": "host"}, 1)]}
        await monitoring.resolve_missed(db)
        assert (await client.get("/api/admin/incidents/summary")).json() == {"open": 1}
        servers["values"] = {}
        await monitoring.resolve_missed(db)
        assert (await client.get("/api/admin/incidents/1")).json()["status"] == "resolved"
    assert await db.fetchval("SELECT count(*) FROM events WHERE key = 'incident:1:resolved'") == 1


async def test_an_incident_is_closed_with_a_cause_after_it_ends(client_for, db):
    url, body = "/api/admin/incidents/1/close", {"text": "Tệp quá lớn"}
    async with client_for("admin") as client:
        await send(client)
        r = await client.post(url, json=body)
        assert (r.status_code, r.json()["detail"]["code"]) == (409, "incident_open")
        await send(client, status="resolved")
        assert (await client.post(url, json={"text": " "})).status_code == 422
        assert (await client.post(url, json=body)).status_code == 204
        incident = (await client.get("/api/admin/incidents/1")).json()
    assert (incident["status"], incident["closed_by_name"]) == ("closed", "admin")
    assert await db.fetchval("SELECT target FROM audit_log WHERE action = 'incident.close'") == (
        "INC-0001"
    )


@pytest.mark.parametrize("path", [
    "/api/admin/monitoring", "/api/admin/logs", "/api/admin/incidents", "/api/admin/session",
    "/api/admin/incidents/summary", "/api/admin/incidents/1",
])
async def test_only_admins_see_the_servers(client_for, path):
    async with client_for("manager") as client:
        assert (await client.get(path)).status_code == 403
    async with client_for(None) as client:
        assert (await client.get(path)).status_code == 401


async def test_grafana_gets_the_name_of_the_admin(client_for):
    async with client_for("admin") as client:
        r = await client.get("/api/admin/session")
    assert (r.status_code, r.headers["x-user"]) == (204, "admin@test.vn")


async def test_the_overview(client_for, servers, monkeypatch):
    servers["values"] = {
        "dependency_up": [({"name": "ollama"}, 1)],
        "up": [({"job": "worker"}, 1), ({"job": "n8n"}, 0)],
        "process_start": [({"job": "worker"}, 1_766_000_000)],
        "MemTotal_bytes": [({}, 16e9)],
    }
    async with client_for("admin") as client:
        data = (await client.get("/api/admin/monitoring")).json()
        assert [(s["name"], s["up"]) for s in data["services"]] == [
            ("worker", True), ("ollama", True), ("n8n", False),
        ]
        servers["down"] = True
        assert (await client.get("/api/admin/monitoring")).status_code == 503
        monkeypatch.setattr(settings, "prometheus_url", "")
        assert (await client.get("/api/admin/monitoring")).json() == {"enabled": False}


async def test_logs_are_filtered_by_service(client_for, servers):
    servers["lines"] = [("backend", "INFO", "2026-12-20 03:42:00,1 INFO GET /api/me 200 0.01s")]
    async with client_for("admin") as client:
        lines = (await client.get("/api/admin/logs?service=backend&problems=true")).json()
        assert lines[0]["text"] == "GET /api/me 200 0.01s"
        assert 'service="backend"' in servers["queries"][-1]
        # Not a way to write a query of one's own.
        r = await client.get("/api/admin/logs", params={"service": '"} |= "x'})
        assert r.status_code == 422


async def test_metrics_name_endpoints_not_addresses(client_for, caplog):
    async with client_for("user") as client:
        await client.get("/api/tickets/12345?text=secret")
        with caplog.at_level("INFO"):
            await client.get("/api/tickets/12345?text=secret")
        body = (await client.get("/metrics")).text
    assert 'route="/api/tickets/{ticket_id}",status="404"' in body
    assert "12345" not in body and "secret" not in body
    assert "GET /api/tickets/12345 404" in caplog.text and "secret" not in caplog.text
    assert 'dependency_up{name="postgres"} 1.0' in body
    assert 'dependency_info{name="ollama",version="0.5.4"} 1.0' in body
    assert 'jobs_queued{queue="incidents"} 0.0' in body
