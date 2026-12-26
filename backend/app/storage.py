"""Original files, stored by document id and content hash.

Invoices and spreadsheets use ids such as "invoices/12".
"""
import hashlib
from pathlib import Path, PureWindowsPath

from fastapi import UploadFile

from .config import settings
from .deps import api_error

SIGNATURES = {
    ".pdf": b"%PDF-", ".docx": b"PK\x03\x04", ".xlsx": b"PK\x03\x04",
    ".txt": b"", ".md": b"", ".csv": b"",
}


INVOICES = {
    ".pdf": b"%PDF-", ".jpg": b"\xff\xd8\xff", ".jpeg": b"\xff\xd8\xff", ".png": b"\x89PNG",
}
SHEETS = {k: SIGNATURES[k] for k in (".xlsx", ".csv")}


def is_supported(name: str, head: bytes, types: dict[str, bytes] = SIGNATURES) -> bool:
    signature = types.get(Path(name).suffix.lower())
    return signature is not None and head.startswith(signature)


def file_path(document_id: int | str, sha256: str, name: str) -> Path:
    return Path(settings.documents_dir) / str(document_id) / (sha256 + Path(name).suffix.lower())


def save(document_id: int | str, sha256: str, name: str, data: bytes) -> None:
    path = file_path(document_id, sha256, name)
    path.parent.mkdir(parents=True, exist_ok=True)
    partial = path.with_suffix(".partial")
    partial.write_bytes(data)
    partial.replace(path)


def keep_only(document_id: int | str, sha256: str | None = None) -> None:
    """Deletes stored versions of a document except the given one."""
    folder = Path(settings.documents_dir) / str(document_id)
    if not folder.is_dir():
        return
    for file in folder.iterdir():
        if sha256 is None or not file.name.startswith(sha256):
            file.unlink(missing_ok=True)
    if sha256 is None:
        folder.rmdir()


async def read_upload(file: UploadFile, types: dict[str, bytes]) -> tuple[str, bytes]:
    """Returns the file's name and content, or refuses it."""
    # Browsers on Windows may send a full path.
    name = PureWindowsPath(file.filename or "").name[-200:]
    limit = settings.max_upload_mb * 1024 * 1024
    data = await file.read(limit + 1)
    if len(data) > limit:
        raise api_error(413, "file_too_large", max_mb=settings.max_upload_mb)
    if not data or not is_supported(name, data[:8], types):
        raise api_error(415, "unsupported_file", supported=sorted(types))
    return name, data


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()
