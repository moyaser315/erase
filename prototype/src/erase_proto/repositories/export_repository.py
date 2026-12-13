import os
from collections.abc import Iterable, Mapping
from pathlib import Path

from erase_proto.errors import AppError, ErrorCode
from erase_proto.repositories.private_files import FILE_MODE


class ExportRepository:
    """Writes exported files. An existing file is replaced only when the caller says so (after asking the user)."""

    @staticmethod
    def write_text(path: Path, text: str, overwrite: bool = False) -> Path:
        """Write UTF-8 text, creating the folder."""
        return ExportRepository.write_bytes(path, text.encode("utf-8"), overwrite)

    @staticmethod
    def write_bytes(path: Path, data: bytes, overwrite: bool = False) -> Path:
        """Write bytes as 0600, creating the folder. EXPORT_FILE_EXISTS when the file exists and overwrite is off."""
        if not overwrite and (path.exists() or path.is_symlink()):
            raise AppError(ErrorCode.EXPORT_FILE_EXISTS)
        path.parent.mkdir(parents=True, exist_ok=True)
        if overwrite and not path.is_dir():
            # Replace a link instead of writing through it.
            path.unlink(missing_ok=True)
        try:
            fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, FILE_MODE)
        except FileExistsError:
            raise AppError(ErrorCode.EXPORT_FILE_EXISTS) from None
        with os.fdopen(fd, "wb") as f:
            f.write(data)
        return path

    @staticmethod
    def write_files(files: Mapping[Path, bytes], overwrite: bool = False) -> list[Path]:
        """Write several files; when one exists and overwrite is off, nothing is written (EXPORT_FILE_EXISTS)."""
        if not overwrite and ExportRepository.existing(files):
            raise AppError(ErrorCode.EXPORT_FILE_EXISTS)
        return [ExportRepository.write_bytes(path, data, overwrite) for path, data in files.items()]

    @staticmethod
    def existing(paths: Iterable[Path]) -> list[Path]:
        """The paths that already exist, for a confirm before replacing them."""
        return [p for p in paths if p.exists() or p.is_symlink()]

    @staticmethod
    def filtered_archive_path(folder: Path) -> Path:
        """<folder>/data/tweets.js, a folder other tools can read as an archive."""
        return folder / "data" / "tweets.js"

    @staticmethod
    def write_filtered_archive(folder: Path, content: str, overwrite: bool = False) -> Path:
        """Write <folder>/data/tweets.js."""
        return ExportRepository.write_text(ExportRepository.filtered_archive_path(folder), content, overwrite)
