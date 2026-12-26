from datetime import date, datetime
from zoneinfo import ZoneInfo

import pytest
from docx import Document
from openpyxl import Workbook
from PIL import Image, ImageDraw, ImageFont

from app import sources
from app.config import settings
from app.extract import CHUNK_CHARS, ExtractError, extract


def write(tmp_path, name, text):
    path = tmp_path / name
    path.write_text(text, encoding="utf-8")
    return path


def test_text_is_split_at_headings(tmp_path):
    chunks = extract(write(tmp_path, "a.md", "# Nghỉ phép\nMười hai ngày.\n\n# Lương\nNgày 5."))
    assert [(c.location, c.content) for c in chunks] == [
        ("Nghỉ phép", "Nghỉ phép\nMười hai ngày."), ("Lương", "Lương\nNgày 5."),
    ]


def test_a_clause_written_on_its_heading_line_is_kept(tmp_path):
    text = "Điều 1. Nghỉ phép 12 ngày.\nĐiều 2. Thử việc hai tháng.\nĐiều 3. Hiệu lực"
    contents = [c.content for c in extract(write(tmp_path, "a.txt", text))]
    assert contents == text.split("\n")


def test_long_sections_are_split_and_keep_their_heading(tmp_path):
    body = "Câu này dùng để làm dài nội dung. " * 80
    chunks = extract(write(tmp_path, "a.md", f"# Quy định\n{body}"))
    assert len(chunks) > 2
    assert all(c.content.startswith("Quy định\n") for c in chunks)
    assert all(len(c.content) < CHUNK_CHARS + 100 for c in chunks)
    assert sum(c.content.count("Câu này") for c in chunks) == 80


def test_docx_table_rows_carry_their_column_names(tmp_path):
    document = Document()
    document.add_heading("Phụ cấp")
    table = document.add_table(rows=2, cols=2)
    for cell, text in zip(table._cells, ["Chức danh", "Mức", "Kỹ sư", "500.000"], strict=True):
        cell.text = text
    document.save(tmp_path / "a.docx")
    [chunk] = extract(tmp_path / "a.docx")
    assert chunk.content == "Phụ cấp\nChức danh: Kỹ sư; Mức: 500.000"


def test_xlsx_values_look_like_they_do_in_excel(tmp_path):
    book = Workbook()
    sheet = book.active
    sheet.title = "Tháng 6"
    sheet.append(["Bảng chi phí"])
    sheet.append(["Mã", "Số tiền", "Tỷ lệ", "Ngày"])
    sheet.append([10234, 15000000, 0.1, date(2026, 6, 5)])
    sheet["B3"].number_format = "#,##0"
    sheet["C3"].number_format = "0%"
    book.save(tmp_path / "a.xlsx")
    [chunk] = extract(tmp_path / "a.xlsx")
    assert chunk.location == "trang tính Tháng 6, dòng 1–3"
    assert "Mã: 10234; Số tiền: 15.000.000; Tỷ lệ: 10%; Ngày: 05/06/2026" in chunk.content


def test_csv_repeats_headers_in_every_chunk(tmp_path):
    rows = "\n".join(f"NV{i};Phòng {i}" for i in range(100))
    chunks = extract(write(tmp_path, "a.csv", f"Mã;Phòng ban\n{rows}"))
    assert len(chunks) > 1
    assert all(c.content.startswith("Mã: NV") for c in chunks)
    assert chunks[0].location.startswith("dòng 2–")


def test_scanned_pdf_is_read_with_ocr(tmp_path):
    image = Image.new("L", (1240, 600), 255)
    font = ImageFont.load_default(size=48)
    ImageDraw.Draw(image).text((80, 200), "Contract number 2026 expires in March", 0, font=font)
    image.save(tmp_path / "scan.pdf", resolution=150)
    [chunk] = extract(tmp_path / "scan.pdf")
    assert chunk.location == "tr. 1"
    assert "2026" in chunk.content and "March" in chunk.content


@pytest.mark.parametrize(("name", "data", "code"), [
    ("a.pdf", b"%PDF-1.7 broken", "unreadable_file"),
    ("a.docx", b"PK\x03\x04 broken", "unreadable_file"),
    ("a.txt", b"  \n ", "no_text_found"),
])
def test_bad_files_give_an_error_code(tmp_path, name, data, code):
    (tmp_path / name).write_bytes(data)
    with pytest.raises(ExtractError, match=code):
        extract(tmp_path / name)


@pytest.mark.parametrize(("now", "expected"), [
    ("2026-12-26 08:00", "2026-12-25 18:00"),
    ("2026-12-26 12:00", "2026-12-26 12:00"),
    ("2026-12-26 23:00", "2026-12-26 18:00"),
])
def test_last_scheduled_sync(monkeypatch, now, expected):
    monkeypatch.setattr(settings, "sync_times", "12:00, 18:00")
    zone = ZoneInfo(settings.timezone)
    at = datetime.fromisoformat(now).replace(tzinfo=zone)
    assert sources.last_scheduled(at) == datetime.fromisoformat(expected).replace(tzinfo=zone)
