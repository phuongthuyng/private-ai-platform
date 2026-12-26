"""Usage, audit log and models."""
from typing import Literal, get_args

import httpx
from fastapi import APIRouter, Query, Request
from pydantic import BaseModel, Field

from .. import audit
from ..config import settings
from ..deps import Admin, ClientIp, Db, Manager, api_error
from ..gateway import Purpose
from ..memory import CATALOG, GB, ModelSpec, available_ram, required_bytes, spec_from_info, verdict

router = APIRouter(prefix="/api/admin")


class RouteUpdate(BaseModel):
    model: str = Field(min_length=1, max_length=200)


@router.get("/usage")
async def usage(user: Manager, db: Db) -> dict:
    """Current month by department. Managers only see their own."""
    scope = None if user.role == "admin" else user.department_id
    month = "(date_trunc('month', now() AT TIME ZONE $2) AT TIME ZONE $2)"
    departments = await db.fetch(
        f"""
        SELECT d.id, d.name, d.monthly_token_quota, d.daily_requests_per_user,
               count(r.id) AS requests,
               coalesce(sum(r.prompt_tokens + r.completion_tokens), 0)::bigint AS tokens
        FROM departments d
        LEFT JOIN llm_requests r ON r.department_id = d.id AND r.at >= {month}
            AND r.purpose <> 'indexing'
        WHERE $1::int IS NULL OR d.id = $1
        GROUP BY d.id ORDER BY tokens DESC, d.name
        """,
        scope, settings.timezone,
    )
    purposes = await db.fetch(
        f"""
        SELECT purpose, count(*) AS requests,
               sum(prompt_tokens + completion_tokens)::bigint AS tokens
        FROM llm_requests
        WHERE ($1::int IS NULL OR department_id = $1) AND at >= {month}
        GROUP BY purpose ORDER BY tokens DESC
        """,
        scope, settings.timezone,
    )
    return {"departments": [dict(r) for r in departments], "purposes": [dict(r) for r in purposes]}


@router.get("/audit")
async def audit_log(
    _: Admin,
    db: Db,
    action: str | None = None,
    outcome: Literal["ok", "denied"] | None = None,
    before: int | None = None,
    limit: int = Query(50, ge=1, le=200),
) -> list[dict]:
    """Newest first. Pass the last id as `before` to read the next page."""
    rows = await db.fetch(
        "SELECT * FROM audit_log WHERE ($1::text IS NULL OR action = $1)"
        " AND ($2::text IS NULL OR outcome = $2) AND ($3::bigint IS NULL OR id < $3)"
        " ORDER BY id DESC LIMIT $4",
        action, outcome, before, limit,
    )
    return [dict(r) for r in rows]


async def _assess(request: Request) -> dict:
    gateway = request.app.state.gateway
    try:
        installed = await gateway.installed_models()
        loaded = {m["name"]: m for m in await gateway.loaded_models()}
        specs: dict[str, ModelSpec] = dict(CATALOG)
        for m in installed:
            specs[m["name"]] = spec_from_info(m["size"], await gateway.model_info(m["name"]))
    except httpx.HTTPError:
        raise api_error(503, "model_unavailable") from None

    used_vram = sum(m.get("size_vram", 0) for m in loaded.values())
    free_vram = max(0, int(settings.gpu_vram_gb * GB) - used_vram)
    free_ram = available_ram()
    names = {m["name"] for m in installed}
    models = []
    for name, spec in sorted(specs.items(), key=lambda item: item[1].size):
        required = required_bytes(spec, settings.model_context, settings.ollama_num_parallel)
        models.append({
            "name": name,
            "installed": name in names,
            "loaded": name in loaded,
            "size": spec.size,
            "required": required,
            "verdict": verdict(required, free_vram, free_ram),
        })
    return {"free_vram": free_vram, "free_ram": free_ram, "models": models}


@router.get("/models")
async def list_models(_: Admin, request: Request) -> dict:
    gateway = request.app.state.gateway
    routes = {purpose: await gateway.model_for(purpose) for purpose in get_args(Purpose)}
    return {"routes": routes, **await _assess(request)}


@router.put("/routes/{purpose}")
async def set_route(
    purpose: Purpose, body: RouteUpdate, admin: Admin, request: Request, db: Db, ip: ClientIp
) -> dict:
    assessment = await _assess(request)
    model = next((m for m in assessment["models"] if m["name"] == body.model), None)
    if not model or not model["installed"]:
        raise api_error(409, "model_not_installed")
    if model["verdict"] == "insufficient" and not model["loaded"]:
        raise api_error(409, "insufficient_memory", required=model["required"])
    before = await request.app.state.gateway.model_for(purpose)
    async with db.acquire() as conn, conn.transaction():
        await conn.execute(
            "INSERT INTO model_routes (purpose, model) VALUES ($1, $2)"
            " ON CONFLICT (purpose) DO UPDATE SET model = $2, updated_at = now()",
            purpose, body.model,
        )
        await audit.record(
            conn, "model.route", actor=admin, target=purpose, ip=ip,
            before=before, after=body.model,
        )
    return {"purpose": purpose, "model": body.model}
