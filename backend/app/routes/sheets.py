"""Spreadsheet reports. Only the person who uploaded a file can open it."""
import asyncio
from typing import Annotated, Any
from urllib.parse import quote

import asyncpg
from fastapi import APIRouter, File, Request, Response, UploadFile
from pydantic import BaseModel, Field, StringConstraints

from .. import audit, export, sheets, storage
from ..deps import ClientIp, Db, User, api_error, require_app
from ..gateway import ModelError

router = APIRouter(prefix="/api/sheets")
Analyst = Annotated[User, require_app("sheets")]

SHOWN_ROWS = 200
META = ("id, name, size, sheet, sheet_count, saved, created_at, job_status, job_error,"
        " jsonb_array_length(rows) AS row_count, report->'options'->>'month' AS month,"
        " report IS NOT NULL AS has_report")
REASONS = {
    "no_amount": "Không có số tiền", "bad_amount": "Số tiền không đọc được",
    "no_date": "Không có ngày", "bad_date": "Ngày không đọc được",
    "total_row": "Dòng tổng cộng, không tính lặp",
}


class Options(BaseModel):
    amount: int
    group: int
    date: int | None = None
    description: int | None = None
    month: Annotated[str, Field(pattern=r"^\d{4}-(0[1-9]|1[0-2])$")] | None = None


class SheetUpdate(BaseModel):
    saved: bool


class Question(BaseModel):
    question: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)
    ]


async def _get(db: Any, user: User, sheet_id: int, columns: str = "*") -> asyncpg.Record:
    row = await db.fetchrow(
        f"SELECT {columns} FROM sheets WHERE id = $1 AND user_id = $2", sheet_id, user.id
    )
    if not row:
        raise api_error(404, "not_found")
    return row


async def _reported(db: Any, user: User, sheet_id: int) -> asyncpg.Record:
    row = await _get(db, user, sheet_id)
    if not row["report"]:
        raise api_error(409, "no_report")
    return row


@router.get("")
async def list_sheets(user: Analyst, db: Db) -> list[dict]:
    rows = await db.fetch(
        f"SELECT {META} FROM sheets WHERE user_id = $1 ORDER BY id DESC LIMIT 100", user.id
    )
    return [dict(r) for r in rows]


@router.post("", status_code=201)
async def upload(
    user: Analyst, db: Db, ip: ClientIp, file: Annotated[UploadFile, File()]
) -> dict:
    name, data = await storage.read_upload(file, storage.SHEETS)
    sha256 = storage.digest(data)
    async with db.acquire() as conn, conn.transaction():
        sheet_id = await conn.fetchval(
            "INSERT INTO sheets (user_id, name, sha256, size) VALUES ($1, $2, $3, $4)"
            " RETURNING id",
            user.id, name, sha256, len(data),
        )
        await audit.record(
            conn, "sheet.upload", actor=user, target=name, ip=ip, sheet_id=sheet_id
        )
        await asyncio.to_thread(storage.save, f"sheets/{sheet_id}", sha256, name, data)
    return dict(await _get(db, user, sheet_id, META))


@router.get("/{sheet_id}")
async def get_sheet(sheet_id: int, user: Analyst, db: Db) -> dict:
    row = await _get(db, user, sheet_id, f"{META}, columns, report, summary, rows")
    suggested = sheets.suggest(row["columns"])
    day = suggested["date"]
    dates = [sheets.date_of(r[day]) for r in row["rows"]] if day else []
    return {
        **{k: v for k, v in row.items() if k != "rows"},
        "suggested": suggested,
        "months": sorted({sheets.month_of(d) for d in dates if d}, reverse=True),
    }


@router.patch("/{sheet_id}", status_code=204)
async def update_sheet(sheet_id: int, body: SheetUpdate, user: Analyst, db: Db) -> None:
    """Files that are not saved are deleted after a day."""
    await _get(db, user, sheet_id, "id")
    await db.execute("UPDATE sheets SET saved = $2 WHERE id = $1", sheet_id, body.saved)


@router.delete("/{sheet_id}", status_code=204)
async def delete_sheet(sheet_id: int, user: Analyst, db: Db, ip: ClientIp) -> None:
    row = await _get(db, user, sheet_id, "name")
    async with db.acquire() as conn, conn.transaction():
        await conn.execute("DELETE FROM sheets WHERE id = $1", sheet_id)
        await audit.record(
            conn, "sheet.delete", actor=user, target=row["name"], ip=ip, sheet_id=sheet_id
        )
    await asyncio.to_thread(storage.keep_only, f"sheets/{sheet_id}")


@router.post("/{sheet_id}/report")
async def make_report(sheet_id: int, body: Options, user: Analyst, db: Db) -> dict:
    row = await _get(db, user, sheet_id)
    if row["job_status"] != "done":
        raise api_error(409, "still_reading")
    types = {c["index"]: c["type"] for c in row["columns"]}
    if (
        types.get(body.amount) != "amount"
        or types.get(body.group) not in ("category", "text")
        or (body.date is not None and types.get(body.date) != "date")
        or (body.description is not None and body.description not in types)
        or (body.month and body.date is None)
    ):
        raise api_error(422, "wrong_columns")
    report = await asyncio.to_thread(
        sheets.build, row["columns"], row["rows"], body.model_dump()
    )
    await db.execute(
        "UPDATE sheets SET report = $2, summary = NULL WHERE id = $1", sheet_id, report
    )
    return report


@router.post("/{sheet_id}/summary")
async def write_summary(sheet_id: int, user: Analyst, db: Db, request: Request) -> dict:
    """Takes as long as the model needs. The report itself is already on screen."""
    row = await _reported(db, user, sheet_id)
    if row["summary"] is not None:
        return row["summary"]
    try:
        text = await sheets.summarize(request.app.state.gateway, user, row["report"])
    except ModelError as e:
        raise api_error(503, str(e)) from None
    # Not saved when another report was made meanwhile.
    await db.execute(
        "UPDATE sheets SET summary = $2 WHERE id = $1 AND report = $3",
        sheet_id, {"text": text}, row["report"],
    )
    return {"text": text}


@router.post("/{sheet_id}/ask")
async def ask(
    sheet_id: int, body: Question, user: Analyst, db: Db, request: Request
) -> dict:
    """`answer` is null when the model's answer held a number that is not in the report."""
    row = await _reported(db, user, sheet_id)
    figures = await asyncio.to_thread(
        sheets.summary, row["columns"], row["rows"], row["report"]
    )
    try:
        answer = await sheets.ask(request.app.state.gateway, user, figures, body.question)
    except ModelError as e:
        raise api_error(503, str(e)) from None
    return {"answer": answer, "basis": sheets.basis(answer, figures) if answer else []}


@router.get("/{sheet_id}/rows")
async def source_rows(
    sheet_id: int, user: Analyst, db: Db, group: str | None = None, row: int | None = None
) -> dict:
    """The rows of the file behind a figure in the report."""
    stored = await _reported(db, user, sheet_id)
    options = stored["report"]["options"]
    counted, _, _ = sheets.select(stored["rows"], options)
    picked = [
        r for r, _ in counted
        if (row is None or r[0] == row)
        and (group is None or sheets.group_of(r[options["group"]]).casefold() == group.casefold())
    ]
    return {
        "columns": [c["name"] for c in stored["columns"]],
        "count": len(picked),
        "rows": [[r[0], *map(sheets.text_of, r[1:])] for r in picked[:SHOWN_ROWS]],
    }


@router.get("/{sheet_id}/export")
async def export_report(sheet_id: int, user: Analyst, db: Db, ip: ClientIp) -> Response:
    row = await _reported(db, user, sheet_id)
    report = row["report"]
    compare = report["previous_month"] is not None
    head = [report["group_name"], report["amount_name"], "Tỷ trọng %", "Số dòng"]
    lines: list[list] = [[g["name"], g["amount"], g["share"], g["rows"]]
                         for g in report["groups"]]
    total: list = ["Tổng cộng", report["total"], None, report["counted"]]
    if compare:
        head += ["Tháng trước", "Thay đổi", "Thay đổi %"]
        lines = [[*line, g["previous"], g["change"], g["change_percent"]]
                 for line, g in zip(lines, report["groups"], strict=True)]
        total += [report["previous_total"], report["total"] - report["previous_total"],
                  report["change_percent"]]
    data = await asyncio.to_thread(export.workbook, [
        ("Tổng hợp", head, [*lines, total]),
        ("Khoản lớn nhất", ["Dòng", "Nội dung", "Ngày", report["group_name"],
                            report["amount_name"]],
         [[r["row"], r["description"], r["date"], r["group"], r["amount"]]
          for r in report["top"]]),
        ("Dòng không tính", ["Dòng", "Nội dung", "Lý do", "Giá trị trong file"],
         [[r["row"], r["description"], REASONS[r["reason"]], r["value"]]
          for r in report["skipped"]]),
        ("Nhận xét", ["Nội dung"],
         [[f["text"]] for f in report["facts"]]),
    ])
    await audit.record(
        db, "sheet.export", actor=user, target=row["name"], ip=ip, sheet_id=sheet_id
    )
    name = f"bao-cao-{row['name'].rsplit('.', 1)[0]}.xlsx"
    return Response(data, media_type=export.MEDIA_TYPE, headers={
        "Content-Disposition": f"attachment; filename*=UTF-8''{quote(name)}",
    })
