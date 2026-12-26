from datetime import date
from decimal import Decimal
from io import BytesIO

import pytest
from openpyxl import load_workbook
from PIL import Image

from app import extract, invoices, jobs
from app.values import find_dates, parse_amount, parse_date

TEXT = """HÓA ĐƠN GIÁ TRỊ GIA TĂNG
Số: 0001284        Ngày 18 tháng 12 năm 2026
Đơn vị bán hàng: Công ty TNHH Thiết bị Minh Phát
Mã số thuế: 0312 456 782
Đơn vị mua hàng: Công ty Cổ phần ABC
Mã số thuế: 0101248141
Màn hình 27 inch  6  28.200.000
Cộng tiền hàng: 44.181.818
Thuế suất GTGT: 10%  Tiền thuế GTGT: 4.418.182
Tổng cộng tiền thanh toán: 48.600.000"""
ANSWER = {
    "supplier": "Công ty TNHH Thiết bị Minh Phát", "tax_code": "0312456782",
    "number": "0001284", "invoice_date": "18/12/2026", "subtotal": "44.181.818",
    "vat": "4.418.182", "total": "48.600.000", "purchase_order": "",
}


@pytest.mark.parametrize(("text", "value"), [
    ("45.000.000", 45_000_000), ("45,000,000", 45_000_000), ("45.000.000 đ", 45_000_000),
    ("1.234", 1234), ("1.234,56", "1234.56"), ("1,234.56", "1234.56"), ("12,5", "12.5"),
    ("(500.000)", -500_000), ("-500000", -500_000), ("0", 0), ("0,125", "0.125"),
    ("1 250 000 VND", 1_250_000),
    ("0001284", None), ("1.2.3", None), ("12.34.567", None), ("chờ duyệt", None), ("", None),
])
def test_amounts_as_written_in_vietnam(text, value):
    assert parse_amount(text) == (None if value is None else Decimal(str(value)))


def test_dates_as_written_in_vietnam():
    day = date(2026, 12, 18)
    for text in ("18/12/2026", "18-12-2026", "2026-12-18", "Ngày 18 tháng 12 năm 2026",
                 "Ngày (Date) 18 tháng (month) 12 năm (year) 2026"):
        assert find_dates(text) == [day], text
    assert parse_date("31/02/2026") is None


def test_only_values_printed_on_the_invoice_are_kept():
    # The model made up an order number, took the buyer's name for a number and misread the total.
    values = invoices.pick(
        ANSWER | {"purchase_order": "PO-77", "number": "9999", "total": "48.700.000"}, TEXT
    )
    assert values["purchase_order"] is None
    # Found again by its label.
    assert values["number"] == "0001284"
    assert values["total"] == 48_600_000
    assert invoices.problems(values) == []
    assert "purchase_order" not in invoices.found(values, TEXT)


def test_amounts_mixed_up_by_the_model_are_corrected_from_their_labels():
    mixed = ANSWER | {"subtotal": "48.600.000"}
    assert invoices.pick(mixed, TEXT)["subtotal"] == 44_181_818
    # An invoice that is wrong itself stays wrong, for a person to notice.
    wrong = TEXT.replace("Tiền thuế GTGT: 4.418.182", "Tiền thuế GTGT: 4.000.000")
    values = invoices.pick(ANSWER | {"vat": "4.000.000"}, wrong)
    assert invoices.problems(values) == ["amounts_differ"]


def test_problems_name_what_is_wrong():
    values = invoices.pick(ANSWER, TEXT)
    assert invoices.problems(values | {"number": None}) == ["missing_number"]
    assert invoices.problems(values | {"vat": Decimal(1)}) == ["amounts_differ"]
    # One digit misread.
    assert invoices.problems(values | {"tax_code": "0312456788"}) == ["tax_code_invalid"]


def test_picture_is_read_and_a_preview_is_saved(tmp_path, monkeypatch):
    monkeypatch.setattr(extract, "_ocr", lambda image: TEXT)
    path = tmp_path / "abc.png"
    Image.new("RGB", (2400, 1200), "white").save(path)
    assert extract.invoice(path) == {"text": TEXT, "pages": 1}
    assert Image.open(tmp_path / "abc-1.jpg").size == (1200, 600)
    path.write_bytes(b"\x89PNG broken")
    with pytest.raises(extract.ExtractError, match="unreadable_file"):
        extract.invoice(path)


# API

@pytest.fixture
def read(monkeypatch, model_server, run_jobs):
    """Runs the worker on uploaded invoices, with the given text and model answer."""

    async def run(text=TEXT, **changes):
        async def read_file(path, mode):
            path.with_name(f"{path.stem}-1.jpg").write_bytes(b"picture")
            return {"text": text, "pages": 1}

        monkeypatch.setattr(jobs, "read_file", read_file)
        model_server.replies = [ANSWER | changes]
        await run_jobs()

    return run


async def upload(client, content=b"%PDF-1", name="hoa-don.pdf"):
    return await client.post("/api/invoices", files={"file": (name, content)})


async def test_from_upload_to_excel(client_for, apps, read, model_server, db):
    async with client_for("seller") as client:
        r = await upload(client)
        assert r.status_code == 201 and r.json()["state"] == "reading"
        path = f"/api/invoices/{r.json()['id']}"
        assert (await client.post(f"{path}/approve")).json()["detail"]["code"] == "still_reading"
        await read(supplier="=HYPERLINK(1)", text=TEXT + "\n=HYPERLINK(1)")
        # The answer is limited to the fields by the schema.
        assert set(model_server.calls[-1]["format"]["properties"]) == set(invoices.FIELDS)
        seen = (await client.get(path)).json()
        assert (seen["state"], seen["problems"]) == ("review", [])
        assert seen["total"] == 48_600_000 and seen["invoice_date"] == "2026-12-18"
        assert (await client.get("/api/invoices/export?month=2026-12")).status_code == 409
        assert (await client.post(f"{path}/approve")).json()["state"] == "approved"
        # What was approved stays as it was.
        for change in (
            client.patch(path, json={"total": 1}), client.delete(path),
            client.post(f"{path}/return", json={"reason": "x"}), client.post(f"{path}/retry"),
        ):
            assert (await change).json()["detail"]["code"] == "invoice_approved"
        assert len((await client.get("/api/invoices?month=2026-12")).json()) == 1
        assert (await client.get("/api/invoices")).json() == []
        assert (await client.get("/api/invoices?month=2026-11")).json() == []
        file = await client.get("/api/invoices/export?month=2026-12")
    _, row, total = load_workbook(BytesIO(file.content)).active.iter_rows()
    assert row[2].value == "=HYPERLINK(1)" and row[2].data_type == "s"
    assert (row[6].value, total[6].value) == (48_600_000, 48_600_000)
    log = await db.fetch("SELECT action, detail::text d FROM audit_log WHERE action ^@ 'invoice.'")
    assert {r["action"] for r in log} == {"invoice.upload", "invoice.approve", "invoice.export"}
    assert not any("48600000" in r["d"] for r in log)


async def test_missing_values_block_approval_until_filled_in(client_for, apps, read):
    async with client_for("seller") as client:
        path = f"/api/invoices/{(await upload(client)).json()['id']}"
        await read(number="", text=TEXT.replace("Số: 0001284", ""))
        seen = (await client.get(path)).json()
        assert (seen["state"], seen["problems"]) == ("missing", ["missing_number"])
        assert (
            await client.post(f"{path}/approve")
        ).json()["detail"]["code"] == "invoice_incomplete"
        r = await client.patch(path, json={"number": "77", "vat": 4_418_183})
        assert r.json()["problems"] == ["amounts_differ"]
        # Typed in by hand, so not marked as found on the invoice.
        assert not {"number", "vat"} & set(r.json()["found"])
        assert (await client.post(f"{path}/approve")).json()["detail"]["code"] == "amounts_differ"
        await client.patch(path, json={"vat": 4_418_182})
        assert (await client.post(f"{path}/approve")).status_code == 200


async def test_the_same_invoice_is_not_approved_twice(client_for, apps, read):
    async with client_for("seller") as client:
        first = (await upload(client)).json()["id"]
        assert (await upload(client)).json()["detail"]["code"] == "invoice_already_uploaded"
        await read()
        second = (await upload(client, b"%PDF-2")).json()["id"]
        await read()
        r = await client.post(f"/api/invoices/{second}/approve")
        assert r.json()["detail"]["code"] == "duplicate_invoice"
        r = await client.post(f"/api/invoices/{second}/return", json={"reason": "Trùng"})
        assert (r.json()["state"], r.json()["return_reason"]) == ("returned", "Trùng")
        assert (await client.post(f"/api/invoices/{first}/approve")).status_code == 200


async def test_invoices_stay_in_their_department(client_for, apps, read, db):
    await db.execute(
        "INSERT INTO department_apps SELECT id, 'invoices' FROM departments WHERE name = 'HR'"
    )
    async with client_for("seller") as seller, client_for("user") as other:
        path = f"/api/invoices/{(await upload(seller)).json()['id']}"
        await read()
        assert (await seller.get(f"{path}/pages/1")).content == b"picture"
        assert (await seller.get(f"{path}/pages/2")).status_code == 404
        assert (await seller.get(f"{path}/file")).content == b"%PDF-1"
        for url in (path, f"{path}/file", f"{path}/pages/1"):
            assert (await other.get(url)).status_code == 404
        assert (await other.post(f"{path}/approve")).status_code == 404
        assert (await other.get("/api/invoices?month=2026-12")).json() == []


async def test_failed_reading_is_shown_and_can_be_typed_in(client_for, apps, run_jobs):
    async with client_for("seller") as client:
        path = f"/api/invoices/{(await upload(client, b'%PDF-broken')).json()['id']}"
        await run_jobs()
        seen = (await client.get(path)).json()
        assert (seen["state"], seen["job_error"]) == ("failed", "unreadable_file")
        assert (await client.patch(path, json={"number": "1"})).json()["state"] == "missing"
        assert (await upload(client, b"MZ", "virus.exe")).status_code == 415


async def test_department_quota_applies_but_daily_questions_do_not(
    client_for, apps, read, db
):
    async with client_for("seller") as client:
        await db.execute("UPDATE departments SET daily_requests_per_user = 0")
        path = f"/api/invoices/{(await upload(client)).json()['id']}"
        await read()
        assert (await client.get(path)).json()["state"] == "review"
        await db.execute("UPDATE departments SET monthly_token_quota = 1")
        assert (await client.post(f"{path}/retry")).status_code == 202
        await read()
        assert (await client.get(path)).json()["job_error"] == "department_quota_reached"
