"""Invoices of a department: read by the model, checked and approved by a person."""
import asyncio
import re
from datetime import date
from decimal import Decimal
from typing import Annotated, Any
from zoneinfo import ZoneInfo

import asyncpg
from fastapi import APIRouter, File, Query, Response, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field, StringConstraints

from .. import audit, export, storage
from ..config import settings
from ..deps import ClientIp, Db, User, api_error, require_app
from ..invoices import AMOUNTS, FIELDS, found, problems
from ..values import plain_number

router = APIRouter(prefix="/api/invoices")
Accountant = Annotated[User, require_app("invoices")]
Month = Annotated[str, Query(pattern=r"^\d{4}-(0[1-9]|1[0-2])$")]
Text = Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)]
Amount = Annotated[Decimal, Field(max_digits=18, decimal_places=2)]

# The same number from the same supplier is the same invoice, whatever file it came in.
SELECT = """
    SELECT i.*, u.full_name AS uploaded_by_name, r.full_name AS reviewed_by_name,
        (SELECT min(o.id) FROM invoices o WHERE o.department_id = i.department_id
            AND o.id <> i.id AND o.tax_code = i.tax_code AND o.number = i.number
            AND o.status <> 'returned') AS duplicate_of
    FROM invoices i JOIN users u ON u.id = i.uploaded_by
    LEFT JOIN users r ON r.id = i.reviewed_by
    WHERE i.department_id = $1
"""
# Invoices without a readable date belong to the month they came in.
IN_MONTH = """ AND to_char(coalesce(i.invoice_date, (i.created_at AT TIME ZONE $3)::date),
    'YYYY-MM') = $2"""
HEAD = ["Ngày", "Số hóa đơn", "Nhà cung cấp", "Mã số thuế", "Tiền hàng", "Thuế GTGT",
        "Tổng tiền", "Mã đơn mua hàng", "Người duyệt", "Ngày duyệt", "File"]


class InvoiceUpdate(BaseModel):
    supplier: Text | None = None
    tax_code: Annotated[
        str, StringConstraints(strip_whitespace=True, pattern=r"^(\d{10}(-?\d{3})?)?$")
    ] | None = None
    number: Annotated[str, StringConstraints(strip_whitespace=True, max_length=30)] | None = None
    invoice_date: date | None = None
    subtotal: Amount | None = None
    vat: Amount | None = None
    total: Amount | None = None
    purchase_order: Text | None = None


class Return(BaseModel):
    reason: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)
    ]


def _shown(row: asyncpg.Record) -> dict:
    invoice = {k: v for k, v in row.items() if k not in ("sha256", "job_attempts", "text")}
    invoice |= {f: plain_number(row[f]) for f in AMOUNTS if row[f] is not None}
    codes = problems(row) if row["job_status"] == "done" else []
    if row["duplicate_of"]:
        codes.append("duplicate_invoice")
    if row["job_status"] in ("queued", "processing"):
        state = "reading"
    elif row["job_status"] == "failed":
        state = "failed"
    elif row["status"] != "review":
        state = row["status"]
    else:
        state = "missing" if any(c.startswith("missing_") for c in codes) else "review"
    return {**invoice, "state": state, "problems": codes}


async def _get(db: Any, user: User, invoice_id: int) -> asyncpg.Record:
    row = await db.fetchrow(SELECT + " AND i.id = $2", user.department_id, invoice_id)
    if not row:
        raise api_error(404, "not_found")
    return row


async def _open(conn: Any, user: User, invoice_id: int) -> asyncpg.Record:
    """Locks an invoice that can still be changed."""
    await conn.execute("SELECT 1 FROM invoices WHERE id = $1 FOR UPDATE", invoice_id)
    row = await _get(conn, user, invoice_id)
    if row["status"] == "approved":
        raise api_error(409, "invoice_approved")
    if row["job_status"] in ("queued", "processing"):
        raise api_error(409, "still_reading")
    return row


@router.get("")
async def list_invoices(user: Accountant, db: Db, month: Month | None = None) -> list[dict]:
    """Of one month, or without a month everything that still waits for a decision."""
    order = " ORDER BY i.invoice_date DESC NULLS FIRST, i.id DESC"
    if month:
        rows = await db.fetch(
            SELECT + IN_MONTH + order, user.department_id, month, settings.timezone
        )
    else:
        rows = await db.fetch(
            SELECT + " AND i.status = 'review'" + order + " LIMIT 200", user.department_id
        )
    return [_shown(r) for r in rows]


@router.post("", status_code=201)
async def upload(
    user: Accountant, db: Db, ip: ClientIp, file: Annotated[UploadFile, File()]
) -> dict:
    name, data = await storage.read_upload(file, storage.INVOICES)
    sha256 = storage.digest(data)
    try:
        async with db.acquire() as conn, conn.transaction():
            invoice_id = await conn.fetchval(
                "INSERT INTO invoices (department_id, uploaded_by, name, sha256, size)"
                " VALUES ($1, $2, $3, $4, $5) RETURNING id",
                user.department_id, user.id, name, sha256, len(data),
            )
            await audit.record(
                conn, "invoice.upload", actor=user, target=name, ip=ip, invoice_id=invoice_id
            )
            # Written before the transaction commits, so the worker never misses the file.
            await asyncio.to_thread(storage.save, f"invoices/{invoice_id}", sha256, name, data)
    except asyncpg.UniqueViolationError:
        raise api_error(409, "invoice_already_uploaded") from None
    return _shown(await _get(db, user, invoice_id))


@router.get("/export")
async def export_month(user: Accountant, db: Db, ip: ClientIp, month: Month) -> Response:
    """Approved invoices of a month as an Excel file, with a total worked out here."""
    rows = await db.fetch(
        SELECT + IN_MONTH + " AND i.status = 'approved' ORDER BY i.invoice_date, i.id",
        user.department_id, month, settings.timezone,
    )
    if not rows:
        raise api_error(409, "nothing_approved")
    zone = ZoneInfo(settings.timezone)
    lines: list[list] = [
        [r["invoice_date"], r["number"], r["supplier"], r["tax_code"],
         *(r[f] for f in AMOUNTS), r["purchase_order"], r["reviewed_by_name"],
         r["reviewed_at"].astimezone(zone).date(), r["name"]]
        for r in rows
    ]
    sums = [sum((r[f] or 0 for r in rows), Decimal()) for f in AMOUNTS]
    lines.append([None, "Tổng cộng", None, None, *sums, None, None, None, None])
    data = await asyncio.to_thread(export.workbook, [(f"Hóa đơn {month}", HEAD, lines)])
    await audit.record(
        db, "invoice.export", actor=user, target=month, ip=ip, invoices=len(rows)
    )
    return Response(data, media_type=export.MEDIA_TYPE, headers={
        "Content-Disposition": f'attachment; filename="hoa-don-{month}.xlsx"',
    })


@router.get("/{invoice_id}")
async def get_invoice(invoice_id: int, user: Accountant, db: Db) -> dict:
    row = await _get(db, user, invoice_id)
    return {**_shown(row), "text": row["text"]}


@router.get("/{invoice_id}/file")
async def download(invoice_id: int, user: Accountant, db: Db, ip: ClientIp) -> FileResponse:
    row = await _get(db, user, invoice_id)
    path = storage.file_path(f"invoices/{invoice_id}", row["sha256"], row["name"])
    if not path.is_file():
        raise api_error(404, "not_found")
    await audit.record(
        db, "invoice.download", actor=user, target=row["name"], ip=ip, invoice_id=invoice_id
    )
    return FileResponse(
        path, filename=row["name"], media_type="application/octet-stream",
        headers={"X-Content-Type-Options": "nosniff"},
    )


@router.get("/{invoice_id}/pages/{number}")
async def page_picture(invoice_id: int, number: int, user: Accountant, db: Db) -> FileResponse:
    row = await _get(db, user, invoice_id)
    path = storage.file_path(f"invoices/{invoice_id}", row["sha256"], row["name"])
    picture = path.with_name(f"{path.stem}-{number}.jpg")
    if not 1 <= number <= row["pages"] or not picture.is_file():
        raise api_error(404, "not_found")
    return FileResponse(picture, media_type="image/jpeg", headers={
        "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
    })


@router.patch("/{invoice_id}")
async def update_invoice(
    invoice_id: int, body: InvoiceUpdate, user: Accountant, db: Db, ip: ClientIp
) -> dict:
    changes = {k: v if v != "" else None for k, v in body.model_dump(exclude_unset=True).items()}
    if changes.get("tax_code"):
        changes["tax_code"] = re.sub(r"\s", "", changes["tax_code"])
    async with db.acquire() as conn, conn.transaction():
        row = await _open(conn, user, invoice_id)
        values = {f: row[f] for f in FIELDS} | changes
        # A returned or unreadable invoice is back in review once someone fills it in.
        await conn.execute(
            "UPDATE invoices SET supplier = $2, tax_code = $3, number = $4, invoice_date = $5,"
            " subtotal = $6, vat = $7, total = $8, purchase_order = $9, found = $10,"
            " status = 'review', return_reason = NULL, job_status = 'done', job_error = NULL"
            " WHERE id = $1",
            invoice_id, *(values[f] for f in FIELDS), found(values, row["text"]),
        )
        await audit.record(
            conn, "invoice.update", actor=user, target=row["name"], ip=ip,
            invoice_id=invoice_id, fields=sorted(k for k in changes if changes[k] != row[k]),
        )
    return _shown(await _get(db, user, invoice_id))


@router.post("/{invoice_id}/approve")
async def approve(invoice_id: int, user: Accountant, db: Db, ip: ClientIp) -> dict:
    async with db.acquire() as conn, conn.transaction():
        # One approval at a time, so two copies of an invoice cannot both pass.
        await conn.execute(
            "SELECT 1 FROM departments WHERE id = $1 FOR UPDATE", user.department_id
        )
        invoice = _shown(await _open(conn, user, invoice_id))
        blocking = [c for c in invoice["problems"] if c != "tax_code_invalid"]
        if invoice["state"] == "failed" or any(c.startswith("missing_") for c in blocking):
            raise api_error(409, "invoice_incomplete")
        if blocking:
            raise api_error(409, blocking[0])
        await conn.execute(
            "UPDATE invoices SET status = 'approved', return_reason = NULL,"
            " reviewed_by = $2, reviewed_at = now() WHERE id = $1",
            invoice_id, user.id,
        )
        await audit.record(
            conn, "invoice.approve", actor=user, target=invoice["name"], ip=ip,
            invoice_id=invoice_id,
        )
    return _shown(await _get(db, user, invoice_id))


@router.post("/{invoice_id}/return")
async def send_back(
    invoice_id: int, body: Return, user: Accountant, db: Db, ip: ClientIp
) -> dict:
    async with db.acquire() as conn, conn.transaction():
        row = await _open(conn, user, invoice_id)
        await conn.execute(
            "UPDATE invoices SET status = 'returned', return_reason = $3, reviewed_by = $2,"
            " reviewed_at = now(), job_status = 'done', job_error = NULL WHERE id = $1",
            invoice_id, user.id, body.reason,
        )
        await audit.record(
            conn, "invoice.return", actor=user, target=row["name"], ip=ip, invoice_id=invoice_id
        )
    return _shown(await _get(db, user, invoice_id))


@router.post("/{invoice_id}/retry", status_code=202)
async def retry(invoice_id: int, user: Accountant, db: Db) -> None:
    """Reads the file again. Values typed in by hand are replaced."""
    async with db.acquire() as conn, conn.transaction():
        await _open(conn, user, invoice_id)
        await conn.execute(
            "UPDATE invoices SET job_status = 'queued', job_attempts = 0, job_error = NULL,"
            " status = 'review', return_reason = NULL WHERE id = $1",
            invoice_id,
        )


@router.delete("/{invoice_id}", status_code=204)
async def delete_invoice(invoice_id: int, user: Accountant, db: Db, ip: ClientIp) -> None:
    async with db.acquire() as conn, conn.transaction():
        row = await _open(conn, user, invoice_id)
        await conn.execute("DELETE FROM invoices WHERE id = $1", invoice_id)
        await audit.record(
            conn, "invoice.delete", actor=user, target=row["name"], ip=ip, invoice_id=invoice_id
        )
    await asyncio.to_thread(storage.keep_only, f"invoices/{invoice_id}")
