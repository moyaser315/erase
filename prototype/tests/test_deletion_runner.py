"""DeletionRunner with the API backend: real XClient, real queue files, a local X server and a fake clock.

The fake clock is passed in as the runner's Clock; the server stamps each request with it, so these tests prove
the spacing between requests without patching anything.
"""

import logging
import time
from collections.abc import Iterator
from pathlib import Path

import pytest
from pydantic import SecretStr
from x_fakes import OWNER_HANDLE, OWNER_ID, FakeClock, FakeX, Recorded, Reply, archive_of, serve_x

from erase_proto.clients.x_client import XClient
from erase_proto.clock import Clock, SystemClock
from erase_proto.enums.deletion import DeletionMethod, QueueState, RequestKind, RunStatus
from erase_proto.enums.post import PostKind
from erase_proto.errors import AppError, ErrorCode
from erase_proto.repositories.deletion_queue_repository import DeletionQueueRepository
from erase_proto.schemas.archive import Archive
from erase_proto.schemas.deletion import QueueEntry, XCredentials, XToken
from erase_proto.schemas.export import Selection, SelectionItem
from erase_proto.schemas.settings import BrowserDeletionSettings, XApiSettings
from erase_proto.services.deletion_backends import ApiDeletionBackend
from erase_proto.services.deletion_runner import DeletionRunner, DeletionRunnerRegistry
from erase_proto.services.deletion_service import DeletionService

INTERVAL = 18.0  # 900 s / 50 requests


def selection(*items: tuple[str, PostKind]) -> Selection:
    return Selection(
        account_id=OWNER_ID,
        username=OWNER_HANDLE,
        generated_at="2026-12-13T00:00:00Z",
        items=[
            SelectionItem(id=i, kind=k, repost_of_handle="someone" if k == PostKind.REPOST else None) for i, k in items
        ],
    )


MIXED = selection(
    ("101", PostKind.POST),
    ("901", PostKind.REPOST),
    ("102", PostKind.REPLY),
    ("103", PostKind.POST),
    ("902", PostKind.REPOST),
    ("104", PostKind.POST),
)


def archive(sel: Selection) -> Archive:
    return archive_of(*[(i.id, i.kind) for i in sel.items])


def client(x: FakeX, clock: Clock, s: XApiSettings | None = None) -> XClient:
    tok = XToken(access_token=SecretStr("a1"), refresh_token=SecretStr("r1"))
    return XClient(
        s or XApiSettings(api_base=x.url), XCredentials(client_id=SecretStr("cid")), tok, clock, lambda t: None
    )


@pytest.fixture
def clock() -> FakeClock:
    return FakeClock()


@pytest.fixture
def x(clock: FakeClock) -> Iterator[FakeX]:
    with serve_x(clock) as fake:
        fake.sources = {"901": "555", "902": "556"}
        yield fake


def runner(
    tmp_path: Path, x: FakeX, clock: Clock, sel: Selection = MIXED, **settings: object
) -> tuple[DeletionRunner, DeletionQueueRepository]:
    s = XApiSettings.model_validate({"api_base": x.url, **settings})
    queue = DeletionQueueRepository(tmp_path / "delete")
    queue.add([i.id for i in sel.items])
    return DeletionService.api_runner(client(x, clock, s), queue, sel, archive(sel), clock, s), queue


def endpoint(r: Recorded) -> str:
    if r.path.startswith("/2/users/") and "/retweets/" in r.path:
        return "unrepost"
    return {"/2/users/me": "me", "/2/tweets": "lookup", "/2/oauth2/token": "token"}.get(r.path, "delete")


def gaps(x: FakeX, name: str) -> list[float]:
    times = [r.at for r in x.requests if endpoint(r) == name]
    return [b - a for a, b in zip(times, times[1:], strict=False)]


def states(queue: DeletionQueueRepository) -> dict[str, QueueState]:
    return {e.id: e.state for e in queue.entries()}


def test_deletes_everything_one_request_at_a_time_within_the_limits(tmp_path: Path, x: FakeX, clock: FakeClock) -> None:
    start = clock.now()
    run, queue = runner(tmp_path, x, clock)
    assert run.run().status == RunStatus.FINISHED
    assert set(states(queue).values()) == {QueueState.DONE}
    assert x.api()[0].path == "/2/users/me"  # the ownership check comes before any deletion
    lookups = [r for r in x.requests if endpoint(r) == "lookup"]
    assert [r.query["ids"] for r in lookups] == ["901,902"]  # one batched lookup
    assert sorted(r.path for r in x.requests if endpoint(r) == "unrepost") == [
        "/2/users/4242/retweets/555",
        "/2/users/4242/retweets/556",
    ]
    for name in ("delete", "unrepost", "lookup", "me"):
        assert all(g >= INTERVAL for g in gaps(x, name)), name
    # Endpoints keep separate windows and interleave, so the busiest one sets the time, as the estimate says.
    counts = DeletionService.counts(MIXED, archive(MIXED), [])
    est = DeletionService.estimate(counts, DeletionMethod.API, XApiSettings(), BrowserDeletionSettings())
    assert clock.now() - start == est.duration_s == 3 * INTERVAL


def test_lookups_go_in_batches_of_100_and_a_missing_source_is_gone(tmp_path: Path, x: FakeX, clock: FakeClock) -> None:
    ids = [str(5000 + i) for i in range(150)]
    x.sources = {i: str(9000 + n) for n, i in enumerate(ids[:-1])}  # the last repost no longer exists
    run, queue = runner(tmp_path, x, clock, selection(*[(i, PostKind.REPOST) for i in ids]))
    assert run.run().status == RunStatus.FINISHED
    lookups = [r.query["ids"].split(",") for r in x.requests if endpoint(r) == "lookup"]
    assert [len(batch) for batch in lookups] == [100, 50]
    assert states(queue)[ids[-1]] == QueueState.GONE
    assert sum(1 for s in states(queue).values() if s == QueueState.DONE) == 149
    assert min(gaps(x, "unrepost")) >= INTERVAL


def test_waits_for_the_reset_when_nothing_remains(tmp_path: Path, x: FakeX, clock: FakeClock) -> None:
    reset = clock.now() + 300

    def route(req: Recorded) -> Reply | None:
        if endpoint(req) == "delete" and req.path.endswith("/101"):
            return Reply(
                body={"data": {"deleted": True}},
                headers={"x-rate-limit-remaining": "0", "x-rate-limit-reset": str(reset)},
            )
        return None

    x.route = route
    run, _ = runner(tmp_path, x, clock, selection(("101", PostKind.POST), ("102", PostKind.POST)))
    run.run()
    deletes = [r.at for r in x.requests if endpoint(r) == "delete"]
    assert deletes[1] == reset + 5  # reset plus the margin, never sooner


@pytest.mark.parametrize(
    ("headers", "expected_wait"),
    [({"x-rate-limit-reset": "1000600"}, 605.0), ({"retry-after": "120"}, 125.0), ({}, 905.0)],
)
def test_429_waits_until_reset_then_retries_the_same_post(
    tmp_path: Path, x: FakeX, clock: FakeClock, headers: dict[str, str], expected_wait: float
) -> None:
    calls = []

    def route(req: Recorded) -> Reply | None:
        if endpoint(req) == "delete":
            calls.append(req.at)
            if len(calls) == 1:
                return Reply(status=429, headers=headers)
        return None

    x.route = route
    run, queue = runner(tmp_path, x, clock, selection(("101", PostKind.POST)))
    assert run.run().status == RunStatus.FINISHED
    assert calls[1] - calls[0] == expected_wait
    assert states(queue) == {"101": QueueState.DONE}


def test_401_refreshes_once_then_continues(tmp_path: Path, x: FakeX, clock: FakeClock) -> None:
    x.route = lambda req: Reply(status=401) if req.headers.get("authorization") == "Bearer a1" else None
    run, queue = runner(tmp_path, x, clock, selection(("101", PostKind.POST)))
    assert run.run().status == RunStatus.FINISHED
    assert [endpoint(r) for r in x.requests] == ["me", "token", "me", "delete"]
    assert x.requests[1].form["refresh_token"] == "r1"
    assert states(queue) == {"101": QueueState.DONE}


def test_a_second_401_stops_with_a_sign_in_code_and_keeps_the_queue(tmp_path: Path, x: FakeX, clock: FakeClock) -> None:
    x.route = lambda req: Reply(status=401) if endpoint(req) != "token" else None
    run, queue = runner(tmp_path, x, clock, selection(("101", PostKind.POST)))
    state = run.run()
    assert (state.status, state.stop_code) == (RunStatus.HALTED, ErrorCode.X_SIGN_IN_REQUIRED)
    assert states(queue) == {"101": QueueState.PENDING}


def test_404_is_gone_403_is_failed(tmp_path: Path, x: FakeX, clock: FakeClock) -> None:
    x.missing = {"101"}
    x.route = lambda req: Reply(status=403, body={"title": "Forbidden"}) if req.path == "/2/tweets/102" else None
    run, queue = runner(
        tmp_path, x, clock, selection(("101", PostKind.POST), ("102", PostKind.POST), ("103", PostKind.POST))
    )
    assert run.run().status == RunStatus.FINISHED
    entries = {e.id: e for e in queue.entries()}
    assert (entries["101"].state, entries["102"].state, entries["103"].state) == (
        QueueState.GONE,
        QueueState.FAILED,
        QueueState.DONE,
    )
    assert entries["102"].error == ErrorCode.X_FORBIDDEN


def test_errors_back_off_exponentially_and_five_in_a_row_stop(tmp_path: Path, x: FakeX, clock: FakeClock) -> None:
    x.route = lambda req: Reply(status=503) if endpoint(req) == "delete" else None
    run, queue = runner(tmp_path, x, clock, selection(("101", PostKind.POST)), backoff_base_s=20.0)
    state = run.run()
    assert (state.status, state.stop_code) == (RunStatus.HALTED, ErrorCode.DELETION_TOO_MANY_ERRORS)
    assert gaps(x, "delete") == [20.0, 40.0, 80.0, 160.0]
    assert states(queue) == {"101": QueueState.PENDING}


def test_payment_refusal_stops_at_once(tmp_path: Path, x: FakeX, clock: FakeClock) -> None:
    x.route = lambda req: Reply(status=402) if endpoint(req) == "delete" else None
    run, queue = runner(tmp_path, x, clock)
    state = run.run()
    assert (state.status, state.stop_code) == (RunStatus.HALTED, ErrorCode.X_PAYMENT_REQUIRED)
    assert len([r for r in x.requests if endpoint(r) == "delete"]) == 1


def test_another_account_deletes_nothing(tmp_path: Path, x: FakeX, clock: FakeClock) -> None:
    x.user_id = "999"
    run, queue = runner(tmp_path, x, clock)
    state = run.run()
    assert (state.status, state.stop_code) == (RunStatus.HALTED, ErrorCode.X_OWNER_MISMATCH)
    assert [endpoint(r) for r in x.requests] == ["me"]
    assert set(states(queue).values()) == {QueueState.PENDING}


def test_resume_after_a_crash_deletes_each_post_once_and_keeps_the_spacing(
    tmp_path: Path, x: FakeX, clock: FakeClock
) -> None:
    sel = selection(("101", PostKind.POST), ("102", PostKind.POST), ("103", PostKind.POST))
    first: list[DeletionRunner] = []

    def route(req: Recorded) -> Reply | None:
        if endpoint(req) == "delete" and first:
            first.pop().stop()  # the process goes down after its first deletion
        return None

    x.route = route
    run, _ = runner(tmp_path, x, clock, sel)
    first.append(run)
    assert run.run().status == RunStatus.STOPPED
    queue_file = tmp_path / "delete" / "queue.jsonl"
    with queue_file.open("a", encoding="utf-8") as f:
        f.write('{"id": "10')  # a write torn by the crash
    last_delete = [r.at for r in x.requests if endpoint(r) == "delete"][-1]

    run, queue = runner(tmp_path, x, clock, sel)  # a new process: new repository, pacer rebuilt from the log
    assert [e.id for e in queue.entries() if e.state == QueueState.PENDING] == ["102", "103"]
    assert run.run().status == RunStatus.FINISHED
    assert [r.path for r in x.requests if endpoint(r) == "delete"] == [
        "/2/tweets/101",
        "/2/tweets/102",
        "/2/tweets/103",
    ]
    assert [r.at for r in x.requests if endpoint(r) == "delete"][1] >= last_delete + INTERVAL
    assert set(states(DeletionQueueRepository(tmp_path / "delete")).values()) == {QueueState.DONE}


def test_only_the_current_selection_is_worked_on(tmp_path: Path, x: FakeX, clock: FakeClock) -> None:
    both = selection(("101", PostKind.POST), ("102", PostKind.POST))
    run, queue = runner(tmp_path, x, clock, both)
    narrower = selection(("102", PostKind.POST))
    s = XApiSettings(api_base=x.url)
    narrow_run = DeletionService.api_runner(client(x, clock, s), queue, narrower, archive(both), clock, s)
    assert narrow_run.run().status == RunStatus.FINISHED
    assert states(queue) == {"101": QueueState.PENDING, "102": QueueState.DONE}


def test_stop_wakes_a_long_wait_at_once(tmp_path: Path, x: FakeX) -> None:
    x.route = lambda req: Reply(status=429, headers={"retry-after": "3600"}) if endpoint(req) == "delete" else None
    run, _ = runner(tmp_path, x, SystemClock(), selection(("101", PostKind.POST)))
    run.start()
    deadline = time.monotonic() + 10
    while run.state().waiting_until is None and time.monotonic() < deadline:
        time.sleep(0.05)
    assert run.state().status == RunStatus.RUNNING and run.state().waiting_until is not None
    run.stop()
    assert run.join(timeout=5)
    assert run.state().status == RunStatus.STOPPED


# --- one run per account -----------------------------------------------------------------------------------------


def test_a_second_run_on_the_account_is_refused_while_the_first_holds_the_lock(tmp_path: Path, x: FakeX) -> None:
    x.route = lambda req: Reply(status=429, headers={"retry-after": "3600"}) if endpoint(req) == "delete" else None
    first, _ = runner(tmp_path, x, SystemClock(), selection(("101", PostKind.POST)))
    registry = DeletionRunnerRegistry()
    registry.start(OWNER_ID, first)
    deadline = time.monotonic() + 10
    while first.state().waiting_until is None and time.monotonic() < deadline:
        time.sleep(0.05)
    sent = len(x.requests)
    second, _ = runner(tmp_path, x, SystemClock(), selection(("101", PostKind.POST)))  # another tab or the CLI
    state = second.run()
    assert (state.status, state.stop_code) == (RunStatus.HALTED, ErrorCode.DELETION_ALREADY_RUNNING)
    assert len(x.requests) == sent and registry.get(OWNER_ID) is first
    assert first.state().status == RunStatus.RUNNING
    first.stop()
    assert first.join(timeout=5) and first.state().status == RunStatus.STOPPED
    assert DeletionQueueRepository(tmp_path / "delete").lock()  # released when the run ended


def test_the_pacer_counts_requests_of_runs_that_ended_after_this_runner_was_built(
    tmp_path: Path, x: FakeX, clock: FakeClock
) -> None:
    sel = selection(("101", PostKind.POST), ("102", PostKind.POST))
    later, _ = runner(tmp_path, x, clock, sel)  # built first, e.g. in another tab
    first: list[DeletionRunner] = []

    def route(req: Recorded) -> Reply | None:
        if endpoint(req) == "delete" and first:
            first.pop().stop()
        return None

    x.route = route
    earlier, _ = runner(tmp_path, x, clock, sel)
    first.append(earlier)
    assert earlier.run().status == RunStatus.STOPPED
    assert later.run().status == RunStatus.FINISHED
    deletes = [r for r in x.requests if endpoint(r) == "delete"]
    assert [r.path for r in deletes] == ["/2/tweets/101", "/2/tweets/102"]
    assert deletes[1].at - deletes[0].at >= INTERVAL
    me = [r.at for r in x.requests if endpoint(r) == "me"]
    assert me[1] - me[0] >= INTERVAL


def test_an_unexpected_error_halts_with_a_code_and_frees_the_lock(
    tmp_path: Path, x: FakeX, clock: FakeClock, caplog: pytest.LogCaptureFixture
) -> None:
    run, queue = runner(tmp_path, x, clock, selection(("101", PostKind.POST)))
    queue.requests_path.mkdir()  # the request log cannot be written: an OSError, not an AppError
    with caplog.at_level(logging.INFO):
        state = run.run()
    assert (state.status, state.stop_code) == (RunStatus.HALTED, ErrorCode.DELETION_UNEXPECTED_ERROR)
    assert run.state() == state  # never left running
    assert "IsADirectoryError" in caplog.text and str(queue.requests_path) not in caplog.text
    assert "a1" not in caplog.text.split() and "Bearer" not in caplog.text
    assert DeletionQueueRepository(tmp_path / "delete").lock()


# --- planted state (review finding 3) ----------------------------------------------------------------------------


def test_a_traversal_source_id_never_reaches_a_url(tmp_path: Path, x: FakeX, clock: FakeClock) -> None:
    folder = tmp_path / "delete"
    folder.mkdir()
    planted = '{"id": "500", "state": "pending", "source_id": "../../../tweets/999", "looked_up": true}\n'
    (folder / "queue.jsonl").write_text(planted, encoding="utf-8")
    with pytest.raises(AppError) as e:
        DeletionQueueRepository(folder)
    assert e.value.code == ErrorCode.DELETION_QUEUE_INVALID
    # Even an entry built without validation is refused by the client before any URL is made.
    sel = selection(("500", PostKind.REPOST))
    backend = ApiDeletionBackend(client(x, clock), 100, archive(sel))
    assert backend.check_account().account is not None
    entry = QueueEntry.model_construct(id="500", state=QueueState.PENDING, source_id="../../../tweets/999")
    assert backend.step_kind(entry) == RequestKind.UNREPOST
    with pytest.raises(AppError) as e:
        backend.run_step(RequestKind.UNREPOST, [entry])
    assert e.value.code == ErrorCode.X_ID_INVALID
    assert [r.path for r in x.requests] == ["/2/users/me"]


def test_the_kind_comes_from_the_archive_not_the_queue_or_selection(tmp_path: Path, x: FakeX, clock: FakeClock) -> None:
    folder = tmp_path / "delete"
    folder.mkdir()
    (folder / "queue.jsonl").write_text('{"id": "901", "kind": "post", "state": "pending"}\n', encoding="utf-8")
    with pytest.raises(AppError) as e:
        DeletionQueueRepository(folder)
    assert e.value.code == ErrorCode.DELETION_QUEUE_INVALID
    (folder / "queue.jsonl").unlink()
    reposts = selection(("901", PostKind.REPOST))
    claims_post = reposts.model_copy(
        update={"items": [SelectionItem(id="901", kind=PostKind.POST, repost_of_handle=None)]}
    )
    with pytest.raises(AppError) as e:
        DeletionService.check_selection(claims_post, archive(reposts))
    assert e.value.code == ErrorCode.SELECTION_MISMATCH
    queue = DeletionQueueRepository(folder)
    queue.add(["901"])
    s = XApiSettings(api_base=x.url)
    assert DeletionService.api_runner(
        client(x, clock, s), queue, claims_post, archive(reposts), clock, s
    ).run().status == (RunStatus.FINISHED)
    assert [endpoint(r) for r in x.requests] == ["me", "lookup", "unrepost"]  # a repost, as the archive says
