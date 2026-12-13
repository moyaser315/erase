import threading
import time
from typing import Protocol


class Clock(Protocol):
    """Wall-clock time and interruptible waits. Deletion pacing goes through one, so tests can prove the spacing."""

    def now(self) -> float:
        """Seconds since the epoch (X's rate limit reset header uses the same scale)."""
        ...

    def wait(self, seconds: float, stop: threading.Event) -> bool:
        """Wait up to `seconds`; return True when `stop` is set."""
        ...


class SystemClock:
    """The real clock."""

    def now(self) -> float:
        """Seconds since the epoch."""
        return time.time()

    def wait(self, seconds: float, stop: threading.Event) -> bool:
        """Sleep, waking at once when `stop` is set."""
        return stop.wait(max(0.0, seconds))
