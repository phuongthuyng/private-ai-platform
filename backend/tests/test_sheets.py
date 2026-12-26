from datetime import date
from decimal import Decimal
from io import BytesIO
from pathlib import Path

import pytest
from openpyxl import Workbook, load_workbook

from app import extract, sheets, worker
from app.config import settings
from app.values import plain_number

HEAD = ["Ngày CT", "Số CT", "Nội dung", "Nhóm CP", "Số tiền", "Phòng"]
ROWS = [
    [date(2026, 9, 1), "PC001", "Thuê nhà tháng 9", "Thuê văn phòng", 180_000_000, "IT"],
    [date(2026, 9, 5), "PC002", "Quảng cáo tháng 9", "Marketing", 98_000_000, "Kinh doanh"],
    [date(2026, 9, 9), "PC003", "Vé máy bay", "Công tác phí", 10_000_000, "Kinh doanh"],
    [date(2026, 10, 1), "PC004", "Thuê nhà tháng 10", "Thuê văn phòng", 180_000_000, "IT"],
    [date(2026, 10, 5), "PC005", "Quảng cáo tháng 10", "marketing", "126.500.000", "Kinh doanh"],
    [date(2026, 10, 9), "PC006", "Khách sạn", "Công tác phí", 8_600_000.5, "Kinh doanh"],
    [date(2026, 10, 10), "PC007", "Chờ hóa đơn", "Marketing", "chưa có", "Kinh doanh"],
    [date(2026, 10, 11), "PC008", "Quên nhập", "Marketing", None, "IT"],
    ["tháng 10", "PC009", "Không rõ ngày", "Marketing", 5_000_000, "IT"],
    ["Tổng cộng", None, None, None, 999_999_999, None],
]
OPTIONS = {"amount": 5, "group": 4, "date": 1, "description": 3, "month": "2026-10"}


def excel(rows=ROWS, head=HEAD) -> bytes:
    book = Workbook()
    book.active.title = "Chi phí"
    # A title above the table, as people often have.
    for row in (["BẢNG KÊ CHI PHÍ"], [], head, *rows):
        book.active.append(row)
    buffer = BytesIO()
    book.save(buffer)
    return buffer.getvalue()


@pytest.fixture
def table(tmp_path):
    path = tmp_path / "chi-phi.xlsx"
    path.write_bytes(excel())
    return extract.table(path)


def test_columns_are_recognised_and_bad_rows_listed(table):
    columns = sheets.describe(table["headers"], table["rows"])
    assert [c["type"] for c in columns] == [
        "date", "text", "text", "category", "amount", "category",
    ]
    # Row numbers are those of the file. The total row is not an error.
    assert columns[4]["bad_rows"] == [10, 11] and columns[0]["bad_rows"] == [12]
    assert sheets.suggest(columns) == {k: OPTIONS[k] for k in OPTIONS if k != "month"}


def test_every_figure_matches_a_separate_calculation(table):
    report = sheets.build(
        sheets.describe(table["headers"], table["rows"]), table["rows"], OPTIONS
    )
    assert report["total"] == 180_000_000 + 126_500_000 + 8_600_000.5
    assert report["previous_total"] == 288_000_000
    assert report["counted"] == 3
    assert [(s["row"], s["reason"]) for s in report["skipped"]] == [
        (10, "bad_amount"), (11, "no_amount"), (12, "bad_date"), (13, "total_row"),
    ]
    groups = {g["name"].casefold(): g for g in report["groups"]}
    # "marketing" and "Marketing" are one group.
    assert groups["marketing"]["change"] == 28_500_000
    assert groups["marketing"]["change_percent"] == 29.1
    assert groups["công tác phí"]["change"] == -1_399_999.5
    assert sum(g["amount"] for g in report["groups"]) == report["total"]
    texts = [f["text"] for f in report["facts"]]
    assert "Tổng số tiền tháng 10/2026 là 315.100.000,50, tăng 27.100.000,50 (9,4%)" \
           " so với tháng 9/2026. Có 3 dòng chưa tính được." in texts
    # Rows of this group are missing, so the change may not be the whole story.
    assert any("tăng 28.500.000 (29,1%)" in t and "lên 126.500.000. Nhóm này có 3 dòng" in t
               for t in texts)
    assert any("giảm 1.399.999,50 (14%)" in t for t in texts)


def test_no_row_disappears(table):
    """Every row of the period is either counted or listed."""
    options = OPTIONS | {"month": None}
    report = sheets.build(
        sheets.describe(table["headers"], table["rows"]), table["rows"], options
    )
    assert report["counted"] + len(report["skipped"]) == len(table["rows"])


def test_repeated_descriptions_are_still_found():
    head = ["Ngày CT", "Số CT", "Nội dung", "Nhóm CP", "Số tiền"]
    rows = [[n, {"d": "2026-10-01"}, f"PC{n}", f"Tiền {n % 2}", f"N{n % 2}", n] for n in range(9)]
    assert sheets.suggest(sheets.describe(head, rows))["description"] == 3


def test_group_that_stopped_is_still_compared():
    columns = sheets.describe(["Ngày", "Nhóm", "Tiền"], [])
    rows = [[2, {"d": "2025-12-01"}, "A", 100], [3, {"d": "2026-01-01"}, "B", 40]]
    report = sheets.build(columns, rows, {
        "amount": 3, "group": 2, "date": 1, "description": None, "month": "2026-01",
    })
    assert [(g["name"], g["amount"], g["change"]) for g in report["groups"]] == [
        ("B", 40, 40), ("A", 0, -100),
    ]


def test_unusual_rows_are_pointed_out():
    rows = [[n, "Taxi", value] for n, value in enumerate([100, 110, 90, 100, 105, 900], 2)]
    report = sheets.build(sheets.describe(["Nhóm", "Tiền"], rows), rows, {
        "amount": 2, "group": 1, "date": None, "description": None, "month": None,
    })
    assert [(r["row"], r["times"]) for r in report["unusual"]] == [(7, 8.8)]


@pytest.mark.parametrize(("comment", "kept"), [
    ("Marketing tăng 28.500.000 so với tháng 9/2026.", True),
    ("Chi cho Marketing tăng thêm 29,1%.", True),
    ("Marketing tăng 28.600.000 so với tháng 9/2026.", False),
    ("Marketing giảm 28.500.000 so với tháng 9/2026.", False),
    ("Marketing tăng 28,5 triệu.", False),
    ("Marketing thay đổi 28.500.000.", False),
    ("Chi phí nhìn chung tốt.", False),
    ("Vận hành tăng 28.500.000.", False),
])
def test_summary_must_agree_with_the_figures(comment, kept):
    fact = {
        "about": "Marketing",
        "text": "Marketing tăng 28.500.000 (29,1%) so với tháng 9/2026, lên 126.500.000.",
    }
    assert sheets.agrees(comment, fact) is kept


def test_csv_and_files_without_a_table(tmp_path):
    path = tmp_path / "a.csv"
    path.write_text("Nhóm;Tiền\nA;1.000\nB;2,5\n", encoding="utf-8")
    assert extract.table(path)["rows"] == [[2, "A", "1.000"], [3, "B", "2,5"]]
    path.write_text("chỉ một ô\n", encoding="utf-8")
    with pytest.raises(extract.ExtractError, match="no_table_found"):
        extract.table(path)


# API

@pytest.fixture
async def uploaded(client_for, apps, run_jobs):
    async with client_for("seller") as client:
        r = await client.post("/api/sheets", files={"file": ("chi-phi.xlsx", excel())})
        assert r.status_code == 201, r.text
        await run_jobs()
        yield client, f"/api/sheets/{r.json()['id']}"


def stored_files() -> list[Path]:
    return list(Path(settings.documents_dir).rglob("*.xlsx"))


async def test_report_from_upload_to_excel(uploaded, model_server):
    client, path = uploaded
    seen = (await client.get(path)).json()
    assert (seen["job_status"], seen["row_count"], seen["sheet"]) == ("done", 10, "Chi phí")
    assert seen["months"] == ["2026-10", "2026-09"]
    assert (await client.post(f"{path}/summary")).json()["detail"]["code"] == "no_report"
    # The original is not kept once it has been read.
    assert not stored_files()

    report = (await client.post(f"{path}/report", json=OPTIONS)).json()
    assert report["total"] == 315_100_000.5
    good = "Marketing tăng 28.500.000 so với tháng 9/2026."
    # A made-up number, a guess and a remark without figures do not get through.
    model_server.tokens = [
        good, " Marketing chi 1 tỷ. ", "Marketing có thể tăng 28.500.000.\n", "- Kết quả tốt.",
    ]
    assert (await client.post(f"{path}/summary")).json() == {"text": good}
    calls = len(model_server.calls)
    assert (await client.post(f"{path}/summary")).json() == {"text": good}
    assert len(model_server.calls) == calls

    rows = (await client.get(f"{path}/rows", params={"group": "Marketing"})).json()
    assert rows["count"] == 1 and rows["rows"][0][0] == 8
    book = load_workbook(BytesIO((await client.get(f"{path}/export")).content))
    assert book.sheetnames == ["Tổng hợp", "Khoản lớn nhất", "Dòng không tính", "Nhận xét"]
    assert list(book["Tổng hợp"].values)[-1][1] == 315_100_000.5
    assert [r[0] for r in book["Dòng không tính"].values][1:] == [10, 11, 12, 13]


async def test_model_only_gets_totals(uploaded, model_server):
    client, path = uploaded
    await client.post(f"{path}/report", json=OPTIONS)
    model_server.tokens = ["Phòng IT chi nhiều nhất, 180.000.000."]
    r = await client.post(f"{path}/ask", json={"question": "Phòng nào chi nhiều nhất?"})
    assert r.json()["answer"] == "Phòng IT chi nhiều nhất, 180.000.000."
    assert "IT: 180.000.000 (1 dòng)" in r.json()["basis"]
    sent = str(model_server.calls[-1]["messages"])
    assert "IT: 180.000.000 (1 dòng)" in sent and "PC004" not in sent
    model_server.tokens = ["Khoảng 181.000.000."]
    r = await client.post(f"{path}/ask", json={"question": "Phòng nào chi nhiều nhất?"})
    assert r.json() == {"answer": None, "basis": []}
    # Nothing in the file says why, so the model is not asked.
    calls = len(model_server.calls)
    r = await client.post(f"{path}/ask", json={"question": "Vì sao Marketing tăng?"})
    assert "không cho biết nguyên nhân" in r.json()["answer"]
    assert len(model_server.calls) == calls


def test_basis_covers_amounts_and_percentages():
    figures = "IT tăng 21.000.000 (96,1%).\n- HR: 5.000.000 (2 dòng)"
    assert sheets.basis("Nhóm IT tăng 96,1%.", figures) == ["IT tăng 21.000.000 (96,1%)."]
    assert sheets.basis("HR chi 5.000.000.", figures) == ["HR: 5.000.000 (2 dòng)"]
    assert sheets.basis("Có 2 dòng.", figures) == []


async def test_wrong_columns_are_refused(uploaded):
    client, path = uploaded
    for change in ({"amount": 3}, {"group": 5}, {"date": 4}, {"date": None}, {"amount": 99}):
        r = await client.post(f"{path}/report", json=OPTIONS | change)
        assert r.json()["detail"]["code"] == "wrong_columns", change


async def test_file_is_private_to_the_person_who_uploaded_it(uploaded, client_for, db):
    client, path = uploaded
    await client.post(f"{path}/report", json=OPTIONS)
    await db.execute(
        "UPDATE users SET department_id = (SELECT id FROM departments WHERE name = 'Sales')"
        " WHERE full_name IN ('user', 'admin')"
    )
    async with client_for("user") as colleague, client_for("admin") as admin:
        for other in (colleague, admin):
            assert (await other.get("/api/sheets")).json() == []
            for url in (path, f"{path}/rows", f"{path}/export"):
                assert (await other.get(url)).status_code == 404
            assert (await other.delete(path)).status_code == 404


async def test_unsaved_files_are_deleted_after_a_day(uploaded, db):
    client, path = uploaded
    await db.execute("UPDATE sheets SET created_at = now() - interval '2 days'")
    await client.patch(path, json={"saved": True})
    await worker.delete_unsaved_sheets(db)
    assert (await client.get(path)).status_code == 200
    await client.patch(path, json={"saved": False})
    await worker.delete_unsaved_sheets(db)
    assert (await client.get(path)).status_code == 404


async def test_file_without_amounts_is_explained(client_for, apps, run_jobs):
    async with client_for("seller") as client:
        r = await client.post("/api/sheets", files={"file": ("a.csv", "Tên,Lớp\nAn,A\n".encode())})
        await run_jobs()
        seen = (await client.get(f"/api/sheets/{r.json()['id']}")).json()
    assert (seen["job_status"], seen["job_error"]) == ("failed", "no_amount_column")


def test_whole_amounts_stay_exact():
    assert plain_number(Decimal("123456789012345678")) == 123456789012345678
