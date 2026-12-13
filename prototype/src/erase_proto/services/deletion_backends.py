from typing import Protocol

from erase_proto.clients.x_browser_client import XBrowserClient
from erase_proto.clients.x_client import XClient
from erase_proto.enums.deletion import QueueState, RequestKind, StepOutcome
from erase_proto.enums.post import PostKind
from erase_proto.errors import AppError, ErrorCode
from erase_proto.schemas.archive import Archive
from erase_proto.schemas.deletion import QueueEntry, SignedInAccount, StepResult, XCallResult

_FINAL_STATES = {
    StepOutcome.OK: QueueState.DONE,
    StepOutcome.GONE: QueueState.GONE,
    StepOutcome.FAILED: QueueState.FAILED,
}


class DeletionBackend(Protocol):
    """The per-item action of a deletion method. Everything else (queue, pacing, safety) is shared."""

    account_kind: RequestKind

    def step_kind(self, entry: QueueEntry) -> RequestKind:
        """Which request the entry needs next."""
        ...

    def batch_limit(self, kind: RequestKind) -> int:
        """How many entries one request of this kind can take."""
        ...

    def check_account(self) -> StepResult:
        """Who is signed in: one paced request."""
        ...

    def run_step(self, kind: RequestKind, entries: list[QueueEntry]) -> StepResult:
        """One request or browser action for these entries."""
        ...


class ApiDeletionBackend:
    """X API: delete posts and replies by id, look reposts' sources up in batches, then undo each repost.
    Each post's kind comes from the archive."""

    account_kind = RequestKind.ME

    def __init__(self, client: XClient, lookup_batch_size: int, archive: Archive) -> None:
        self._client = client
        self._lookup_batch_size = lookup_batch_size
        self._archive = archive
        self._user_id: str | None = None
        self._refreshed = False

    def step_kind(self, entry: QueueEntry) -> RequestKind:
        """Posts and replies: delete. Reposts: lookup until the source id is known, then unrepost."""
        if _kind(self._archive, entry.id) != PostKind.REPOST:
            return RequestKind.DELETE_POST
        return RequestKind.UNREPOST if entry.source_id else RequestKind.LOOKUP_REPOSTS

    def batch_limit(self, kind: RequestKind) -> int:
        """Lookups take a batch of ids, everything else one."""
        return self._lookup_batch_size if kind == RequestKind.LOOKUP_REPOSTS else 1

    def check_account(self) -> StepResult:
        """GET /2/users/me."""
        call = self._checked(self._client.me())
        result = _step(call)
        if call.user is None:
            return result
        self._user_id = call.user.id
        return result.model_copy(update={"account": SignedInAccount(user_id=call.user.id, username=call.user.username)})

    def run_step(self, kind: RequestKind, entries: list[QueueEntry]) -> StepResult:
        """Delete, look up or unrepost."""
        if kind == RequestKind.LOOKUP_REPOSTS:
            return self._lookup(entries)
        (entry,) = entries
        if kind == RequestKind.DELETE_POST:
            call = self._checked(self._client.delete_post(entry.id))
        else:
            if self._user_id is None or entry.source_id is None:
                raise AppError(ErrorCode.X_SIGN_IN_REQUIRED)
            call = self._checked(self._client.unrepost(self._user_id, entry.source_id))
        return _step(call, _finish(entry, call.outcome, call.error))

    def _lookup(self, entries: list[QueueEntry]) -> StepResult:
        call = self._checked(self._client.lookup_reposts([e.id for e in entries]))
        if call.outcome != StepOutcome.OK:
            return _step(call)
        found = set(call.found_ids)
        updates = []
        for e in entries:
            looked = e.model_copy(update={"looked_up": True, "attempts": e.attempts + 1})
            if e.id in call.source_ids:
                updates.append(looked.model_copy(update={"source_id": call.source_ids[e.id]}))
            elif e.id in found:
                updates.append(
                    looked.model_copy(update={"state": QueueState.FAILED, "error": ErrorCode.X_REPOST_SOURCE_MISSING})
                )
            else:
                updates.append(looked.model_copy(update={"state": QueueState.GONE}))
        return _step(call, updates)

    def _checked(self, call: XCallResult) -> XCallResult:
        """Refresh the token once on a 401 (the step is retried, paced); a second 401 in a row needs a new sign-in."""
        if call.outcome != StepOutcome.UNAUTHORIZED:
            self._refreshed = False
            return call
        if self._refreshed:
            raise AppError(ErrorCode.X_SIGN_IN_REQUIRED)
        self._client.refresh()
        self._refreshed = True
        return call


class BrowserDeletionBackend:
    """The X website: one browser action per post or repost. Each post's kind comes from the archive."""

    account_kind = RequestKind.BROWSER_ACTION

    def __init__(self, client: XBrowserClient, archive: Archive) -> None:
        self._client = client
        self._archive = archive

    def step_kind(self, entry: QueueEntry) -> RequestKind:
        """Every item is one browser action."""
        return RequestKind.BROWSER_ACTION

    def batch_limit(self, kind: RequestKind) -> int:
        """One item per action."""
        return 1

    def check_account(self) -> StepResult:
        """Read the signed-in handle from the page."""
        handle = self._client.signed_in_handle()
        return StepResult(outcome=StepOutcome.OK, account=SignedInAccount(username=handle))

    def run_step(self, kind: RequestKind, entries: list[QueueEntry]) -> StepResult:
        """Delete a post or reply, or undo a repost."""
        (entry,) = entries
        handle = self._archive.username
        if _kind(self._archive, entry.id) == PostKind.REPOST:
            result = self._client.undo_repost(handle, entry.id)
        else:
            result = self._client.delete_post(handle, entry.id)
        return StepResult(
            outcome=result.outcome, error=result.error, updates=_finish(entry, result.outcome, result.error)
        )


def _kind(archive: Archive, post_id: str) -> PostKind:
    """The post's kind as the archive has it; a queued id the archive lacks stops the run."""
    post = archive.by_id.get(post_id)
    if post is None:
        raise AppError(ErrorCode.SELECTION_MISMATCH)
    return post.kind


def _step(call: XCallResult, updates: list[QueueEntry] | None = None) -> StepResult:
    return StepResult(
        outcome=call.outcome,
        http_status=call.http_status,
        error=call.error,
        rate=call.rate,
        billed_items=call.billed_items,
        updates=updates or [],
    )


def _finish(entry: QueueEntry, outcome: StepOutcome, error: ErrorCode | None) -> list[QueueEntry]:
    """The entry's final state for ok, gone and failed; nothing for outcomes that leave it pending."""
    state = _FINAL_STATES.get(outcome)
    if state is None:
        return []
    return [entry.model_copy(update={"state": state, "error": error, "attempts": entry.attempts + 1})]
