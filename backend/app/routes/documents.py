"""Documents, source folders and who can read them."""
import asyncio
from pathlib import PurePosixPath, PureWindowsPath
from typing import Annotated, Any, Literal

import asyncpg
from fastapi import APIRouter, File, Form, UploadFile
from fastapi.responses import FileResponse
from pydantic import AfterValidator, BaseModel, Field

from .. import audit, storage
from ..config import settings
from ..deps import Admin, ClientIp, CurrentUser, Db, User, api_error
from ..documents import READABLE, store_version

router = APIRouter(prefix="/api")

Confidentiality = Literal["public", "internal", "confidential", "secret"]

# $1: reader's department, $2: whether to list every document (admin, metadata only).
LISTING = f"""
    SELECT d.id, d.name, d.department_id, p.name AS department, d.company_wide,
           d.confidentiality, d.source_id, s.path AS source, d.version, d.size, d.status,
           d.error, d.updated_at, u.full_name AS uploaded_by, {READABLE} AS readable,
           (SELECT count(*) FROM chunks c WHERE c.document_id = d.id) AS chunks
    FROM documents d JOIN departments p ON p.id = d.department_id
    LEFT JOIN document_sources s ON s.id = d.source_id
    LEFT JOIN users u ON u.id = d.uploaded_by
    WHERE ({READABLE} OR $2)
"""


def _relative(path: str) -> str:
    parts = PurePosixPath(path.strip().replace("\\", "/")).parts
    if not parts or parts[0] == "/" or ".." in parts:
        raise ValueError("must be a folder inside the share")
    return "/".join(parts)


class DocumentUpdate(BaseModel):
    company_wide: bool = False
    confidentiality: Confidentiality = "internal"


class SourceCreate(DocumentUpdate):
    path: Annotated[str, Field(min_length=1, max_length=500), AfterValidator(_relative)]
    department_id: int


class ReadableDepartments(BaseModel):
    department_ids: set[int] = Field(max_length=1000)


async def _get(db: Any, user: User, document_id: int, *, write: bool = False) -> asyncpg.Record:
    """404 for documents the user cannot see, so their existence is not revealed."""
    document = await db.fetchrow(
        LISTING + " AND d.id = $3", user.department_id, user.role == "admin", document_id
    )
    if not document:
        raise api_error(404, "not_found")
    if write and not _can_manage(user, document["department_id"]):
        raise api_error(403, "forbidden")
    return document


def _can_manage(user: User, department_id: int) -> bool:
    return user.role == "admin" or (
        user.role == "dept_manager" and user.department_id == department_id
    )


def _check_scope(company_wide: bool, confidentiality: str) -> None:
    if company_wide and confidentiality in ("confidential", "secret"):
        raise api_error(422, "confidential_cannot_be_company_wide")


@router.get("/documents")
async def list_documents(user: CurrentUser, db: Db) -> list[dict]:
    rows = await db.fetch(
        LISTING + " ORDER BY d.updated_at DESC, d.id", user.department_id, user.role == "admin"
    )
    return [dict(r) for r in rows]


@router.post("/documents", status_code=201)
async def upload(
    user: CurrentUser,
    db: Db,
    ip: ClientIp,
    file: Annotated[UploadFile, File()],
    department_id: Annotated[int | None, Form()] = None,
    company_wide: Annotated[bool | None, Form()] = None,
    confidentiality: Annotated[Confidentiality | None, Form()] = None,
) -> dict:
    """A file with the same name in the same department becomes its next version."""
    department_id = department_id or user.department_id
    if not _can_manage(user, department_id):
        await audit.record(db, "document.upload", actor=user, outcome="denied", ip=ip)
        raise api_error(403, "forbidden")
    # Browsers on Windows may send a full path.
    name = PureWindowsPath(file.filename or "").name[:200]
    limit = settings.max_upload_mb * 1024 * 1024
    data = await file.read(limit + 1)
    if len(data) > limit:
        raise api_error(413, "file_too_large", max_mb=settings.max_upload_mb)
    if not data or not storage.is_supported(name, data[:8]):
        raise api_error(415, "unsupported_file", supported=sorted(storage.SIGNATURES))

    changes = {k: v for k, v in (
        ("company_wide", company_wide), ("confidentiality", confidentiality)) if v is not None}
    try:
        async with db.acquire() as conn, conn.transaction():
            existing = await conn.fetchrow(
                "SELECT * FROM documents WHERE department_id = $1 AND name = $2"
                " AND source_id IS NULL FOR UPDATE",
                department_id, name,
            )
            settings_now = {"company_wide": False, "confidentiality": "internal"}
            if existing:
                settings_now = {k: existing[k] for k in settings_now}
            settings_now |= changes
            _check_scope(**settings_now)
            if existing and existing["sha256"] == storage.digest(data):
                raise api_error(409, "file_unchanged")
            document_id = await store_version(conn, existing, data, {
                "name": name, "department_id": department_id, "uploaded_by": user.id,
                **settings_now,
            })
            if existing and changes:
                await _apply(conn, document_id, settings_now)
            await audit.record(
                conn, "document.upload", actor=user, target=name, ip=ip,
                document_id=document_id, department_id=department_id, **settings_now,
            )
    except asyncpg.UniqueViolationError:
        raise api_error(409, "upload_in_progress") from None
    except asyncpg.ForeignKeyViolationError:
        raise api_error(422, "unknown_department") from None
    return dict(await _get(db, user, document_id))


async def _apply(conn: Any, document_id: int, values: dict) -> None:
    await conn.execute(
        "UPDATE documents SET company_wide = $2, confidentiality = $3 WHERE id = $1",
        document_id, values["company_wide"], values["confidentiality"],
    )


@router.get("/documents/{document_id}")
async def get_document(document_id: int, user: CurrentUser, db: Db) -> dict:
    return dict(await _get(db, user, document_id))


@router.get("/documents/{document_id}/text")
async def read_text(document_id: int, user: CurrentUser, db: Db, ip: ClientIp) -> list[dict]:
    """The text as it was indexed, which is what the assistant answers from."""
    document = await _get(db, user, document_id)
    await _check_readable(db, user, document, "document.read", ip)
    rows = await db.fetch(
        "SELECT id, location, content FROM chunks WHERE document_id = $1 ORDER BY ordinal",
        document_id,
    )
    return [dict(r) for r in rows]


async def _check_readable(
    db: Any, user: User, document: asyncpg.Record, action: str, ip: str | None
) -> None:
    """Admins list every document, but only open the ones their department can read."""
    allowed = document["readable"]
    await audit.record(
        db, action, actor=user, target=document["name"], ip=ip,
        outcome="ok" if allowed else "denied", document_id=document["id"],
    )
    if not allowed:
        raise api_error(403, "forbidden")


@router.get("/documents/{document_id}/file")
async def download(document_id: int, user: CurrentUser, db: Db, ip: ClientIp) -> FileResponse:
    document = await _get(db, user, document_id)
    await _check_readable(db, user, document, "document.download", ip)
    sha256 = await db.fetchval("SELECT sha256 FROM documents WHERE id = $1", document_id)
    path = storage.file_path(document_id, sha256, document["name"])
    if not path.is_file():
        raise api_error(404, "not_found")
    # Sent as an attachment, so an uploaded file never runs as a page of this site.
    return FileResponse(
        path, filename=document["name"], media_type="application/octet-stream",
        headers={"X-Content-Type-Options": "nosniff"},
    )


@router.patch("/documents/{document_id}")
async def update_document(
    document_id: int, body: DocumentUpdate, user: CurrentUser, db: Db, ip: ClientIp
) -> dict:
    changes = body.model_dump(exclude_unset=True)
    async with db.acquire() as conn, conn.transaction():
        await conn.execute("SELECT 1 FROM documents WHERE id = $1 FOR UPDATE", document_id)
        document = await _get(conn, user, document_id, write=True)
        new = {k: document[k] for k in ("company_wide", "confidentiality")} | changes
        _check_scope(**new)
        await _apply(conn, document_id, new)
        await audit.record(
            conn, "document.update", actor=user, target=document["name"], ip=ip,
            document_id=document_id, before={k: document[k] for k in changes}, after=changes,
        )
    return dict(await _get(db, user, document_id))


@router.post("/documents/{document_id}/retry", status_code=204)
async def retry(document_id: int, user: CurrentUser, db: Db) -> None:
    await _get(db, user, document_id, write=True)
    queued = await db.fetchval(
        "UPDATE documents SET status = 'queued', attempts = 0, error = NULL"
        " WHERE id = $1 AND status = 'failed' RETURNING id",
        document_id,
    )
    if not queued:
        raise api_error(409, "not_failed")


@router.delete("/documents/{document_id}", status_code=204)
async def delete_document(document_id: int, user: CurrentUser, db: Db, ip: ClientIp) -> None:
    document = await _get(db, user, document_id, write=True)
    if document["source_id"]:
        # The next sync would bring it back; the file has to go first.
        raise api_error(409, "managed_by_source", source=document["source"])
    async with db.acquire() as conn, conn.transaction():
        await conn.execute("DELETE FROM documents WHERE id = $1", document_id)
        await audit.record(
            conn, "document.delete", actor=user, target=document["name"], ip=ip,
            document_id=document_id,
        )
    await asyncio.to_thread(storage.keep_only, document_id)


@router.get("/admin/sources")
async def list_sources(_: Admin, db: Db) -> list[dict]:
    rows = await db.fetch(
        "SELECT s.*, p.name AS department, count(d.id) AS documents,"
        " count(d.id) FILTER (WHERE d.status IN ('queued', 'processing')) AS pending,"
        " count(d.id) FILTER (WHERE d.status = 'failed') AS failed"
        " FROM document_sources s JOIN departments p ON p.id = s.department_id"
        " LEFT JOIN documents d ON d.source_id = s.id GROUP BY s.id, p.name ORDER BY s.path"
    )
    return [dict(r) for r in rows]


@router.post("/admin/sources", status_code=201)
async def create_source(body: SourceCreate, admin: Admin, db: Db, ip: ClientIp) -> dict:
    _check_scope(body.company_wide, body.confidentiality)
    try:
        async with db.acquire() as conn, conn.transaction():
            # One folder inside another would index the same file under two sets of rights.
            overlap = await conn.fetchval(
                "SELECT path FROM document_sources WHERE starts_with($1 || '/', path || '/')"
                " OR starts_with(path || '/', $1 || '/')",
                body.path,
            )
            if overlap:
                raise api_error(409, "folder_overlaps", path=overlap)
            row = await conn.fetchrow(
                "INSERT INTO document_sources (path, department_id, company_wide, confidentiality)"
                " VALUES ($1, $2, $3, $4) RETURNING *",
                body.path, body.department_id, body.company_wide, body.confidentiality,
            )
            await audit.record(
                conn, "source.create", actor=admin, target=body.path, ip=ip,
                **body.model_dump(exclude={"path"}),
            )
    except asyncpg.UniqueViolationError:
        raise api_error(409, "folder_overlaps", path=body.path) from None
    except asyncpg.ForeignKeyViolationError:
        raise api_error(422, "unknown_department") from None
    return dict(row)


@router.post("/admin/sources/{source_id}/sync", status_code=202)
async def sync_source(source_id: int, _: Admin, db: Db) -> None:
    if not await db.fetchval(
        "UPDATE document_sources SET sync_requested = true WHERE id = $1 RETURNING id", source_id
    ):
        raise api_error(404, "not_found")


@router.delete("/admin/sources/{source_id}", status_code=204)
async def delete_source(source_id: int, admin: Admin, db: Db, ip: ClientIp) -> None:
    """Also removes its documents from search. Files on the share are not touched."""
    async with db.acquire() as conn, conn.transaction():
        path = await conn.fetchval(
            "SELECT path FROM document_sources WHERE id = $1 FOR UPDATE", source_id
        )
        if not path:
            raise api_error(404, "not_found")
        removed = await conn.fetch(
            "DELETE FROM documents WHERE source_id = $1 RETURNING id", source_id
        )
        await conn.execute("DELETE FROM document_sources WHERE id = $1", source_id)
        await audit.record(
            conn, "source.delete", actor=admin, target=path, ip=ip, documents=len(removed)
        )
    for row in removed:
        await asyncio.to_thread(storage.keep_only, row["id"])


@router.put("/admin/departments/{department_id}/readable")
async def set_readable(
    department_id: int, body: ReadableDepartments, admin: Admin, db: Db, ip: ClientIp
) -> dict:
    """Replaces the list of other departments whose documents this one can read."""
    owners = sorted(body.department_ids - {department_id})
    try:
        async with db.acquire() as conn, conn.transaction():
            name = await conn.fetchval(
                "SELECT name FROM departments WHERE id = $1 FOR UPDATE", department_id
            )
            if not name:
                raise api_error(404, "not_found")
            before = [r["owner_id"] for r in await conn.fetch(
                "DELETE FROM department_access WHERE reader_id = $1 RETURNING owner_id",
                department_id,
            )]
            await conn.executemany(
                "INSERT INTO department_access (reader_id, owner_id) VALUES ($1, $2)",
                [(department_id, owner) for owner in owners],
            )
            await audit.record(
                conn, "department.readable", actor=admin, target=name, ip=ip,
                before=sorted(before), after=owners,
            )
    except asyncpg.ForeignKeyViolationError:
        raise api_error(422, "unknown_department") from None
    return {"department_ids": owners}
