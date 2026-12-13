"""The Delete screen on the synthetic small archive: both estimates, the dry run with post text, the safety checks,
and a real run against a local X server shared by two sessions. Nothing reaches the real X."""

import re
import shutil
import threading
import time
from collections.abc import Iterator
from pathlib import Path

import pytest
import streamlit as st
from pydantic import SecretStr
from streamlit.testing.v1 import AppTest
from x_fakes import FakeClock, FakeX, Recorded, Reply, serve_x

from erase_proto.config import Settings
from erase_proto.enums.review import Mark
from erase_proto.schemas.deletion import XCredentials, XToken
from erase_proto.services.x_auth_service import XAuthService
from erase_proto.ui.components import md

APP = Path(__file__).resolve().parents[1] / "src" / "erase_proto" / "ui" / "app.py"
SYNTHETIC_SMALL = Path(__file__).resolve().parents[2] / "fixtures" / "synthetic" / "small"
SYNTHETIC_ID = "841716226211205197"


@pytest.fixture(autouse=True)
def isolated_app(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    monkeypatch.setenv("ERASE_PATHS__CACHE_DIR", str(tmp_path / "cache"))
    monkeypatch.setenv("ERASE_PATHS__WORKSPACE_DIR", str(tmp_path / "workspace"))
    st.cache_resource.clear()
    yield
    st.cache_resource.clear()


def _click(at: AppTest, label: str) -> AppTest:
    for b in at.button:
        if b.label == label:
            return b.click().run()
    raise AssertionError(f"no button {label!r}: {[b.label for b in at.button]}")


def _errors(at: AppTest) -> list[str]:
    return [e.value for e in at.error]


def _mark(at: AppTest, which: int) -> None:
    at.switch_page("screens/categories.py").run()
    [r for r in at.radio if r.key and r.key.startswith("mk_") and not r.key.endswith("none")][which].set_value(
        "delete"
    ).run()
    at.switch_page("screens/delete.py").run()
    assert not at.exception and not at.error, (at.exception, _errors(at))


def _loaded(archive: Path, *marked: int) -> AppTest:
    at = AppTest.from_file(str(APP), default_timeout=60).run()
    at.text_input(key="archive_input").input(str(archive)).run()
    at.radio(key="embedder_kind").set_value("offline").run()
    at = _click(at, "Load")
    at = _click(at, "Compute categories")
    for which in marked:
        _mark(at, which)
    at.switch_page("screens/delete.py").run()
    return at


def _to_delete(at: AppTest) -> int:
    line = next(m.value for m in at.markdown if m.value.startswith("To delete:"))
    return int(line.removeprefix("To delete: ").split(" ")[0])


@pytest.fixture
def archive(tmp_path: Path) -> Path:
    path = tmp_path / "archive"
    shutil.copytree(SYNTHETIC_SMALL, path)
    return path


def test_delete_screen_shows_both_estimates_and_dry_runs(archive: Path, tmp_path: Path) -> None:
    at = _loaded(archive, 0)
    assert not at.exception and not at.error, (at.exception, _errors(at))

    assert _to_delete(at) > 0
    markdown = [m.value for m in at.markdown]
    assert "**X API (your developer app)**" in markdown and "**Browser (x.com, free)**" in markdown
    # Dollars and URLs are escaped, so two $ in one line never render as LaTeX and no URL becomes a link.
    cost = next(m for m in markdown if m.startswith("Cost\\: about "))
    assert re.fullmatch(r"Cost\\: about \\\$\d+\\\.\d\d to \\\$\d+\\\.\d\d", cost), cost
    assert "Cost: $0" in markdown
    assert sum(1 for m in markdown if m.startswith("Time: about ")) == 2
    assert any(
        md("Prices verified 2026-12-13 on https://docs.x.com/x-api/getting-started/pricing") in c.value
        for c in at.caption
    )
    assert not any("](" in m for m in markdown)
    plan = at.dataframe[2].value  # the two estimate tables, then the dry run
    assert list(plan.columns) == ["id", "kind", "text", "action"] and len(plan) > 0
    assert all(isinstance(t, str) for t in plan["text"]) and any(plan["text"])  # each post's text, as plain text
    assert any(b.label == "Start or resume" and b.disabled for b in at.button)  # dry run until Execute is on

    # API: a real run needs a sign-in first. The confirmation step lists the posts with their text.
    at.toggle(key="delete_execute").set_value(True).run()
    confirm = at.dataframe[3].value
    assert list(confirm.columns) == ["id", "kind", "text"] and list(confirm["text"]) == list(plan["text"])
    at.text_input(key="delete_phrase").input("delete them").run()
    at = _click(at, "Start or resume")
    assert _errors(at) == ["Your X sign-in is missing, expired or was revoked. Sign in again, then resume."]

    # Browser: the warning box, then the exact phrase.
    at.radio(key="delete_method").set_value("browser").run()
    at = _click(at, "Start or resume")
    assert _errors(at) == ["Read the browser method warning and tick the box first."]
    at.checkbox(key="delete_browser_risk").check().run()
    at = _click(at, "Start or resume")
    assert _errors(at) == ["The confirmation phrase does not match. Nothing was deleted."]
    assert any("open https://x.com/synthetic_user/status/" in a for a in at.dataframe[2].value["action"])
    account = tmp_path / "workspace" / "accounts" / SYNTHETIC_ID
    assert not (account / "backups").exists() and not (account / "queue.jsonl").exists()  # nothing backed up or queued
    assert not (archive / ".erase").exists()


@pytest.fixture
def x(monkeypatch: pytest.MonkeyPatch) -> Iterator[FakeX]:
    with serve_x(FakeClock()) as fake:
        fake.user_id, fake.username = SYNTHETIC_ID, "synthetic_user"
        monkeypatch.setenv("ERASE_X_API__API_BASE", fake.url)
        secrets = Settings().secrets
        XAuthService.save_credentials(XCredentials(client_id=SecretStr("cid")), secrets)
        XAuthService.save_token(XToken(access_token=SecretStr("a1"), refresh_token=SecretStr("r1")), secrets)
        yield fake


def test_a_started_run_clears_the_confirmation_and_every_session_sees_it(archive: Path, x: FakeX) -> None:
    release = threading.Event()

    def hold_deletes(req: Recorded) -> Reply | None:
        if req.method == "DELETE":
            release.wait(10)  # keeps the run going while the test looks at it
        return None

    x.route = hold_deletes
    at = _loaded(archive, 0)
    at.toggle(key="delete_execute").set_value(True).run()
    at.text_input(key="delete_phrase").input(f"delete {_to_delete(at)} posts").run()

    # The selection changes after the phrase was typed (as loading a project from the sidebar does): one post swapped
    # for another, so the count and the phrase still match. Starting needs the phrase again.
    selected = list(at.dataframe[2].value["id"])
    review = at.session_state["review"]
    review.post_marks[selected[0]] = Mark.KEEP
    review.post_marks[next(p.id for p in at.session_state["archive"].posts if p.id not in selected)] = Mark.DELETE
    at.run()
    assert _to_delete(at) == len(selected) and list(at.dataframe[2].value["id"]) != selected
    changed = "The selection changed after you typed the phrase. Check what will be deleted and type the phrase again."
    assert [w.value for w in at.warning] == [changed] and at.text_input(key="delete_phrase").value == ""
    at = _click(at, "Start or resume")
    assert _errors(at) == ["The confirmation phrase does not match. Nothing was deleted."]
    assert x.requests == []
    at.text_input(key="delete_phrase").input(f"delete {_to_delete(at)} posts").run()
    at = _click(at, "Start or resume")
    assert not at.exception and not at.error, (at.exception, _errors(at))
    assert at.toggle(key="delete_execute").value is False and at.text_input(key="delete_phrase").value == ""

    # Another tab, or a reload: a new session finds the run, cannot start a second one, and can stop it.
    other = _loaded(archive)
    assert any(i.value.startswith("Running") for i in other.info)
    assert any(b.label == "Start or resume" and b.disabled for b in other.button)
    other = _click(other, "Stop")
    release.set()
    deadline = time.monotonic() + 10
    while not any(w.value.startswith("Stopped") for w in other.warning) and time.monotonic() < deadline:
        time.sleep(0.2)
        other.run()
    assert any(w.value.startswith("Stopped") for w in other.warning)
    assert [r.path for r in x.api()][0] == "/2/users/me"
