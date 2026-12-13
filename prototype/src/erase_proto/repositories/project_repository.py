import logging
from pathlib import Path

from pydantic import ValidationError

from erase_proto.errors import AppError, ErrorCode
from erase_proto.repositories.private_files import PrivateFiles
from erase_proto.schemas.review import ReviewState

logger = logging.getLogger(__name__)


class ProjectRepository:
    """The project file: review state as JSON, readable by the owner only."""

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
            return PrivateFiles.write_text(path, state.model_dump_json(indent=2) + "\n")
        except OSError:
            logger.exception("Could not write the project file")
            raise AppError(ErrorCode.PROJECT_PATH_INVALID) from None

    @staticmethod
    def load_if_exists(path: Path) -> ReviewState | None:
        """The saved state, or None when there is no project file."""
        return ProjectRepository.load(path) if path.is_file() else None

    @staticmethod
    def load(path: Path) -> ReviewState:
        """Read a saved state."""
        try:
            return ReviewState.model_validate_json(path.expanduser().read_text(encoding="utf-8"))
        except (OSError, UnicodeDecodeError, ValidationError):
            logger.exception("Could not read the project file")
            raise AppError(ErrorCode.PROJECT_FILE_INVALID) from None

    @staticmethod
    def _is_project(path: Path) -> bool:
        try:
            ReviewState.model_validate_json(path.read_text(encoding="utf-8"))
        except (OSError, UnicodeDecodeError, ValidationError):
            logger.info("The file at the project path is not a project file")
            return False
        return True
