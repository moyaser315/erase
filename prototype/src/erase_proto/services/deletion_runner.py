import logging
import threading
import traceback
from collections.abc import Callable, Collection
from functools import partial

from erase_proto.clock import Clock
from erase_proto.enums.deletion import QueueState, RequestKind, RunStatus, StepOutcome
from erase_proto.errors import AppError, ErrorCode
from erase_proto.repositories.deletion_queue_repository import DeletionQueueRepository
from erase_proto.schemas.archive import Account
from erase_proto.schemas.deletion import QueueEntry, RequestRecord, RunState, SignedInAccount, StepResult
from erase_proto.services.deletion_backends import DeletionBackend
from erase_proto.services.deletion_pacer import DAY_S, Pacer

logger = logging.getLogger(__name__)

_ERROR_OUTCOMES = {StepOutcome.FAILED, StepOutcome.TRANSIENT_ERROR}
# Outcomes after which the same step is tried again once the pacer allows it.
_RETRIED_OUTCOMES = {StepOutcome.RATE_LIMITED, StepOutcome.UNAUTHORIZED, StepOutcome.TRANSIENT_ERROR}


class DeletionRunner:
    """Works through the selected pending posts one request or browser action at a time.

    It holds the account's run lock for the whole run and builds its pacer from the account's request log once the
    lock is held, so the requests of every earlier run count. It first checks that the signed-in account owns the
    archive. Before each request it waits until the pacer allows
    that kind, choosing the kind that is ready soonest, so separate endpoints keep separate windows. Every request is
    logged and every result saved before the next one, so a crash or restart resumes where it stopped. Stop wakes
    any wait at once.
    """

    def __init__(
        self,
        backend: DeletionBackend,
        new_pacer: Callable[[list[RequestRecord]], Pacer],
        queue: DeletionQueueRepository,
        selected_ids: Collection[str],
        owner: Account,
        clock: Clock,
        max_consecutive_errors: int,
    ) -> None:
        self._backend = backend
        self._new_pacer = new_pacer
        self._pacer = new_pacer([])
        self._queue = queue
        self._selected = set(selected_ids)
        self._owner = owner
        self._clock = clock
        self._max_errors = max_consecutive_errors
        self._stop = threading.Event()
        self._lock = threading.Lock()
        self._state = RunState()
        self._thread: threading.Thread | None = None

    def start(self) -> None:
        """Run in a background thread. The state is running from here on, so no caller sees it idle in between."""
        self._set(RunState(status=RunStatus.RUNNING))
        self._thread = threading.Thread(target=self.run, name="deletion-runner", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        """Ask the run to stop before its next request."""
        self._stop.set()

    def join(self, timeout: float | None = None) -> bool:
        """Wait for the background thread; True when it has ended."""
        if self._thread is not None:
            self._thread.join(timeout)
            return not self._thread.is_alive()
        return True

    def state(self) -> RunState:
        """A snapshot of the run's state."""
        with self._lock:
            return self._state.model_copy()

    def run(self) -> RunState:
        """Take the run lock, check ownership, then work until the selection is done, the user stops, or a stop
        condition halts it. Any failure ends the run halted with a code and releases the lock."""
        self._set(RunState(status=RunStatus.RUNNING))
        try:
            self._queue.lock()
            self._pacer = self._new_pacer(self._queue.requests(since=self._clock.now() - DAY_S))
            final = self._work()
        except AppError as e:
            logger.warning(f"Deletion run halted: {e.code.value}")
            final = RunState(status=RunStatus.HALTED, stop_code=e.code)
        except Exception as e:  # noqa: BLE001  any bug must end the run with a code, never leave it running
            # Type and code lines only: an exception's message can hold post text, ids or tokens.
            frames = "".join(traceback.format_tb(e.__traceback__))
            logger.error(f"Deletion run halted on an unexpected {type(e).__name__}\n{frames}")
            final = RunState(status=RunStatus.HALTED, stop_code=ErrorCode.DELETION_UNEXPECTED_ERROR)
        finally:
            self._queue.unlock()
        self._set(final)
        return final

    def _work(self) -> RunState:
        owner_checked = False
        errors_in_row = 0
        while not self._stop.is_set():
            if not owner_checked:
                result = self._paced(self._backend.account_kind, self._backend.check_account)
            else:
                step = self._next_step()
                if step is None:
                    return RunState(status=RunStatus.FINISHED)
                kind, entries = step
                result = self._paced(kind, partial(self._backend.run_step, kind, entries))
            if result is None:
                break
            for update in result.updates:
                self._queue.save(update)
            if result.outcome == StepOutcome.BLOCKED:
                raise AppError(result.error or ErrorCode.X_REQUEST_REJECTED)
            if not owner_checked and result.outcome == StepOutcome.OK:
                if result.account is None or not _owns(result.account, self._owner):
                    raise AppError(ErrorCode.X_OWNER_MISMATCH)
                owner_checked = True
            elif not owner_checked and result.outcome not in _RETRIED_OUTCOMES:
                raise AppError(result.error or ErrorCode.X_REQUEST_REJECTED)
            if result.outcome in _ERROR_OUTCOMES:
                errors_in_row += 1
                if errors_in_row >= self._max_errors:
                    raise AppError(ErrorCode.DELETION_TOO_MANY_ERRORS)
            elif result.outcome in (StepOutcome.OK, StepOutcome.GONE):
                errors_in_row = 0
        return RunState(status=RunStatus.STOPPED)

    def _next_step(self) -> tuple[RequestKind, list[QueueEntry]] | None:
        """For each kind, the first pending entries it can take; then the kind the pacer allows soonest."""
        batches: dict[RequestKind, list[QueueEntry]] = {}
        first_index: dict[RequestKind, int] = {}
        for index, entry in enumerate(self._queue.entries()):
            if entry.state != QueueState.PENDING or entry.id not in self._selected:
                continue
            kind = self._backend.step_kind(entry)
            batch = batches.setdefault(kind, [])
            first_index.setdefault(kind, index)
            if len(batch) < self._backend.batch_limit(kind):
                batch.append(entry)
        if not batches:
            return None
        kind = min(batches, key=lambda k: (self._pacer.ready_at(k), first_index[k]))
        return kind, batches[kind]

    def _paced(self, kind: RequestKind, call: Callable[[], StepResult]) -> StepResult | None:
        """Wait for the pacer, send, log. None when stopped during the wait."""
        if not self._wait_until(self._pacer.ready_at(kind)):
            return None
        at = self._clock.now()
        try:
            result = call()
        except AppError:
            self._log(RequestRecord(at=at, kind=kind, outcome=StepOutcome.BLOCKED))
            raise
        self._log(
            RequestRecord(
                at=at,
                kind=kind,
                outcome=result.outcome,
                http_status=result.http_status,
                rate=result.rate,
                billed_items=result.billed_items,
            )
        )
        return result

    def _wait_until(self, ready: float) -> bool:
        while (now := self._clock.now()) < ready:
            self._set(RunState(status=RunStatus.RUNNING, waiting_until=ready))
            if self._clock.wait(ready - now, self._stop):
                return False
        self._set(RunState(status=RunStatus.RUNNING))
        return not self._stop.is_set()

    def _log(self, record: RequestRecord) -> None:
        self._queue.log_request(record)
        self._pacer.record(record)

    def _set(self, state: RunState) -> None:
        with self._lock:
            self._state = state


class DeletionRunnerRegistry:
    """The latest deletion runner of each account in this process, shared by every tab and reload of the app.
    The account's run lock decides whether a run may start; this only lets every page find the run."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._runners: dict[str, DeletionRunner] = {}

    def get(self, account_id: str) -> DeletionRunner | None:
        """The account's latest runner, or None."""
        with self._lock:
            return self._runners.get(account_id)

    def start(self, account_id: str, runner: DeletionRunner) -> None:
        """Start the runner in the background as the account's latest run."""
        with self._lock:
            self._runners[account_id] = runner
        runner.start()


def _owns(account: SignedInAccount, owner: Account) -> bool:
    """The API gives the user id, the website the handle; either must match the archive's account."""
    if account.user_id is not None:
        return account.user_id == owner.account_id
    return account.username is not None and account.username.casefold() == owner.username.casefold()
