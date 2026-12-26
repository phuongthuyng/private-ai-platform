"""Reads a file: as chunks of text that know where they came from, as an invoice or as a table.

Runs as its own process (python -m app.extract FILE MODE), so that a broken or
hostile file can only crash or time out this process, never the worker.
"""
import csv
import json
import re
import subprocess
import sys
import zipfile
from collections.abc import Iterable, Iterator
from dataclasses import asdict, dataclass
from io import BytesIO
from pathlib import Path

CHUNK_CHARS = 900
HEADING_CHARS = 80
# Rows about different things blur each other in one embedding.
TABLE_CHUNK_CHARS = 300
MAX_PAGES = 500
MAX_ROWS = 20_000
MAX_UNZIPPED = 300 * 1024 * 1024
OCR_DPI = 200
# Fewer characters than this on a page means it is a scan.
MIN_PAGE_TEXT = 20
MAX_INVOICE_PAGES = 5
PREVIEW_WIDTH = 1200
MAX_OCR_SIDE = 3500

HEADING = re.compile(r"^(#{1,4}\s+\S|(Phần|Chương|Mục|Điều|Bước)\s+([\dIVXLC]+)\b)", re.IGNORECASE)


class ExtractError(Exception):
    """The message is an error code shown to the person who uploaded the file."""


@dataclass
class Line:
    text: str
    location: str = ""
    heading: bool = False


@dataclass
class Chunk:
    location: str
    content: str


def extract(path: Path) -> list[Chunk]:
    kind = path.suffix.lower()
    if kind in (".docx", ".xlsx"):
        _check_zip(path)
    if kind == ".xlsx":
        chunks = list(_sheet_chunks(_xlsx_sheets(path)))
    elif kind == ".csv":
        chunks = list(_sheet_chunks([("", _csv_rows(path))]))
    else:
        reader = {".pdf": _pdf_lines, ".docx": _docx_lines, ".txt": _text_lines,
                  ".md": _text_lines}[kind]
        chunks = list(_text_chunks(reader(path)))
    if not chunks:
        raise ExtractError("no_text_found")
    return chunks


def _check_zip(path: Path) -> None:
    try:
        with zipfile.ZipFile(path) as z:
            if sum(i.file_size for i in z.infolist()) > MAX_UNZIPPED:
                raise ExtractError("file_too_large")
    except zipfile.BadZipFile:
        raise ExtractError("unreadable_file") from None


def _text_lines(path: Path) -> Iterator[Line]:
    for raw in path.read_text(encoding="utf-8-sig", errors="replace").splitlines():
        if text := raw.strip():
            yield Line(text, heading=bool(HEADING.match(text)))


def _open_pdf(path: Path, max_pages: int):
    import pypdfium2 as pdfium

    try:
        pdf = pdfium.PdfDocument(path)
    except pdfium.PdfiumError as e:
        locked = "password" in str(e).lower()
        raise ExtractError("password_protected" if locked else "unreadable_file") from None
    if len(pdf) > max_pages:
        raise ExtractError("too_many_pages")
    return pdf


def _page_text(page) -> str:
    text = page.get_textpage().get_text_bounded()
    if len(text.strip()) < MIN_PAGE_TEXT:
        text = _ocr(page.render(scale=OCR_DPI / 72, grayscale=True).to_pil())
    return text


def _pdf_lines(path: Path) -> Iterator[Line]:
    for number, page in enumerate(_open_pdf(path, MAX_PAGES), 1):
        for raw in _page_text(page).splitlines():
            if line := raw.strip():
                yield Line(line, f"tr. {number}", bool(HEADING.match(line)))


def _ocr(image) -> str:
    buffer = BytesIO()
    image.save(buffer, "PNG")
    result = subprocess.run(
        ["tesseract", "stdin", "stdout", "-l", "vie+eng", "--dpi", str(OCR_DPI)],
        input=buffer.getvalue(), capture_output=True, check=False,
    )
    if result.returncode:
        raise ExtractError("ocr_failed")
    return result.stdout.decode(errors="replace")


def invoice(path: Path) -> dict:
    """Returns the text, and saves a picture of each page next to the file."""
    from PIL import Image, ImageOps

    if path.suffix.lower() == ".pdf":
        pages = [
            (_page_text(page), page.render(scale=PREVIEW_WIDTH / page.get_width()).to_pil())
            for page in _open_pdf(path, MAX_INVOICE_PAGES)
        ]
    else:
        try:
            picture = ImageOps.exif_transpose(Image.open(path)).convert("RGB")
        except (OSError, ValueError, Image.DecompressionBombError):
            raise ExtractError("unreadable_file") from None
        picture.thumbnail((MAX_OCR_SIDE, MAX_OCR_SIDE))
        pages = [(_ocr(picture.convert("L")), picture)]
    text = "\n".join(t for t, _ in pages).strip()
    if len(text) < MIN_PAGE_TEXT:
        raise ExtractError("no_text_found")
    for number, (_, picture) in enumerate(pages, 1):
        picture.thumbnail((PREVIEW_WIDTH, PREVIEW_WIDTH * 3))
        picture.convert("RGB").save(path.with_name(f"{path.stem}-{number}.jpg"), quality=80)
    return {"text": text, "pages": len(pages)}


def table(path: Path) -> dict:
    """The first sheet that holds a table, with cell values as stored rather than as shown."""
    if path.suffix.lower() == ".csv":
        sheets = [("", _csv_rows(path))]
    else:
        _check_zip(path)
        sheets = [
            (sheet.title, ([_raw(v) for v in row] for row in sheet.iter_rows(values_only=True)))
            for sheet in _open_xlsx(path).worksheets
        ]
    for name, cells in sheets:
        headers: list[str] = []
        rows: list[list] = []
        for number, row in enumerate(cells, 1):
            if number > MAX_ROWS:
                raise ExtractError("too_many_rows")
            filled = [c for c in row if c not in (None, "")]
            if headers and filled:
                rows.append([number, *row])
            elif not headers and len(filled) > 1:
                headers = [_label(c) for c in row]
        if rows:
            # Columns with values but no title are kept, empty ones at the end are not.
            width = max(
                i for r in [headers, *(r[1:] for r in rows)]
                for i, c in enumerate(r, 1) if c not in (None, "")
            )
            return {
                "sheet": name, "sheet_count": len(sheets),
                "headers": [h or f"Cột {i}" for i, h in enumerate(_fit(headers, width), 1)],
                "rows": [_fit(r, width + 1) for r in rows],
            }
    raise ExtractError("no_table_found")


def _fit(row: list, width: int) -> list:
    return (row + [None] * width)[:width]


def _raw(value: object) -> object:
    if hasattr(value, "strftime"):
        # A time without a date is only text here.
        return {"d": f"{value:%Y-%m-%d}"} if hasattr(value, "year") else str(value)
    if isinstance(value, bool) or not isinstance(value, int | float | None):
        return str(value).strip()
    return value


def _label(value: object) -> str:
    if isinstance(value, dict):
        value = "/".join(reversed(value["d"].split("-")))
    return "" if value is None else " ".join(str(value).split())


def _docx_lines(path: Path) -> Iterator[Line]:
    from docx import Document
    from docx.table import Table

    try:
        document = Document(str(path))
    except (KeyError, ValueError):
        raise ExtractError("unreadable_file") from None
    for block in document.iter_inner_content():
        if isinstance(block, Table):
            rows = [[c.text.strip().replace("\n", " ") for c in r.cells] for r in block.rows]
            for row in _with_headers(rows):
                yield Line(row)
        elif text := block.text.strip():
            styled = (block.style.name or "").startswith(("Heading", "Title"))
            yield Line(text, heading=styled or bool(HEADING.match(text)))


def _open_xlsx(path: Path):
    from openpyxl import load_workbook

    try:
        return load_workbook(path, read_only=True, data_only=True)
    except (KeyError, ValueError):
        raise ExtractError("unreadable_file") from None


def _xlsx_sheets(path: Path) -> Iterator[tuple[str, Iterator[list[str]]]]:
    for sheet in _open_xlsx(path).worksheets:
        yield sheet.title, (
            [_cell(c.value, c.number_format or "") for c in row] for row in sheet.iter_rows()
        )


def _csv_rows(path: Path) -> Iterator[list[str]]:
    text = path.read_text(encoding="utf-8-sig", errors="replace")
    try:
        dialect = csv.Sniffer().sniff(text[:4000], ",;\t")
    except csv.Error:
        dialect = csv.excel
    yield from csv.reader(text.splitlines(), dialect)


def _cell(value: object, number_format: str) -> str:
    """Shows a value the way the sheet does, so amounts and codes stay distinguishable."""
    if value is None:
        return ""
    if hasattr(value, "strftime"):
        return value.strftime("%d/%m/%Y")
    if isinstance(value, int | float) and "%" in number_format:
        return f"{value * 100:g}%"
    if isinstance(value, float) and value.is_integer():
        value = int(value)
    if isinstance(value, int) and "#,##" in number_format:
        return f"{value:,}".replace(",", ".")
    return str(value).strip()


def _pairs(headers: list[str], row: list[str]) -> str:
    return "; ".join(
        f"{h}: {v}" if h else v
        for h, v in zip([*headers, *[""] * len(row)], row, strict=False) if v
    )


def _with_headers(rows: list[list[str]]) -> list[str]:
    return [t for r in rows[1:] if (t := _pairs(rows[0], r))] or [_pairs([], r) for r in rows]


def _sheet_chunks(sheets: Iterable[tuple[str, Iterable[list[str]]]]) -> Iterator[Chunk]:
    for name, rows in sheets:
        yield from _table_chunks(name, rows)


def _table_chunks(sheet: str, rows: Iterable[list[str]]) -> Iterator[Chunk]:
    """Repeats the column names on every row, so no chunk loses its header."""
    headers: list[str] | None = None
    lines: list[str] = []
    first = last = 0

    def chunk() -> Chunk:
        where = f"dòng {first}–{last}" if last > first else f"dòng {first}"
        return Chunk(f"trang tính {sheet}, {where}" if sheet else where, "\n".join(lines))

    for number, row in enumerate(rows, 1):
        if number > MAX_ROWS:
            raise ExtractError("too_many_rows")
        if headers is None:
            filled = sum(1 for v in row if v)
            # A title above the table has one cell; the header row has several.
            if filled > 1:
                headers = row
            elif filled:
                lines, first, last = [*lines, _pairs([], row)], first or number, number
            continue
        for text in _split_long(_pairs(headers, row)):
            if lines and sum(map(len, lines)) + len(text) > TABLE_CHUNK_CHARS:
                yield chunk()
                lines, first = [], 0
            lines, first, last = [*lines, text], first or number, number
    if lines:
        yield chunk()


def _split_long(text: str) -> Iterator[str]:
    while len(text) > CHUNK_CHARS:
        cut = max(text.rfind(". ", 0, CHUNK_CHARS) + 1, 0) or text.rfind(" ", 0, CHUNK_CHARS)
        cut = cut if cut > 0 else CHUNK_CHARS
        yield text[:cut].strip()
        text = text[cut:].strip()
    if text:
        yield text


def _text_chunks(lines: Iterable[Line]) -> Iterator[Chunk]:
    """Starts a new chunk at each heading, and repeats the heading when a section is split."""
    heading = ""
    current: list[str] = []
    location = ""
    has_body = False

    for line in lines:
        if line.heading:
            if has_body:
                yield Chunk(location, "\n".join(current))
                current, location, has_body = [], "", False
            text = line.text.lstrip("# ")
            heading = text[:HEADING_CHARS]
            location = line.location or heading
            # "Điều 5. Nhân viên được nghỉ 12 ngày." is a title and the whole clause.
            if len(text) <= HEADING_CHARS and not text.endswith((".", ";")):
                current.append(text)
                continue
            line = Line(text, line.location)
        for part in _split_long(line.text):
            if has_body and sum(map(len, current)) + len(part) > CHUNK_CHARS:
                yield Chunk(location, "\n".join(current))
                current, location = [heading] if heading else [], ""
            current.append(part)
            location = location or line.location or heading or "đầu tài liệu"
            has_body = True
    if current:
        yield Chunk(location, "\n".join(current))


def main() -> None:
    import resource

    limit = 1536 * 1024 * 1024
    resource.setrlimit(resource.RLIMIT_AS, (limit, limit))
    try:
        path, mode = Path(sys.argv[1]), sys.argv[2]
        if mode == "chunks":
            result = {"chunks": [asdict(c) for c in extract(path)]}
        else:
            result = {"invoice": invoice, "table": table}[mode](path)
    except ExtractError as e:
        result = {"error": str(e)}
    json.dump(result, sys.stdout)


if __name__ == "__main__":
    main()
