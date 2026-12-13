import fcntl
import json
import logging
import os
from collections.abc import Iterable, Iterator
from contextlib import contextmanager
from datetime import UTC, datetime
from pathlib import Path

from pydantic import BaseModel, ValidationError

from erase_proto.errors import AppError, ErrorCode
from erase_proto.repositories.private_files import PrivateFiles
from erase_proto.schemas.deletion import QueueEntry, RequestRecord

logger = logging.getLogger(__name__)


class DeletionQueueRepository:
    """One account's deletion queue, request log and run lock, in the account's own folder (owner-only).

    Queue and log are append-only JSON Lines. Each queue line is the full latest state of one entry and the last line
    per id wins, so a crash mid-write loses at most that one update. A torn line (not JSON) is skipped and the next
    write starts on a new line; a complete line that is not a valid entry stops the load with a code.

    The run lock is an exclusive flock on a file in the folder, so one run per account holds it at a time across
    tabs, processes and the command line. The OS drops it when the process ends.
    """

    def __init__(self, folder: Path) -> None:
        self.folder = folder
        self.queue_path = folder / "queue.jsonl"
        self.requests_path = folder / "requests.jsonl"
        self.lock_path = folder / "run.lock"
        self._lock_fd: int | None = None
        self._entries = self._load()

    def lock(self) -> bool:
        """Take the run lock and reload the queue, so it holds every earlier run's writes.

        Returns False when this instance already holds it. Raises DELETION_ALREADY_RUNNING when another run does.
        """
        if self._lock_fd is not None:
            return False
        fd = PrivateFiles.open_append(self.lock_path)
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            os.close(fd)
            raise AppError(ErrorCode.DELETION_ALREADY_RUNNING) from None
        self._lock_fd = fd
        try:
            self._entries = self._load()
        except AppError:
            self.unlock()
            raise
        return True

    def unlock(self) -> None:
        """Release the run lock if this instance holds it."""
        fd, self._lock_fd = self._lock_fd, None
        if fd is not None:
            fcntl.flock(fd, fcntl.LOCK_UN)
            os.close(fd)

    @contextmanager
    def locked(self) -> Iterator[None]:
        """Hold the run lock for the block. A lock this instance already holds stays held afterwards."""
        taken = self.lock()
        try:
            yield
        finally:
            if taken:
                self.unlock()

    def entries(self) -> list[QueueEntry]:
        """Every entry in the order it was first added."""
        return list(self._entries.values())

    def add(self, post_ids: Iterable[str]) -> int:
        """Add the posts not in the queue yet as pending; returns how many were new."""
        added = 0
        for post_id in post_ids:
            if post_id in self._entries:
                continue
            self.save(QueueEntry(id=post_id))
            added += 1
        return added

    def save(self, entry: QueueEntry) -> QueueEntry:
        """Append the entry's new state, stamped with the current UTC time."""
        stamped = entry.model_copy(update={"updated_at": datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")})
        self._entries[stamped.id] = stamped
        _append_line(self.queue_path, stamped)
        return stamped

    def log_request(self, record: RequestRecord) -> None:
        """Append one request or browser action to the request log."""
        _append_line(self.requests_path, record)

    def requests(self, since: float = 0.0) -> list[RequestRecord]:
        """Logged requests sent at or after `since`, oldest first, by any run of this account."""
        return [r for r in _read_lines(self.requests_path, RequestRecord) if r.at >= since]

    def _load(self) -> dict[str, QueueEntry]:
        return {entry.id: entry for entry in _read_lines(self.queue_path, QueueEntry)}


def _read_lines[M: BaseModel](path: Path, model: type[M]) -> list[M]:
    if not path.is_file():
        return []
    out = []
    for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), start=1):
        if not line.strip():
            continue
        try:
            data = json.loads(line)
        except json.JSONDecodeError:
            logger.warning(f"Skipped unreadable line {number} of {path.name} (an interrupted write)")
            continue
        try:
            out.append(model.model_validate(data))
        except ValidationError:
            logger.warning(f"Line {number} of {path.name} is not a valid {model.__name__}")
            raise AppError(ErrorCode.DELETION_QUEUE_INVALID) from None
    return out


def _append_line(path: Path, record: BaseModel) -> None:
    prefix = b"\n" if _ends_mid_line(path) else b""
    with os.fdopen(PrivateFiles.open_append(path), "ab") as f:
        f.write(prefix + record.model_dump_json().encode("utf-8") + b"\n")
        f.flush()
        os.fsync(f.fileno())


def _ends_mid_line(path: Path) -> bool:
    """True when the file's last byte is not a newline (a write torn by a crash)."""
    if not path.is_file() or path.stat().st_size == 0:
        return False
    with path.open("rb") as f:
        f.seek(-1, os.SEEK_END)
        return f.read(1) != b"\n"
