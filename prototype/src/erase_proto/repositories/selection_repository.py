import logging
from pathlib import Path

from pydantic import ValidationError

from erase_proto.errors import AppError, ErrorCode
from erase_proto.schemas.export import Selection

logger = logging.getLogger(__name__)

SELECTION_VERSION = 1


class SelectionRepository:
    """Reads selection files (contracts section 8)."""

    @staticmethod
    def read(path: Path) -> Selection:
        """A version 1 selection file."""
        try:
            selection = Selection.model_validate_json(path.expanduser().read_text(encoding="utf-8"))
        except (OSError, ValidationError):
            logger.exception("Could not read the selection file")
            raise AppError(ErrorCode.SELECTION_INVALID) from None
        if selection.version != SELECTION_VERSION:
            raise AppError(ErrorCode.SELECTION_INVALID)
        return selection
