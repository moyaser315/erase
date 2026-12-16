import json
import logging
from collections.abc import Iterable
from pathlib import Path
from typing import Any

from pydantic import ValidationError

from erase_proto.errors import AppError, ErrorCode
from erase_proto.repositories.private_files import PrivateFiles
from erase_proto.schemas.review import MAX_PROJECT_BYTES, ReviewState

logger = logging.getLogger(__name__)

_FNV_OFFSET = 0xCBF29CE484222325
_FNV_PRIME = 0x100000001B3
_FNV_MASK = 0xFFFFFFFFFFFFFFFF
# Records written with their keys in this order: numbers by value, post ids by number, names by code point.
_BY_NUMBER = ("merges", "renames", "category_marks")
_BY_POST_ID = ("post_marks", "labels")


class ProjectRepository:
    """The project file: review state as JSON, readable by the owner only."""

    @staticmethod
    def fingerprint(post_ids: Iterable[str]) -> str:
        """Hash of an archive's post ids (FNV-1a 64-bit over the sorted ids), the same as the TypeScript core's."""
        h = _FNV_OFFSET
        for pid in sorted(post_ids, key=lambda p: (len(p), p)):
            for byte in pid.encode("ascii"):
                h = ((h ^ byte) * _FNV_PRIME) & _FNV_MASK
            h = ((h ^ 0x0A) * _FNV_PRIME) & _FNV_MASK
        return f"{h:016x}"

    @staticmethod
    def dumps(state: ReviewState) -> str:
        """The project file text, byte for byte what the TypeScript core writes for the same state."""
        doc: dict[str, Any] = state.model_dump(mode="json")
        for name in _BY_NUMBER:
            doc[name] = dict(sorted(doc[name].items(), key=lambda kv: int(kv[0])))
        for name in _BY_POST_ID:
            doc[name] = dict(sorted(doc[name].items(), key=lambda kv: (len(kv[0]), kv[0])))
        doc["llm_category_marks"] = dict(sorted(doc["llm_category_marks"].items()))
        doc["relevance_marks"] = dict(sorted(doc["relevance_marks"].items()))
        return _write(doc, 0) + "\n"

    @staticmethod
    def save(state: ReviewState, path: Path, folder: Path, overwrite: bool = False) -> Path:
        """Write the state to a .json file directly in `folder`, the app's own project folder. An existing file there
        that is not a project file is only replaced with overwrite."""
        path = path.expanduser()
        if path.suffix.lower() != ".json" or path.resolve().parent != folder.expanduser().resolve():
            raise AppError(ErrorCode.PROJECT_PATH_INVALID)
        if path.exists() and not overwrite and not ProjectRepository._is_project(path):
            raise AppError(ErrorCode.PROJECT_OVERWRITE_UNCONFIRMED)
        try:
            # Edits in memory are not validated as they are made; a file the next load would refuse is never written.
            text = ProjectRepository.dumps(ReviewState.model_validate(state.model_dump()))
        except ValidationError:
            logger.exception("The review state is not a valid project")
            raise AppError(ErrorCode.PROJECT_FILE_INVALID) from None
        try:
            return PrivateFiles.write_text(path, text)
        except OSError:
            logger.exception("Could not write the project file")
            raise AppError(ErrorCode.PROJECT_PATH_INVALID) from None

    @staticmethod
    def load_if_exists(path: Path) -> ReviewState | None:
        """The saved state, or None when there is no project file."""
        return ProjectRepository.load(path) if path.is_file() else None

    @staticmethod
    def load(path: Path) -> ReviewState:
        """Read a saved state, version 1 or 2."""
        try:
            return ProjectRepository._read(path.expanduser())
        except (OSError, UnicodeDecodeError, ValidationError):
            logger.exception("Could not read the project file")
            raise AppError(ErrorCode.PROJECT_FILE_INVALID) from None

    @staticmethod
    def _read(path: Path) -> ReviewState:
        if path.stat().st_size > MAX_PROJECT_BYTES:
            raise OSError("project file too large")
        return ReviewState.model_validate_json(path.read_text(encoding="utf-8"), context={"file": True})

    @staticmethod
    def _is_project(path: Path) -> bool:
        try:
            ProjectRepository._read(path)
        except (OSError, UnicodeDecodeError, ValidationError):
            logger.info("The file at the project path is not a project file")
            return False
        return True


def _write(value: Any, level: int) -> str:
    """JSON with 2-space indent, UTF-8 text and whole floats without a decimal point, like JavaScript's."""
    pad, end = "  " * (level + 1), "  " * level
    if isinstance(value, dict):
        if not value:
            return "{}"
        items = [f"{pad}{json.dumps(k, ensure_ascii=False)}: {_write(v, level + 1)}" for k, v in value.items()]
        return "{\n" + ",\n".join(items) + "\n" + end + "}"
    if isinstance(value, list):
        if not value:
            return "[]"
        return "[\n" + ",\n".join(pad + _write(v, level + 1) for v in value) + "\n" + end + "]"
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return json.dumps(value, ensure_ascii=False)
