from collections import deque
from collections.abc import Callable, Iterable
from typing import Protocol

from erase_proto.enums.deletion import RequestKind, StepOutcome
from erase_proto.schemas.deletion import RequestRecord
from erase_proto.schemas.settings import BrowserDeletionSettings, XApiSettings

HOUR_S = 3600.0
DAY_S = 86400.0


class Pacer(Protocol):
    """Decides the earliest time the next request of a kind may be sent. Built from the request log, so it holds
    across restarts."""

    def ready_at(self, kind: RequestKind) -> float:
        """Earliest send time for the next request of this kind, seconds since the epoch."""
        ...

    def record(self, record: RequestRecord) -> None:
        """Account for a request that was sent."""
        ...


class ApiPacer:
    """X API pacing. Requests to one endpoint are at least window/limit apart, so no window can hold more than X's
    limit. When X reports none remaining, or answers 429, the endpoint waits until the reset time (or Retry-After)
    plus a margin, never sooner. A 5xx or network error makes every endpoint back off exponentially."""

    def __init__(self, settings: XApiSettings, history: Iterable[RequestRecord]) -> None:
        self._settings = settings
        self._next: dict[RequestKind, float] = {}
        self._backoff_until = 0.0
        self._errors_in_row = 0
        for record in history:
            self.record(record)

    def ready_at(self, kind: RequestKind) -> float:
        """The endpoint's own spacing and reset waits, and any backoff."""
        return max(self._next.get(kind, 0.0), self._backoff_until)

    def record(self, record: RequestRecord) -> None:
        """Space the next request of this kind; honor rate limit headers; back off after errors."""
        s = self._settings
        ready = record.at + s.min_interval_s
        rate = record.rate
        if record.outcome == StepOutcome.RATE_LIMITED:
            if rate.retry_after_s is not None:
                until = record.at + rate.retry_after_s
            elif rate.reset_at is not None:
                until = rate.reset_at
            else:
                until = record.at + s.window_s
            ready = max(ready, until + s.reset_margin_s)
        elif rate.remaining == 0:
            until = rate.reset_at if rate.reset_at is not None else record.at + s.window_s
            ready = max(ready, until + s.reset_margin_s)
        self._next[record.kind] = max(self._next.get(record.kind, 0.0), ready)
        if record.outcome == StepOutcome.TRANSIENT_ERROR:
            self._errors_in_row += 1
            wait = min(s.backoff_base_s * 2 ** (self._errors_in_row - 1), s.backoff_max_s)
            self._backoff_until = max(self._backoff_until, record.at + wait)
        else:
            self._errors_in_row = 0


class BrowserPacer:
    """Browser pacing over all actions: a random pause between actions, a long pause after every few, and hard
    caps per hour and per 24 hours counted over a sliding window."""

    def __init__(
        self,
        settings: BrowserDeletionSettings,
        history: Iterable[RequestRecord],
        pause: Callable[[float, float], float],
    ) -> None:
        self._settings = settings
        self._pause = pause
        self._times: deque[float] = deque()
        self._next = 0.0
        self._count = 0
        for record in history:
            if record.kind == RequestKind.BROWSER_ACTION:
                self.record(record)

    def ready_at(self, kind: RequestKind) -> float:
        """After the pause, and when the last hour and day hold fewer actions than the caps."""
        s = self._settings
        ready = self._next
        if len(self._times) >= s.max_per_hour:
            ready = max(ready, self._times[-s.max_per_hour] + HOUR_S)
        if len(self._times) >= s.max_per_day:
            ready = max(ready, self._times[-s.max_per_day] + DAY_S)
        return ready

    def record(self, record: RequestRecord) -> None:
        """Remember the action and draw the pause before the next one."""
        s = self._settings
        self._times.append(record.at)
        while self._times and self._times[0] <= record.at - DAY_S:
            self._times.popleft()
        self._count += 1
        if self._count % s.long_pause_every == 0:
            pause = s.long_pause_s
        else:
            pause = self._pause(s.min_delay_s, s.max_delay_s)
        self._next = max(self._next, record.at + pause)
