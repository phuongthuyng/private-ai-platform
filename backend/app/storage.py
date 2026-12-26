"""Original files, stored by document id and content hash."""
import hashlib
from pathlib import Path

from .config import settings

SIGNATURES = {
    ".pdf": b"%PDF-", ".docx": b"PK\x03\x04", ".xlsx": b"PK\x03\x04",
    ".txt": b"", ".md": b"", ".csv": b"",
}


def is_supported(name: str, head: bytes) -> bool:
    signature = SIGNATURES.get(Path(name).suffix.lower())
    return signature is not None and head.startswith(signature)


def file_path(document_id: int, sha256: str, name: str) -> Path:
    return Path(settings.documents_dir) / str(document_id) / (sha256 + Path(name).suffix.lower())


def save(document_id: int, sha256: str, name: str, data: bytes) -> None:
    path = file_path(document_id, sha256, name)
    path.parent.mkdir(parents=True, exist_ok=True)
    partial = path.with_suffix(".partial")
    partial.write_bytes(data)
    partial.replace(path)


def keep_only(document_id: int, sha256: str | None = None) -> None:
    """Deletes stored versions of a document except the given one."""
    folder = Path(settings.documents_dir) / str(document_id)
    if not folder.is_dir():
        return
    for file in folder.iterdir():
        if sha256 is None or not file.name.startswith(sha256):
            file.unlink(missing_ok=True)
    if sha256 is None:
        folder.rmdir()


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()
