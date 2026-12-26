"""Writes Excel files."""
from datetime import date
from decimal import Decimal
from io import BytesIO

from openpyxl import Workbook
from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE
from openpyxl.styles import Font
from openpyxl.utils import get_column_letter

MEDIA_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"

Cell = str | int | float | Decimal | date | None


def workbook(sheets: list[tuple[str, list[str], list[list[Cell]]]]) -> bytes:
    """Each sheet is (name, column titles, rows)."""
    book = Workbook()
    book.remove(book.active)
    for name, head, rows in sheets:
        sheet = book.create_sheet(name)
        sheet.freeze_panes = "A2"
        for r, row in enumerate([head, *rows], 1):
            for c, value in enumerate(row, 1):
                cell = sheet.cell(r, c)
                if isinstance(value, str):
                    cell.value = ILLEGAL_CHARACTERS_RE.sub("", value)
                    # Text from a file must never run as a formula.
                    cell.data_type = "s"
                else:
                    cell.value = value
                if r == 1:
                    cell.font = Font(bold=True)
                elif isinstance(value, date):
                    cell.number_format = "dd/mm/yyyy"
                elif isinstance(value, int | float | Decimal):
                    cell.number_format = "#,##0.##" if value % 1 else "#,##0"
        for c, title in enumerate(head, 1):
            longest = max([len(title), *(len(str(row[c - 1] or "")) for row in rows[:200])])
            sheet.column_dimensions[get_column_letter(c)].width = min(longest + 3, 60)
    buffer = BytesIO()
    book.save(buffer)
    return buffer.getvalue()
