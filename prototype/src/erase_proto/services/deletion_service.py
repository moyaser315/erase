import hashlib
import logging
import math
from collections.abc import Callable, Sequence
from datetime import UTC, datetime
from functools import partial
from pathlib import Path

from erase_proto.clients.x_browser_client import XBrowserClient
from erase_proto.clients.x_client import XClient
from erase_proto.clock import Clock
from erase_proto.enums.deletion import DeletionMethod, QueueState, RequestKind, StepOutcome
from erase_proto.enums.post import PostKind
from erase_proto.errors import AppError, ErrorCode
from erase_proto.repositories.archive_repository import ArchiveRepository
from erase_proto.repositories.backup_repository import BackupRepository
from erase_proto.repositories.deletion_queue_repository import DeletionQueueRepository
from erase_proto.schemas.archive import Archive, Post
from erase_proto.schemas.deletion import (
    DeletionCounts,
    DeletionEstimate,
    DeletionPlan,
    DeletionStatus,
    FailedPost,
    PlannedStep,
    PreparedRun,
    QueueEntry,
    RequestRecord,
)
from erase_proto.schemas.export import Selection
from erase_proto.schemas.settings import BrowserDeletionSettings, UploadSettings, XApiSettings
from erase_proto.services.deletion_backends import ApiDeletionBackend, BrowserDeletionBackend, DeletionBackend
from erase_proto.services.deletion_pacer import ApiPacer, BrowserPacer, Pacer
from erase_proto.services.deletion_runner import DeletionRunner
from erase_proto.services.export_service import ExportService

logger = logging.getLogger(__name__)

_FINISHED = {QueueState.DONE, QueueState.GONE}


class DeletionService:
    """Rules of deleting posts from X: what a run does, what it costs, the safety checks, the backup, the runner."""

    @staticmethod
    def confirmation_phrase(n: int) -> str:
        """The phrase a real run needs typed."""
        return f"delete {n} posts"

    @staticmethod
    def selection_hash(selection: Selection) -> str:
        """Fingerprint of the account and the selected ids, taken when the phrase is typed and checked at start."""
        ids = ",".join(sorted(item.id for item in selection.items))
        return hashlib.sha256(f"{selection.account_id}\n{ids}".encode()).hexdigest()

    @staticmethod
    def check_selection(selection: Selection, archive: Archive) -> None:
        """The selection must be for this archive's account and name only posts in it, with the archive's kinds."""
        known = set(archive.by_id) | {p.id for p in archive.deleted}
        if not archive.account_id or selection.account_id != archive.account_id:
            raise AppError(ErrorCode.SELECTION_MISMATCH)
        if any(item.id not in known for item in selection.items):
            raise AppError(ErrorCode.SELECTION_MISMATCH)
        if any(item.id in archive.by_id and item.kind != archive.by_id[item.id].kind for item in selection.items):
            raise AppError(ErrorCode.SELECTION_MISMATCH)

    @staticmethod
    def counts(selection: Selection, archive: Archive, entries: Sequence[QueueEntry]) -> DeletionCounts:
        """What the next run has to do, given the queue left by earlier runs."""
        todo, skipped, finished = _split(selection, archive, entries)
        return DeletionCounts(
            posts=sum(1 for post, _ in todo if post.kind == PostKind.POST),
            replies=sum(1 for post, _ in todo if post.kind == PostKind.REPLY),
            reposts=sum(1 for post, _ in todo if post.kind == PostKind.REPOST),
            reposts_to_look_up=sum(1 for post, e in todo if post.kind == PostKind.REPOST and _needs_lookup(e)),
            skipped_deleted=skipped,
            already_finished=finished,
        )

    @staticmethod
    def estimate(
        counts: DeletionCounts, method: DeletionMethod, x_api: XApiSettings, browser: BrowserDeletionSettings
    ) -> DeletionEstimate:
        """Requests, cost and time. API time follows the per-endpoint limits; browser time follows the pacing."""
        if method == DeletionMethod.BROWSER:
            actions = counts.total + 1 if counts.total else 0
            return DeletionEstimate(
                method=method,
                counts=counts,
                requests={RequestKind.BROWSER_ACTION: actions},
                unit_prices={RequestKind.BROWSER_ACTION: 0.0},
                cost_low_usd=0.0,
                cost_high_usd=0.0,
                prices_verified=None,
                pricing_url=None,
                duration_s=_browser_duration(actions, browser),
            )
        requests = {
            RequestKind.ME: 1 if counts.total else 0,
            RequestKind.DELETE_POST: counts.posts + counts.replies,
            RequestKind.LOOKUP_REPOSTS: math.ceil(counts.reposts_to_look_up / x_api.lookup_batch_size),
            RequestKind.UNREPOST: counts.reposts,
        }
        prices = {
            RequestKind.ME: x_api.me_usd,
            RequestKind.DELETE_POST: x_api.delete_usd,
            RequestKind.LOOKUP_REPOSTS: x_api.lookup_usd_per_post,
            RequestKind.UNREPOST: x_api.unrepost_usd,
        }
        low = sum(prices[k] * n for k, n in requests.items() if k != RequestKind.LOOKUP_REPOSTS)
        return DeletionEstimate(
            method=method,
            counts=counts,
            requests=requests,
            unit_prices=prices,
            cost_low_usd=round(low, 6),
            cost_high_usd=round(low + x_api.lookup_usd_per_post * counts.reposts_to_look_up, 6),
            prices_verified=x_api.prices_verified,
            pricing_url=x_api.pricing_url,
            # Each endpoint has its own window and the runner interleaves them, so the busiest endpoint sets the time.
            duration_s=max(0, max(requests.values()) - 1) * x_api.min_interval_s,
        )

    @staticmethod
    def plan(
        selection: Selection,
        archive: Archive,
        entries: Sequence[QueueEntry],
        method: DeletionMethod,
        x_api: XApiSettings,
        browser: BrowserDeletionSettings,
    ) -> DeletionPlan:
        """Dry run: the estimate and, in order, each post with its text and the steps a real run would take. Writes
        and sends nothing."""
        counts = DeletionService.counts(selection, archive, entries)
        todo, _, _ = _split(selection, archive, entries)
        steps = [
            PlannedStep(
                id=post.id, kind=post.kind, text=post.text, action=_action(post, e, method, archive.username, browser)
            )
            for post, e in todo
        ]
        return DeletionPlan(estimate=DeletionService.estimate(counts, method, x_api, browser), steps=steps)

    @staticmethod
    def prepare_run(
        selection: Selection,
        archive: Archive,
        queue: DeletionQueueRepository,
        method: DeletionMethod,
        execute: bool,
        typed_phrase: str,
        confirmed_selection: str,
        risk_accepted: bool,
        backup_root: Path,
        upload: UploadSettings,
    ) -> PreparedRun:
        """The safety checks of a real run, then the account's run lock, the backup and the queue. Nothing is sent.

        `confirmed_selection` is selection_hash() of the selection the phrase was typed for. On success the queue
        keeps the run lock for the runner, which releases it when the run ends; on failure it is released here.
        """
        if not execute:
            raise AppError(ErrorCode.DELETION_EXECUTE_REQUIRED)
        if method == DeletionMethod.BROWSER and not risk_accepted:
            raise AppError(ErrorCode.DELETION_RISK_NOT_ACCEPTED)
        DeletionService.check_selection(selection, archive)
        taken = queue.lock()
        try:
            return _prepare(selection, archive, queue, method, typed_phrase, confirmed_selection, backup_root, upload)
        except BaseException:
            if taken:
                queue.unlock()
            raise

    @staticmethod
    def api_runner(
        client: XClient,
        queue: DeletionQueueRepository,
        selection: Selection,
        archive: Archive,
        clock: Clock,
        x_api: XApiSettings,
    ) -> DeletionRunner:
        """A runner that deletes through the X API, paced from the account's request log."""
        backend = ApiDeletionBackend(client, x_api.lookup_batch_size, archive)
        return _runner(
            backend, partial(ApiPacer, x_api), queue, selection, archive, clock, x_api.max_consecutive_errors
        )

    @staticmethod
    def browser_runner(
        client: XBrowserClient,
        queue: DeletionQueueRepository,
        selection: Selection,
        archive: Archive,
        clock: Clock,
        browser: BrowserDeletionSettings,
        pause: Callable[[float, float], float],
    ) -> DeletionRunner:
        """A runner that deletes on the X website, paced from the account's request log. `pause` draws the random
        pauses."""
        backend = BrowserDeletionBackend(client, archive)

        def new_pacer(history: list[RequestRecord]) -> Pacer:
            return BrowserPacer(browser, history, pause)

        return _runner(backend, new_pacer, queue, selection, archive, clock, browser.max_consecutive_errors)

    @staticmethod
    def status(
        selection: Selection,
        archive: Archive,
        queue: DeletionQueueRepository,
        method: DeletionMethod,
        x_api: XApiSettings,
        browser: BrowserDeletionSettings,
    ) -> DeletionStatus:
        """Done, gone, failed and remaining for the selection, approximate spend so far, time left."""
        entries = queue.entries()
        states = {e.id: e for e in entries}
        counts = dict.fromkeys(QueueState, 0)
        failed = []
        for item in selection.items:
            post = archive.by_id.get(item.id)
            if post is None:
                continue
            entry = states.get(item.id)
            counts[entry.state if entry else QueueState.PENDING] += 1
            if entry is not None and entry.state == QueueState.FAILED:
                failed.append(FailedPost(id=post.id, kind=post.kind, text=post.text, error=entry.error))
        left = DeletionService.estimate(DeletionService.counts(selection, archive, entries), method, x_api, browser)
        return DeletionStatus(
            counts=counts,
            spent_usd=round(DeletionService.spent_usd(queue.requests(), x_api), 6),
            time_left_s=left.duration_s,
            failed=failed,
        )

    @staticmethod
    def spent_usd(records: Sequence[RequestRecord], x_api: XApiSettings) -> float:
        """Approximate cost of the successful API requests in the log. Browser actions cost nothing."""
        prices = {
            RequestKind.ME: x_api.me_usd,
            RequestKind.DELETE_POST: x_api.delete_usd,
            RequestKind.UNREPOST: x_api.unrepost_usd,
        }
        total = 0.0
        for r in records:
            if r.outcome != StepOutcome.OK:
                continue
            if r.kind == RequestKind.LOOKUP_REPOSTS:
                total += r.billed_items * x_api.lookup_usd_per_post
            else:
                total += prices.get(r.kind, 0.0)
        return total

    @staticmethod
    def retry_failed(selection: Selection, queue: DeletionQueueRepository) -> int:
        """Put the selection's failed posts back to pending; returns how many. Refused while a run holds the lock."""
        selected = {item.id for item in selection.items}
        with queue.locked():
            failed = [e for e in queue.entries() if e.state == QueueState.FAILED and e.id in selected]
            for entry in failed:
                queue.save(entry.model_copy(update={"state": QueueState.PENDING, "error": None}))
        return len(failed)


def _prepare(
    selection: Selection,
    archive: Archive,
    queue: DeletionQueueRepository,
    method: DeletionMethod,
    typed_phrase: str,
    confirmed_selection: str,
    backup_root: Path,
    upload: UploadSettings,
) -> PreparedRun:
    """The phrase against the queue as the lock holder sees it and the selection it was typed for, then the backup,
    then the queue."""
    counts = DeletionService.counts(selection, archive, queue.entries())
    if counts.total == 0:
        raise AppError(ErrorCode.DELETION_NOTHING_TO_DO)
    if typed_phrase.strip() != DeletionService.confirmation_phrase(counts.total):
        raise AppError(ErrorCode.DELETION_NOT_CONFIRMED)
    if confirmed_selection != DeletionService.selection_hash(selection):
        raise AppError(ErrorCode.DELETION_SELECTION_CHANGED)
    live = [item.id for item in selection.items if item.id in archive.by_id]
    stamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%S%fZ")
    backup_dir = BackupRepository.write(
        backup_root / f"backup-{stamp}",
        ExportService.filtered_archive(archive, live),
        ArchiveRepository.read_tweet_files(archive.source, upload),
    )
    queue.add(live)
    logger.info(f"Prepared a {method.value} run for {counts.total} posts; backup written")
    return PreparedRun(backup_dir=backup_dir, pending=counts.total)


def _split(
    selection: Selection, archive: Archive, entries: Sequence[QueueEntry]
) -> tuple[list[tuple[Post, QueueEntry | None]], int, int]:
    """Selected posts still to do (the archive's post with its queue entry), how many are already in
    deleted-tweets.js, how many earlier runs finished. Failed entries wait for an explicit retry."""
    states = {e.id: e for e in entries}
    todo: list[tuple[Post, QueueEntry | None]] = []
    skipped = finished = 0
    for item in selection.items:
        entry = states.get(item.id)
        post = archive.by_id.get(item.id)
        if post is None:
            skipped += 1
        elif entry is not None and entry.state in _FINISHED:
            finished += 1
        elif entry is None or entry.state == QueueState.PENDING:
            todo.append((post, entry))
    return todo, skipped, finished


def _needs_lookup(entry: QueueEntry | None) -> bool:
    return entry is None or (entry.source_id is None and not entry.looked_up)


def _action(
    post: Post, entry: QueueEntry | None, method: DeletionMethod, handle: str, browser: BrowserDeletionSettings
) -> str:
    if method == DeletionMethod.BROWSER:
        url = f"{browser.site_url}/{handle}/status/{post.id}"
        if post.kind == PostKind.REPOST:
            return f"open {url}, Undo repost, confirm, reload to verify"
        return f"open {url}, More, Delete, confirm, reload to verify"
    if post.kind != PostKind.REPOST:
        return f"DELETE /2/tweets/{post.id}"
    source = entry.source_id if entry is not None and entry.source_id else "<source id>"
    unrepost = f"DELETE /2/users/<your id>/retweets/{source}"
    return f"GET /2/tweets?ids={post.id} (batched), then {unrepost}" if _needs_lookup(entry) else unrepost


def _browser_duration(actions: int, browser: BrowserDeletionSettings) -> float:
    """Start time of the last action when every pause is the average one; the caps are applied exactly."""
    pacer = BrowserPacer(browser, [], lambda low, high: (low + high) / 2)
    at = 0.0
    for _ in range(actions):
        at = max(at, pacer.ready_at(RequestKind.BROWSER_ACTION))
        pacer.record(RequestRecord(at=at, kind=RequestKind.BROWSER_ACTION, outcome=StepOutcome.OK))
    return at


def _runner(
    backend: DeletionBackend,
    new_pacer: Callable[[list[RequestRecord]], Pacer],
    queue: DeletionQueueRepository,
    selection: Selection,
    archive: Archive,
    clock: Clock,
    max_consecutive_errors: int,
) -> DeletionRunner:
    if archive.account is None:
        raise AppError(ErrorCode.SELECTION_MISMATCH)
    selected = [item.id for item in selection.items if item.id in archive.by_id]
    return DeletionRunner(backend, new_pacer, queue, selected, archive.account, clock, max_consecutive_errors)
