from typing import Any, Literal


async def record(
    db: Any,
    action: str,
    *,
    actor: Any = None,
    target: str | None = None,
    outcome: Literal["ok", "denied"] = "ok",
    ip: str | None = None,
    **detail: Any,
) -> None:
    await db.execute(
        "INSERT INTO audit_log (actor_id, actor_email, action, target, outcome, ip, detail)"
        " VALUES ($1, $2, $3, $4, $5, $6, $7)",
        actor.id if actor else None,
        actor.email if actor else None,
        action,
        target,
        outcome,
        ip,
        detail,
    )
