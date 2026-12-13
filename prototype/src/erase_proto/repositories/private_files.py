"""Folders and files that hold archive data, sessions or tokens: readable by the owner only."""

import os
from pathlib import Path

DIR_MODE = 0o700
FILE_MODE = 0o600


class PrivateFiles:
    """Create folders and write files with owner-only permissions."""

    @staticmethod
    def ensure_dir(path: Path) -> Path:
        """Create the folder and its missing parents as 0700, and tighten it if it already exists."""
        missing = [p for p in (path, *path.parents) if not p.exists()]
        path.mkdir(mode=DIR_MODE, parents=True, exist_ok=True)
        for p in missing:
            os.chmod(p, DIR_MODE)
        os.chmod(path, DIR_MODE)
        return path

    @staticmethod
    def write_bytes(path: Path, data: bytes) -> Path:
        """Write atomically as 0600: a temp file in the same folder, then rename."""
        PrivateFiles.ensure_dir(path.parent)
        tmp = path.with_name(f".{path.name}.tmp-{os.getpid()}")
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, FILE_MODE)
        try:
            with os.fdopen(fd, "wb") as f:
                f.write(data)
                f.flush()
                os.fsync(f.fileno())
            os.replace(tmp, path)
        finally:
            tmp.unlink(missing_ok=True)
        os.chmod(path, FILE_MODE)
        return path

    @staticmethod
    def write_text(path: Path, text: str) -> Path:
        """write_bytes for UTF-8 text."""
        return PrivateFiles.write_bytes(path, text.encode("utf-8"))

    @staticmethod
    def open_append(path: Path) -> int:
        """A file descriptor for appending, creating the file as 0600."""
        PrivateFiles.ensure_dir(path.parent)
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_APPEND, FILE_MODE)
        os.chmod(path, FILE_MODE)
        return fd
