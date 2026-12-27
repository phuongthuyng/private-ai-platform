from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

import httpx
from fastapi import FastAPI, Request, Response
from prometheus_client import CONTENT_TYPE_LATEST, generate_latest

from . import db, metrics
from .config import settings
from .gateway import Gateway
from .routes import (
    auth,
    automation,
    chat,
    conversations,
    documents,
    invoices,
    monitoring,
    operations,
    people,
    sheets,
    tickets,
    workflows,
)

VERSION = "0.7.0"


def create_app(model_transport: httpx.AsyncBaseTransport | None = None) -> FastAPI:
    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        app.state.db = await db.connect(settings.database_url)
        # Loading a model and reading a long prompt on CPU can take minutes.
        client = httpx.AsyncClient(
            base_url=settings.ollama_url,
            timeout=httpx.Timeout(10, read=280),
            transport=model_transport,
        )
        app.state.gateway = Gateway(app.state.db, client, settings)
        await app.state.gateway.close_interrupted()
        yield
        await client.aclose()
        await app.state.db.close()

    metrics.setup_logging()
    metrics.APP_INFO.labels(VERSION).set(1)
    app = FastAPI(title="Private AI Platform API", version=VERSION, lifespan=lifespan)
    app.add_middleware(metrics.RequestMetrics)
    for module in (
        auth, chat, conversations, documents, people, operations, tickets, invoices, sheets,
        workflows, monitoring, automation,
    ):
        app.include_router(module.router)

    @app.get("/health/live")
    async def live() -> dict:
        return {"status": "ok"}

    @app.get("/metrics")
    async def prometheus(request: Request) -> Response:
        """Not forwarded by nginx."""
        checks, versions = (await health(request))["checks"], {}
        if checks["postgres"] == "ok":
            versions["postgres"] = (await request.app.state.db.fetchval(
                "SHOW server_version"
            )).split()[0]
        if checks["ollama"] == "ok":
            versions["ollama"] = await request.app.state.gateway.version()
        await metrics.refresh(request.app.state.db, checks, versions)
        return Response(generate_latest(), media_type=CONTENT_TYPE_LATEST)

    @app.get("/health")
    async def health(request: Request) -> dict:
        """Readiness: reports each dependency so IT can see what is down."""
        checks: dict[str, str] = {}
        gateway: Gateway = request.app.state.gateway
        try:
            await request.app.state.db.fetchval("SELECT 1", timeout=5)
            checks["postgres"] = "ok"
        except Exception as e:  # noqa: BLE001 - surface any failure in the report
            checks["postgres"] = f"error: {e.__class__.__name__}"
        try:
            names = [m["name"] for m in await gateway.installed_models()]
            checks["ollama"] = "ok"
            chat_model = await gateway.model_for("chat")
            checks["chat_model"] = "ok" if chat_model in names else "not pulled"
            embed_model = settings.embed_model
            pulled = embed_model in names or f"{embed_model}:latest" in names
            checks["embed_model"] = "ok" if pulled else "not pulled"
        except Exception as e:  # noqa: BLE001
            checks["ollama"] = f"error: {e.__class__.__name__}"
        ok = all(v == "ok" for v in checks.values())
        return {"status": "ok" if ok else "degraded", "checks": checks}

    return app


app = create_app()
