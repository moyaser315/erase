"""DeletionService rules, the pacers, the queue repository, settings floors and ceilings, and the keychain storage.

Archive tests use the hand-written fixture, which has English, Arabic and Arabizi posts.
"""

import json
import stat
from pathlib import Path

import pytest
from pydantic import SecretStr, ValidationError
from x_fakes import free_port

from erase_proto.clients.x_client import XClient
from erase_proto.clock import SystemClock
from erase_proto.config import Settings
from erase_proto.enums.deletion import DeletionMethod, QueueState, RequestKind, StepOutcome
from erase_proto.enums.post import PostKind
from erase_proto.errors import AppError, ErrorCode
from erase_proto.repositories.deletion_queue_repository import DeletionQueueRepository
from erase_proto.repositories.selection_repository import SelectionRepository
from erase_proto.schemas.archive import Archive
from erase_proto.schemas.deletion import (
    DeletionCounts,
    PreparedRun,
    QueueEntry,
    RateLimitInfo,
    RequestRecord,
    XCredentials,
    XToken,
)
from erase_proto.schemas.export import Selection, SelectionItem
from erase_proto.schemas.settings import BrowserDeletionSettings, PathSettings, UploadSettings, XApiSettings
from erase_proto.services.deletion_pacer import DAY_S, HOUR_S, ApiPacer, BrowserPacer
from erase_proto.services.deletion_service import DeletionService
from erase_proto.services.export_service import ExportService
from erase_proto.services.workspace_service import WorkspaceService
from erase_proto.services.x_auth_service import XAuthService

FIXTURES = Path(__file__).parent / "fixtures" / "archive_basic"
X_API = XApiSettings()
BROWSER = BrowserDeletionSettings()
POST, ARABIC_POST, ARABIZI_REPLY, REPOST = (
    "1700000000000000001",
    "1700000000000000002",
    "1700000000000000003",
    "1700000000000000004",
)
ALREADY_DELETED = "1650000000000000001"


def selection(archive: Archive, *ids: str) -> Selection:
    sel = ExportService.selection(archive, ids)
    deleted = [
        SelectionItem(id=i, kind=PostKind.REPOST, repost_of_handle="someone") for i in ids if i == ALREADY_DELETED
    ]
    return sel.model_copy(update={"items": sel.items + deleted})


def queue(tmp_path: Path) -> DeletionQueueRepository:
    return DeletionQueueRepository(tmp_path / "delete")


def prepare(
    sel: Selection,
    archive: Archive,
    q: DeletionQueueRepository,
    typed: str,
    backups: Path,
    method: DeletionMethod = DeletionMethod.API,
    execute: bool = True,
    risk: bool = False,
    confirmed: str | None = None,
) -> PreparedRun:
    hashed = DeletionService.selection_hash(sel) if confirmed is None else confirmed
    return DeletionService.prepare_run(sel, archive, q, method, execute, typed, hashed, risk, backups, UploadSettings())


def record(at: float, kind: RequestKind = RequestKind.DELETE_POST, **kw: object) -> RequestRecord:
    return RequestRecord.model_validate({"at": at, "kind": kind, "outcome": StepOutcome.OK, **kw})


# --- estimate ------------------------------------------------------------------------------------------------


def test_estimate_for_1000_posts_and_100_reposts() -> None:
    counts = DeletionCounts(
        posts=1000, replies=0, reposts=100, reposts_to_look_up=100, skipped_deleted=0, already_finished=0
    )
    api = DeletionService.estimate(counts, DeletionMethod.API, X_API, BROWSER)
    assert api.requests == {
        RequestKind.ME: 1,
        RequestKind.DELETE_POST: 1000,
        RequestKind.LOOKUP_REPOSTS: 1,
        RequestKind.UNREPOST: 100,
    }
    assert (api.cost_low_usd, api.cost_high_usd) == (11.01, 11.51)
    assert (api.prices_verified, api.pricing_url) == ("2026-12-13", "https://docs.x.com/x-api/getting-started/pricing")
    assert api.duration_s == 999 * 18.0  # 50 per 15 minutes on the busiest endpoint
    browser = DeletionService.estimate(counts, DeletionMethod.BROWSER, X_API, BROWSER)
    assert browser.requests == {RequestKind.BROWSER_ACTION: 1101}
    assert (browser.cost_low_usd, browser.cost_high_usd, browser.pricing_url) == (0.0, 0.0, None)
    # 800 a day: action 801 cannot start before a day has passed, the other 300 need at least 2.5 h at 120 an hour.
    assert DAY_S + 2 * HOUR_S < browser.duration_s < DAY_S + 3 * HOUR_S
    assert (
        DeletionService.estimate(
            counts.model_copy(update={"posts": 0, "reposts": 0}), DeletionMethod.API, X_API, BROWSER
        ).duration_s
        == 0
    )


def test_lower_limits_make_the_estimate_slower_and_higher_ones_are_refused() -> None:
    counts = DeletionCounts(posts=11, replies=0, reposts=0, reposts_to_look_up=0, skipped_deleted=0, already_finished=0)
    slow = XApiSettings(requests_per_window=10)
    assert DeletionService.estimate(counts, DeletionMethod.API, slow, BROWSER).duration_s == 10 * 90.0
    for bad in (
        {"requests_per_window": 51},
        {"window_s": 899},
        {"lookup_batch_size": 101},
        {"max_consecutive_errors": 6},
    ):
        with pytest.raises(ValidationError):
            XApiSettings.model_validate(bad)
    for bad_browser in (
        {"min_delay_s": 3.9},
        {"max_delay_s": 3.0},
        {"min_delay_s": 10, "max_delay_s": 9},
        {"max_per_hour": 121},
        {"max_per_day": 801},
        {"long_pause_every": 26},
        {"long_pause_s": 59},
        {"max_consecutive_errors": 4},
    ):
        with pytest.raises(ValidationError):
            BrowserDeletionSettings.model_validate(bad_browser)
    assert BrowserDeletionSettings(min_delay_s=10, max_delay_s=30, max_per_hour=30, max_per_day=100).max_per_day == 100


def test_endpoints_must_be_x_over_https_and_the_callback_local() -> None:
    for bad in (
        {"api_base": "http://api.x.com"},
        {"api_base": "https://api.x.com.evil.example"},
        {"api_base": "https://user:pass@api.x.com"},
        {"authorize_url": "https://evil.example/i/oauth2/authorize"},
        {"token_path": "https://evil.example/token"},
        {"revoke_path": "//evil.example/revoke"},
        {"callback_host": "0.0.0.0"},
        {"callback_host": "192.168.1.5"},
    ):
        with pytest.raises(ValidationError):
            XApiSettings.model_validate(bad)
    for bad_site in ("http://x.com", "https://evil.example", "javascript:alert(1)"):
        with pytest.raises(ValidationError):
            BrowserDeletionSettings(site_url=bad_site)
    ok = XApiSettings(api_base="https://api.x.com", authorize_url="https://x.com/i/oauth2/authorize")
    assert ok.callback_host == "127.0.0.1" and XApiSettings(callback_host="localhost").callback_host == "localhost"
    # Plain http only to this machine, where the tests' local servers run.
    assert XApiSettings(api_base="http://127.0.0.1:9").api_base == "http://127.0.0.1:9"


def test_env_cannot_raise_a_limit(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("ERASE_X_API__REQUESTS_PER_WINDOW", "60")
    with pytest.raises(ValidationError):
        Settings()
    monkeypatch.setenv("ERASE_X_API__REQUESTS_PER_WINDOW", "25")
    monkeypatch.setenv("ERASE_BROWSER_DELETION__MAX_PER_DAY", "300")
    s = Settings()
    assert (s.x_api.min_interval_s, s.browser_deletion.max_per_day) == (36.0, 300)


def test_counts_skip_deleted_finished_and_failed_posts(archive: Archive, tmp_path: Path) -> None:
    q = queue(tmp_path)
    sel = selection(archive, POST, ARABIC_POST, ARABIZI_REPLY, REPOST, ALREADY_DELETED)
    q.add([i.id for i in sel.items[:4]])
    q.save(QueueEntry(id=POST, state=QueueState.DONE))
    q.save(QueueEntry(id=ARABIC_POST, state=QueueState.FAILED, error=ErrorCode.X_FORBIDDEN))
    counts = DeletionService.counts(sel, archive, q.entries())
    assert counts == DeletionCounts(
        posts=0, replies=1, reposts=1, reposts_to_look_up=1, skipped_deleted=1, already_finished=1
    )
    assert DeletionService.retry_failed(sel, q) == 1
    assert DeletionService.counts(sel, archive, q.entries()).posts == 1


def test_dry_run_plan_writes_and_sends_nothing(archive: Archive, tmp_path: Path) -> None:
    sel = selection(archive, POST, ARABIZI_REPLY, REPOST)
    api = DeletionService.plan(sel, archive, [], DeletionMethod.API, X_API, BROWSER)
    assert [(s.id, s.action) for s in api.steps] == [
        (POST, f"DELETE /2/tweets/{POST}"),
        (ARABIZI_REPLY, f"DELETE /2/tweets/{ARABIZI_REPLY}"),
        (REPOST, f"GET /2/tweets?ids={REPOST} (batched), then DELETE /2/users/<your id>/retweets/<source id>"),
    ]
    # Each step carries the archive's text, so the user sees what goes: Arabic, Arabizi and mixed posts alike.
    assert [s.text for s in api.steps] == [archive.by_id[i].text for i in (POST, ARABIZI_REPLY, REPOST)]
    assert "ana msh 3aref leh keda" in api.steps[1].text
    browser = DeletionService.plan(sel, archive, [], DeletionMethod.BROWSER, X_API, BROWSER)
    assert browser.steps[0].action.startswith(f"open https://x.com/erase_test/status/{POST}, More, Delete")
    assert "Undo repost" in browser.steps[2].action
    assert not (tmp_path / "delete").exists()


# --- safety ----------------------------------------------------------------------------------------------------


def test_a_real_run_needs_execute_the_phrase_and_for_browser_the_risk_box(archive: Archive, tmp_path: Path) -> None:
    sel = selection(archive, POST, ARABIC_POST, ARABIZI_REPLY)
    q = queue(tmp_path)
    backups = tmp_path / "backups"
    cases = [
        (DeletionMethod.API, False, "delete 3 posts", True, ErrorCode.DELETION_EXECUTE_REQUIRED),
        (DeletionMethod.API, True, "delete 2 posts", True, ErrorCode.DELETION_NOT_CONFIRMED),
        (DeletionMethod.API, True, "yes", True, ErrorCode.DELETION_NOT_CONFIRMED),
        (DeletionMethod.BROWSER, True, "delete 3 posts", False, ErrorCode.DELETION_RISK_NOT_ACCEPTED),
    ]
    for method, execute, typed, risk, code in cases:
        with pytest.raises(AppError) as e:
            prepare(sel, archive, q, typed, backups, method, execute, risk)
        assert e.value.code == code
    assert not backups.exists() and q.entries() == [] and not q.queue_path.exists()
    assert q.lock()  # every refusal released the run lock


def test_the_phrase_binds_to_the_selection_it_was_typed_for(archive: Archive, tmp_path: Path) -> None:
    typed_for = selection(archive, POST, ARABIC_POST)
    now = selection(archive, POST, ARABIZI_REPLY)  # same count, other posts: the phrase alone would match
    q = queue(tmp_path)
    with pytest.raises(AppError) as e:
        prepare(
            now, archive, q, "delete 2 posts", tmp_path / "backups", confirmed=DeletionService.selection_hash(typed_for)
        )
    assert e.value.code == ErrorCode.DELETION_SELECTION_CHANGED
    assert not (tmp_path / "backups").exists() and q.entries() == []
    reordered = typed_for.model_copy(update={"items": typed_for.items[::-1]})
    assert DeletionService.selection_hash(reordered) == DeletionService.selection_hash(typed_for)
    assert prepare(now, archive, q, "delete 2 posts", tmp_path / "backups").pending == 2


def test_a_run_cannot_be_prepared_while_another_holds_the_account(archive: Archive, tmp_path: Path) -> None:
    sel = selection(archive, POST)
    holder = queue(tmp_path)
    assert holder.lock()
    with pytest.raises(AppError) as e:
        prepare(sel, archive, queue(tmp_path), "delete 1 posts", tmp_path / "backups")
    assert e.value.code == ErrorCode.DELETION_ALREADY_RUNNING
    with pytest.raises(AppError) as e:
        DeletionService.retry_failed(sel, queue(tmp_path))
    assert e.value.code == ErrorCode.DELETION_ALREADY_RUNNING
    assert not (tmp_path / "backups").exists() and not holder.queue_path.exists()
    holder.unlock()
    q = queue(tmp_path)
    assert prepare(sel, archive, q, "delete 1 posts", tmp_path / "backups").pending == 1
    with pytest.raises(AppError) as e:
        queue(tmp_path).lock()  # the prepared run keeps the lock for its runner
    assert e.value.code == ErrorCode.DELETION_ALREADY_RUNNING
    q.unlock()


def test_the_backup_is_written_before_anything_is_queued(archive: Archive, archive_dir: Path, tmp_path: Path) -> None:
    sel = selection(archive, ARABIC_POST, ARABIZI_REPLY, REPOST, ALREADY_DELETED)
    q = queue(tmp_path)
    prepared = prepare(sel, archive, q, " delete 3 posts ", tmp_path / "backups")
    assert prepared.pending == 3 and prepared.backup_dir.parent == tmp_path / "backups"
    selected = (prepared.backup_dir / "selected" / "data" / "tweets.js").read_text(encoding="utf-8")
    assert selected == ExportService.filtered_archive(archive, [ARABIC_POST, ARABIZI_REPLY, REPOST])
    assert "الحمد لله على كل حال" in selected and "ana msh 3aref leh keda" in selected
    for name in ("tweets.js", "tweets-part1.js"):
        assert (prepared.backup_dir / "original" / name).read_bytes() == (archive_dir / "data" / name).read_bytes()
    assert [e.id for e in q.entries()] == [ARABIC_POST, ARABIZI_REPLY, REPOST]  # the deleted one is not queued
    resumed = prepare(sel, archive, q, "delete 3 posts", tmp_path / "backups")
    assert resumed.backup_dir != prepared.backup_dir and len(q.entries()) == 3  # each start backs up again


def test_a_selection_from_another_account_or_archive_is_refused(archive: Archive, tmp_path: Path) -> None:
    sel = selection(archive, POST)
    for bad in (
        sel.model_copy(update={"account_id": "1"}),
        sel.model_copy(update={"items": [SelectionItem(id="123", kind=PostKind.POST, repost_of_handle=None)]}),
    ):
        with pytest.raises(AppError) as e:
            prepare(bad, archive, queue(tmp_path), "delete 1 posts", tmp_path)
        assert e.value.code == ErrorCode.SELECTION_MISMATCH
    with pytest.raises(AppError) as e:
        prepare(selection(archive, ALREADY_DELETED), archive, queue(tmp_path), "", tmp_path)
    assert e.value.code == ErrorCode.DELETION_NOTHING_TO_DO


def test_selection_file_round_trip_and_bad_files(archive: Archive, tmp_path: Path) -> None:
    sel = selection(archive, POST, REPOST)
    path = tmp_path / "selection.json"
    path.write_text(ExportService.json_file(sel), encoding="utf-8")
    assert SelectionRepository.read(path) == sel
    for content in ("not json", json.dumps({**json.loads(path.read_text()), "version": 2})):
        path.write_text(content, encoding="utf-8")
        with pytest.raises(AppError) as e:
            SelectionRepository.read(path)
        assert e.value.code == ErrorCode.SELECTION_INVALID


# --- status ----------------------------------------------------------------------------------------------------


def test_status_counts_spend_and_time_left(archive: Archive, tmp_path: Path) -> None:
    sel = selection(archive, POST, ARABIC_POST, ARABIZI_REPLY, REPOST)
    q = queue(tmp_path)
    q.add([i.id for i in sel.items])
    q.save(QueueEntry(id=POST, state=QueueState.DONE))
    q.save(QueueEntry(id=ARABIC_POST, state=QueueState.GONE))
    q.save(QueueEntry(id=ARABIZI_REPLY, state=QueueState.FAILED, error=ErrorCode.X_FORBIDDEN))
    for r in (
        record(1.0, RequestKind.ME),
        record(2.0),
        record(3.0, RequestKind.LOOKUP_REPOSTS, billed_items=2),
        record(4.0, RequestKind.UNREPOST),
        record(5.0, outcome=StepOutcome.RATE_LIMITED),
        record(6.0, RequestKind.BROWSER_ACTION),
    ):
        q.log_request(r)
    status = DeletionService.status(sel, archive, q, DeletionMethod.API, X_API, BROWSER)
    assert status.counts == {QueueState.PENDING: 1, QueueState.DONE: 1, QueueState.GONE: 1, QueueState.FAILED: 1}
    assert status.spent_usd == pytest.approx(0.01 + 0.01 + 2 * 0.005 + 0.01)
    assert [e.id for e in status.failed] == [ARABIZI_REPLY] and status.failed[0].error == ErrorCode.X_FORBIDDEN
    assert status.failed[0].kind == PostKind.REPLY and status.failed[0].text == archive.by_id[ARABIZI_REPLY].text
    assert status.time_left_s == 0.0  # one repost left: its endpoints are free at once


# --- queue repository -------------------------------------------------------------------------------------------


def test_queue_keeps_the_last_state_and_survives_a_torn_line(tmp_path: Path) -> None:
    q = queue(tmp_path)
    assert q.add(["1", "2"]) == 2 and q.add(["1", "2"]) == 0
    q.save(q.entries()[0].model_copy(update={"state": QueueState.DONE}))
    q.log_request(record(10.0))
    with q.queue_path.open("a", encoding="utf-8") as f:
        f.write('{"id": "2", "kind": "rep')
    with q.requests_path.open("a", encoding="utf-8") as f:
        f.write('{"at": 11')
    again = queue(tmp_path)
    assert [(e.id, e.state) for e in again.entries()] == [("1", QueueState.DONE), ("2", QueueState.PENDING)]
    again.save(again.entries()[1].model_copy(update={"source_id": "77"}))
    again.log_request(record(12.0))
    third = queue(tmp_path)
    assert third.entries()[1].source_id == "77"
    assert [r.at for r in third.requests()] == [10.0, 12.0] and [r.at for r in third.requests(since=11.0)] == [12.0]


def test_a_complete_line_that_is_not_a_valid_entry_stops_the_load(tmp_path: Path) -> None:
    for line in (
        '{"id": "500", "state": "pending", "source_id": "../../../tweets/999"}',
        '{"id": "1/../2", "state": "pending"}',
        '{"id": "500", "state": "done", "kind": "post"}',
    ):
        q = queue(tmp_path)
        q.add(["1"])
        with q.queue_path.open("a", encoding="utf-8") as f:
            f.write(line + "\n")
        with pytest.raises(AppError) as e:
            queue(tmp_path)
        assert e.value.code == ErrorCode.DELETION_QUEUE_INVALID
        q.queue_path.unlink()
    q = queue(tmp_path)
    q.requests_path.parent.mkdir(parents=True, exist_ok=True)
    q.requests_path.write_text('{"at": 1, "kind": "delete_post", "outcome": "ok", "extra": 1}\n', encoding="utf-8")
    with pytest.raises(AppError) as e:
        q.requests()
    assert e.value.code == ErrorCode.DELETION_QUEUE_INVALID


def mode(path: Path) -> int:
    return stat.S_IMODE(path.stat().st_mode)


def test_account_state_is_owner_only_and_existing_files_are_tightened(archive: Archive, tmp_path: Path) -> None:
    paths = PathSettings(resources_dir=tmp_path, workspace_dir=tmp_path / "workspace")
    folder = WorkspaceService.account_dir(paths, archive.account_id)
    folder.mkdir(parents=True, mode=0o755)
    folder.chmod(0o755)
    (folder / "queue.jsonl").write_text("", encoding="utf-8")
    (folder / "queue.jsonl").chmod(0o644)
    q = DeletionQueueRepository(folder)
    sel = selection(archive, ARABIC_POST, ARABIZI_REPLY)
    prepared = prepare(sel, archive, q, "delete 2 posts", WorkspaceService.backup_dir(paths, archive.account_id))
    q.log_request(record(1.0))
    q.unlock()
    account = WorkspaceService.account_dir(paths, archive.account_id)
    assert account == tmp_path / "workspace" / "accounts" / "4242"
    for d in (account, prepared.backup_dir.parent, prepared.backup_dir, prepared.backup_dir / "selected" / "data"):
        assert mode(d) == 0o700, d
    files = [q.queue_path, q.requests_path, q.lock_path, *[p for p in prepared.backup_dir.rglob("*") if p.is_file()]]
    assert len(files) == 6
    for f in files:
        assert mode(f) == 0o600, f


def test_workspace_paths_live_under_the_workspace_and_refuse_bad_ids(tmp_path: Path) -> None:
    paths = PathSettings(resources_dir=tmp_path, workspace_dir=tmp_path / "ws")
    account = tmp_path / "ws" / "accounts" / "841716226211205197"
    assert WorkspaceService.account_dir(paths, "841716226211205197") == account
    assert WorkspaceService.project_path(paths, "841716226211205197") == account / "project.json"
    assert WorkspaceService.label_cache_dir(paths, "841716226211205197") == account / "cache"
    assert WorkspaceService.backup_dir(paths, "841716226211205197") == account / "backups"
    assert WorkspaceService.cache_dir(paths) == tmp_path / "ws" / "cache"
    assert WorkspaceService.cache_dir(paths.model_copy(update={"cache_dir": tmp_path / "c"})) == tmp_path / "c"
    assert WorkspaceService.export_dir(paths) == tmp_path / "ws" / "export"
    for bad in ("", "../4242", "4242/..", "42 42", "1" * 21, "٤٢٤٢"):
        with pytest.raises(AppError) as e:
            WorkspaceService.account_dir(paths, bad)
        assert e.value.code == ErrorCode.ACCOUNT_ID_INVALID
    assert not (tmp_path / "ws").exists()  # paths only: nothing is created until something is written


# --- pacers ------------------------------------------------------------------------------------------------------


def test_api_pacer_spaces_each_endpoint_and_honors_headers() -> None:
    pacer = ApiPacer(X_API, [record(100.0)])
    assert pacer.ready_at(RequestKind.DELETE_POST) == 118.0
    assert pacer.ready_at(RequestKind.UNREPOST) == 0.0  # its own window
    pacer.record(record(118.0, rate=RateLimitInfo(remaining=0, reset_at=500.0)))
    assert pacer.ready_at(RequestKind.DELETE_POST) == 505.0
    pacer.record(record(505.0, outcome=StepOutcome.RATE_LIMITED, rate=RateLimitInfo(reset_at=400.0)))
    assert pacer.ready_at(RequestKind.DELETE_POST) == 523.0  # a reset in the past never shortens the spacing


def test_browser_pacer_pauses_and_caps() -> None:
    s = BrowserDeletionSettings(max_per_hour=5, max_per_day=7, long_pause_every=3, long_pause_s=60)
    pacer = BrowserPacer(s, [], lambda low, high: low)
    at, times = 0.0, []
    for _ in range(8):
        at = max(at, pacer.ready_at(RequestKind.BROWSER_ACTION))
        times.append(at)
        pacer.record(record(at, RequestKind.BROWSER_ACTION))
    assert times[:3] == [0.0, 4.0, 8.0] and times[3] == 8.0 + 60  # long pause after every 3
    assert times[5] == times[0] + HOUR_S  # the 6th waits for the hourly cap
    assert times[7] == times[0] + DAY_S  # the 8th waits for the daily cap
    rebuilt = BrowserPacer(s, [record(t, RequestKind.BROWSER_ACTION) for t in times[:5]], lambda low, high: low)
    assert rebuilt.ready_at(RequestKind.BROWSER_ACTION) == times[0] + HOUR_S  # caps hold across a restart


# --- keychain --------------------------------------------------------------------------------------------------


def test_credentials_and_token_live_in_the_keychain(monkeypatch: pytest.MonkeyPatch) -> None:
    secrets = Settings().secrets
    assert XAuthService.credentials(X_API, secrets) is None
    XAuthService.save_token(XToken(access_token=SecretStr("old")), secrets)
    XAuthService.save_credentials(XCredentials(client_id=SecretStr("cid"), client_secret=SecretStr("sec")), secrets)
    assert XAuthService.token(secrets) is None  # new app, new sign-in
    creds = XAuthService.credentials(X_API, secrets)
    assert creds is not None and creds.client_id == SecretStr("cid") and creds.client_secret == SecretStr("sec")
    token = XToken(access_token=SecretStr("a"), refresh_token=SecretStr("r"), expires_at=123.0)
    XAuthService.save_token(token, secrets)
    assert XAuthService.token(secrets) == token
    closed = XClient(
        XApiSettings(api_base=f"http://127.0.0.1:{free_port()}"), creds, None, SystemClock(), lambda t: None
    )
    XAuthService.sign_out(closed, secrets)  # X cannot be reached: the revoke fails, the local delete happens
    closed.close()
    assert XAuthService.token(secrets) is None
    monkeypatch.setenv("ERASE_X_API__CLIENT_ID", "from-env")
    env = XAuthService.credentials(Settings().x_api, secrets)
    assert env is not None and env.client_id == SecretStr("from-env")
