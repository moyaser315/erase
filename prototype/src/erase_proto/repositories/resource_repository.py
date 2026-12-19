import json
import logging
from pathlib import Path
from typing import Any

from pydantic import ValidationError

from erase_proto.errors import AppError, ErrorCode
from erase_proto.schemas.resources import BuiltinTopics, NoTopicWords, SharedDefaults, WordLists

logger = logging.getLogger(__name__)


class ResourceRepository:
    """Reads the shared data files in the repo's resources/ folder. Python and TypeScript read the same files."""

    @staticmethod
    def load_shared_defaults(resources_dir: Path) -> SharedDefaults:
        """defaults.json without its note keys (those starting with _)."""
        raw = _read_json(resources_dir / "defaults.json")
        try:
            return SharedDefaults.model_validate({k: v for k, v in raw.items() if not k.startswith("_")})
        except ValidationError:
            logger.exception(f"Invalid defaults.json in {resources_dir}")
            raise AppError(ErrorCode.RESOURCES_NOT_FOUND) from None

    @staticmethod
    def load_word_lists(resources_dir: Path) -> WordLists:
        """The Arabizi word list and the English and Arabic stopwords."""
        return WordLists(
            arabizi=_read_json(resources_dir / "arabizi.json"),
            stopwords_en=_read_json(resources_dir / "stopwords-en.json"),
            stopwords_ar=_read_json(resources_dir / "stopwords-ar.json"),
        )

    @staticmethod
    def load_no_topic_words(resources_dir: Path) -> NoTopicWords:
        """Laughter patterns and bare-share words for the no-topic rule."""
        raw = _read_json(resources_dir / "no-topic.json")
        try:
            return NoTopicWords.model_validate({k: v for k, v in raw.items() if not k.startswith("_")})
        except ValidationError:
            logger.exception(f"Invalid no-topic.json in {resources_dir}")
            raise AppError(ErrorCode.RESOURCES_NOT_FOUND) from None

    @staticmethod
    def load_topics(resources_dir: Path) -> BuiltinTopics:
        """The built-in topics from topics.json."""
        raw = _read_json(resources_dir / "topics.json")
        try:
            return BuiltinTopics.model_validate({k: v for k, v in raw.items() if not k.startswith("_")})
        except ValidationError:
            logger.exception(f"Invalid topics.json in {resources_dir}")
            raise AppError(ErrorCode.RESOURCES_NOT_FOUND) from None


def _read_json(path: Path) -> Any:
    try:
        with path.open(encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        logger.exception(f"Could not read {path}")
        raise AppError(ErrorCode.RESOURCES_NOT_FOUND) from None
