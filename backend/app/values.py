"""Reads amounts and dates the way they are written in Vietnam."""
import re
from datetime import date
from decimal import Decimal

CURRENCY = re.compile(r"(vnđ|vnd|đồng|đ|₫)\.?$", re.IGNORECASE)
PLAIN = re.compile(r"\d+")
GROUPED = re.compile(r"\d{1,3}(?:([.,])\d{3})(?:\1\d{3})*")
MIXED = re.compile(r"(\d{1,3}(?:\.\d{3})+),(\d+)|(\d{1,3}(?:,\d{3})+)\.(\d+)")
DECIMAL = re.compile(r"(\d+)[.,](\d+)")
DATES = (
    re.compile(r"\b(?P<d>\d{1,2})[/.-](?P<m>\d{1,2})[/.-](?P<y>\d{4})\b"),
    re.compile(r"\b(?P<y>\d{4})-(?P<m>\d{1,2})-(?P<d>\d{1,2})\b"),
    re.compile(
        r"\bngày\D{0,12}(?P<d>\d{1,2})\s*tháng\D{0,12}(?P<m>\d{1,2})\s*năm\D{0,12}(?P<y>\d{4})\b",
        re.IGNORECASE,
    ),
)


def parse_amount(text: str) -> Decimal | None:
    """None when the text is not clearly one amount, codes with leading zeros included."""
    text = CURRENCY.sub("", text.strip()).strip()
    negative = text.startswith("-") or (text.startswith("(") and text.endswith(")"))
    text = re.sub(r"\s", "", text.strip("-()"))
    if PLAIN.fullmatch(text):
        value = text if text == "0" or not text.startswith("0") else None
    elif GROUPED.fullmatch(text) and not text.startswith("0"):
        value = re.sub(r"[.,]", "", text)
    elif m := MIXED.fullmatch(text):
        value = re.sub(r"[.,]", "", m[1] or m[3]) + "." + (m[2] or m[4])
    elif m := DECIMAL.fullmatch(text):
        value = f"{m[1]}.{m[2]}"
    else:
        value = None
    if value is None or len(value) > 18:
        return None
    return -Decimal(value) if negative else Decimal(value)


def find_dates(text: str) -> list[date]:
    found = []
    for pattern in DATES:
        for m in pattern.finditer(text):
            try:
                found.append(date(int(m["y"]), int(m["m"]), int(m["d"])))
            except ValueError:
                continue
    return found


def parse_date(text: str) -> date | None:
    dates = find_dates(text)
    return dates[0] if len(dates) == 1 and len(text.strip()) <= 40 else None


def show_amount(value: Decimal | int | float) -> str:
    text = f"{Decimal(str(value)):,.2f}".replace(",", " ").replace(".", ",").replace(" ", ".")
    return text.removesuffix(",00")


def plain_number(value: Decimal) -> int | float:
    """For JSON. Whole amounts stay exact."""
    return int(value) if value == value.to_integral_value() else float(value)
