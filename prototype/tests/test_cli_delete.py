"""`erase-proto delete` end to end against a local X server, with the keychain isolated by conftest."""

import json
from collections.abc import Iterator
from pathlib import Path

import pytest
from pydantic import SecretStr
from x_fakes import FakeClock, FakeX, Recorded, Reply, serve_x

from erase_proto.cli import delete_command
from erase_proto.config import Settings
from erase_proto.enums.deletion import QueueState
from erase_proto.repositories.deletion_queue_repository import DeletionQueueRepository
from erase_proto.repositories.resource_repository import ResourceRepository
from erase_proto.schemas.archive import Archive
from erase_proto.schemas.deletion import XCredentials, XToken
from erase_proto.services.archive_service import ArchiveService
from erase_proto.services.export_service import ExportService
from erase_proto.services.text_service import TextService
from erase_proto.services.x_auth_service import XAuthService

ARABIC_POST, ARABIZI_REPLY, REPOST = "1700000000000000002", "1700000000000000003", "1700000000000000004"


@pytest.fixture
def clock() -> FakeClock:
    return FakeClock()


@pytest.fixture
def x(clock: FakeClock, monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> Iterator[FakeX]:
    with serve_x(clock) as fake:
        fake.sources = {REPOST: "555"}
        monkeypatch.setenv("ERASE_X_API__API_BASE", fake.url)
        monkeypatch.setenv("ERASE_PATHS__WORKSPACE_DIR", str(tmp_path / "workspace"))
        yield fake


@pytest.fixture
def selection_file(archive: Archive, tmp_path: Path) -> Path:
    path = tmp_path / "selection.json"
    path.write_text(ExportService.json_file(ExportService.selection(archive, [ARABIC_POST, REPOST])), encoding="utf-8")
    return path


def signed_in() -> None:
    secrets = Settings().secrets
    XAuthService.save_credentials(XCredentials(client_id=SecretStr("cid")), secrets)
    XAuthService.save_token(XToken(access_token=SecretStr("a1"), refresh_token=SecretStr("r1")), secrets)


def args(archive_dir: Path, selection_file: Path, *extra: str) -> list[str]:
    return [str(archive_dir), "--selection", str(selection_file), *extra]


def account_dir(tmp_path: Path) -> Path:
    return tmp_path / "workspace" / "accounts" / "4242"


def test_dry_run_by_default_writes_and_sends_nothing(
    archive_dir: Path, selection_file: Path, x: FakeX, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    signed_in()
    assert delete_command(args(archive_dir, selection_file)) == 0
    out = capsys.readouterr().out
    assert "To delete: 2 (1 posts, 0 replies, 1 reposts)" in out and "Cost: about $0.03 to $0.04" in out
    assert "الحمد لله على كل حال، يوم جميل في الجامعة" in out  # the post text, not only its id
    assert "Large language models are changing how we write code" in out
    assert "Dry run: nothing was deleted" in out
    assert x.requests == [] and not (archive_dir / ".erase").exists() and not account_dir(tmp_path).exists()


def test_archive_text_reaches_the_terminal_without_control_characters(
    archive_dir: Path, tmp_path: Path, x: FakeX, capsys: pytest.CaptureFixture[str]
) -> None:
    tweets = archive_dir / "data" / "tweets.js"
    planted = "@friend_1 @other_2 ana msh 3aref\\u001b]0;pwned\\u0007\\u001b[2J leh keda\\nمع سطر"
    tweets.write_text(
        tweets.read_text(encoding="utf-8").replace("@friend_1 @other_2 ana msh 3aref leh keda", planted),
        encoding="utf-8",
    )
    archive = ArchiveService.load(
        archive_dir,
        TextService.lexicon(ResourceRepository.load_word_lists(Settings().paths.resources_dir)),
        Settings().upload,
    )
    path = tmp_path / "arabizi.json"
    path.write_text(ExportService.json_file(ExportService.selection(archive, [ARABIZI_REPLY])), encoding="utf-8")
    assert delete_command(args(archive_dir, path)) == 0
    out = capsys.readouterr().out
    assert "ana msh 3aref ]0;pwned  [2J leh keda مع سطر" in out
    assert not any(ch in out for ch in "\x1b\x07")


def test_a_wrong_phrase_deletes_nothing(
    archive_dir: Path, selection_file: Path, x: FakeX, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    signed_in()
    assert delete_command(args(archive_dir, selection_file, "--execute"), input_fn=lambda p: "delete 3 posts") == 1
    assert "does not match" in capsys.readouterr().err
    assert x.requests == [] and not (archive_dir / ".erase").exists()
    assert not (account_dir(tmp_path) / "backups").exists() and not (account_dir(tmp_path) / "queue.jsonl").exists()
    assert DeletionQueueRepository(account_dir(tmp_path)).lock()  # the refusal released the lock


def test_a_run_holding_the_account_blocks_the_command(
    archive_dir: Path, selection_file: Path, x: FakeX, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    signed_in()
    holder = DeletionQueueRepository(account_dir(tmp_path))  # a run in the app holds the account
    holder.lock()
    code = delete_command(args(archive_dir, selection_file, "--execute"), input_fn=lambda p: "delete 2 posts")
    assert code == 1 and "already going" in capsys.readouterr().err
    assert x.requests == [] and not (account_dir(tmp_path) / "backups").exists()
    holder.unlock()


def test_execute_backs_up_first_then_deletes_everything(
    archive_dir: Path,
    selection_file: Path,
    x: FakeX,
    clock: FakeClock,
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
) -> None:
    signed_in()
    # State planted next to the archive (review finding 3) is never read: this line would turn the unrepost into
    # DELETE /2/tweets/999 and mark the Arabic post done.
    planted = archive_dir / ".erase" / "delete"
    planted.mkdir(parents=True)
    (planted / "queue-4242.jsonl").write_text(
        json.dumps(
            {"id": REPOST, "kind": "repost", "state": "pending", "source_id": "../../../tweets/999", "looked_up": True}
        )
        + "\n"
        + json.dumps({"id": ARABIC_POST, "kind": "post", "state": "done"})
        + "\n",
        encoding="utf-8",
    )
    backups = account_dir(tmp_path) / "backups"
    backup_seen: list[bool] = []

    def route(req: Recorded) -> Reply | None:
        backup_seen.append(any(backups.glob("backup-*/selected/data/tweets.js")))
        return None

    x.route = route
    code = delete_command(
        args(archive_dir, selection_file, "--execute"), input_fn=lambda p: "delete 2 posts", clock=clock
    )
    assert code == 0, capsys.readouterr()
    assert backup_seen and all(backup_seen)  # the backup existed before the first request
    assert [r.path for r in x.api()] == [
        "/2/users/me",
        f"/2/tweets/{ARABIC_POST}",
        "/2/tweets",
        "/2/users/4242/retweets/555",
    ]
    queue = DeletionQueueRepository(account_dir(tmp_path))
    assert {e.id: e.state for e in queue.entries()} == {ARABIC_POST: QueueState.DONE, REPOST: QueueState.DONE}
    out = capsys.readouterr().out
    assert "done 2, gone 0, failed 0, remaining 0" in out
    assert "revoke the app's access" in out
    backup = next(backups.glob("backup-*"))
    selected = (backup / "selected" / "data" / "tweets.js").read_text(encoding="utf-8")
    assert "الحمد لله" in selected and json.loads(selected.partition("=")[2])[0]["tweet"]["id_str"] == ARABIC_POST


def test_another_account_stops_before_deleting(
    archive_dir: Path, selection_file: Path, x: FakeX, clock: FakeClock, capsys: pytest.CaptureFixture[str]
) -> None:
    signed_in()
    x.user_id = "999"
    code = delete_command(
        args(archive_dir, selection_file, "--execute"), input_fn=lambda p: "delete 2 posts", clock=clock
    )
    assert code == 1 and "does not own this archive" in capsys.readouterr().err
    assert [r.path for r in x.api()] == ["/2/users/me"]


def test_no_app_credentials(
    archive_dir: Path, selection_file: Path, x: FakeX, capsys: pytest.CaptureFixture[str]
) -> None:
    assert delete_command(args(archive_dir, selection_file, "--execute"), input_fn=lambda p: "delete 2 posts") == 1
    assert "client id" in capsys.readouterr().err and x.requests == []
