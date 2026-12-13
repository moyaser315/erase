import logging
import os
from pathlib import Path

from pydantic import ValidationError

from erase_proto.repositories.private_files import PrivateFiles
from erase_proto.schemas.categories import CachedLabel, PostLabel

logger = logging.getLogger(__name__)


class ClassificationRepository:
    """Model labels cached on disk as JSON Lines, keyed by request hash, so a rerun only sends new posts.
    Lines are appended as batches finish; a line cut short by a crash is skipped on load."""

    def __init__(self, cache_dir: Path) -> None:
        self.path = cache_dir / "llm-labels.jsonl"
        self._data: dict[str, PostLabel] = {}
        if not self.path.is_file():
            return
        skipped = 0
        with self.path.open(encoding="utf-8") as f:
            for line in f:
                try:
                    entry = CachedLabel.model_validate_json(line)
                except ValidationError:
                    skipped += 1
                    continue
                self._data[entry.key] = entry.label
        if skipped:
            logger.warning(f"Skipped {skipped} unreadable lines in the classification cache")

    def get(self, key: str) -> PostLabel | None:
        """A copy of the cached label for a request key."""
        label = self._data.get(key)
        return label.model_copy(deep=True) if label is not None else None

    def put(self, labels: dict[str, PostLabel]) -> None:
        """Remember labels by key and append them to the file, which only the owner can read."""
        if not labels:
            return
        with os.fdopen(PrivateFiles.open_append(self.path), "a", encoding="utf-8") as f:
            for key, label in labels.items():
                f.write(CachedLabel(key=key, label=label).model_dump_json() + "\n")
        self._data.update(labels)
