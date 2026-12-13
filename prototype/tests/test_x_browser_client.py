"""The browser method against static pages on 127.0.0.1 that copy the structure the selectors expect, driven by real
headless Chromium. Nothing here opens x.com. Opt in with ERASE_BROWSER_TESTS=1."""

import os
import re
import stat
import threading
from collections.abc import Iterator
from contextlib import contextmanager
from functools import partial
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

import pytest
from x_fakes import OWNER_HANDLE, FakeClock, archive_of

from erase_proto.clients.x_browser_client import XBrowserClient
from erase_proto.enums.deletion import QueueState, RunStatus, StepOutcome
from erase_proto.enums.health import HealthStatus
from erase_proto.enums.post import PostKind
from erase_proto.errors import AppError, ErrorCode
from erase_proto.repositories.deletion_queue_repository import DeletionQueueRepository
from erase_proto.schemas.export import Selection, SelectionItem
from erase_proto.schemas.settings import BrowserDeletionSettings
from erase_proto.services.deletion_service import DeletionService

pytestmark = pytest.mark.skipif(
    os.environ.get("ERASE_BROWSER_TESTS") != "1",
    reason="drives real headless Chromium; set ERASE_BROWSER_TESTS=1 after `uv run playwright install chromium`",
)

POST_PAGE = """<!doctype html><html><body><main><div data-testid="primaryColumn">
<article data-testid="tweet">
  <a href="/{handle}">Erase Test</a> <a href="/{handle}/status/{id}"><time>Jan 15</time></a>
  <div dir="auto">{text}</div>
  {caret}
</article>
<div id="menu" role="menu" hidden>
  <div role="menuitem">Pin to your profile</div><div role="menuitem">Delete</div>
</div>
<div id="sheet" hidden><button data-testid="confirmationSheetConfirm">Delete</button></div>
</div></main>
<script>
const caret = document.querySelector('[data-testid="caret"]');
if (caret) caret.onclick = () => document.getElementById('menu').hidden = false;
document.querySelectorAll('[role="menuitem"]')[1].onclick = () => document.getElementById('sheet').hidden = false;
document.querySelector('[data-testid="confirmationSheetConfirm"]').onclick = async () => {{
  await fetch('/api/delete/{id}', {{method: 'POST'}});
  document.querySelector('article').remove();
}};
</script></body></html>"""

SOURCE_PAGE = """<!doctype html><html><body><main><div data-testid="primaryColumn">
<article data-testid="tweet">
  <a href="/someone">Someone</a> <a href="/someone/status/{id}"><time>Mar 3</time></a>
  <div dir="auto">نص عربي and some English</div>
  <button data-testid="{button}">Repost</button>
</article>
<div id="menu" role="menu" hidden><div role="menuitem" data-testid="unretweetConfirm">Undo repost</div></div>
</div></main>
<script>
const button = document.querySelector('[data-testid="unretweet"]');
if (button) button.onclick = () => document.getElementById('menu').hidden = false;
document.querySelector('[data-testid="unretweetConfirm"]').onclick = async () => {{
  await fetch('/api/unretweet/{id}', {{method: 'POST'}});
  document.getElementById('menu').hidden = true;
  button.setAttribute('data-testid', 'retweet');
}};
</script></body></html>"""

GONE_PAGE = """<!doctype html><html><body><main><div data-testid="primaryColumn">
<div data-testid="error-detail">Hmm...this page doesn’t exist. Try searching for something else.</div>
</div></main></body></html>"""

HOME_PAGE = """<!doctype html><html><body><nav>
<a data-testid="AppTabBar_Profile_Link" href="/{handle}">Profile</a></nav>
<main><div data-testid="primaryColumn"></div></main></body></html>"""

LOGIN_PAGE = """<!doctype html><html><body><h1>Sign in to X</h1>
<input autocomplete="username" name="text"></body></html>"""

NOTICE_PAGE = """<!doctype html><html><body><main><div data-testid="primaryColumn">
<div>{notice}</div></div></main></body></html>"""


class FakeSite:
    """The x.com pages the browser method visits, for one account."""

    def __init__(self, clock: FakeClock) -> None:
        self.clock = clock
        self.handle = OWNER_HANDLE
        self.deleted: set[str] = set()
        self.sources = {"901": "555"}  # repost id -> reposted post id
        self.unreposted: set[str] = set()
        self.signed_out = False
        self.no_caret: set[str] = set()
        self.ignores_delete: set[str] = set()
        self.notices: dict[str, str] = {}  # post id -> notice text shown instead of the post
        self.challenged: set[str] = set()
        self.limited: set[str] = set()
        self.post_text = "Shipping a CLI today 🚀 Rate limit exceeded? slow down, unusual activity — يا سلام"
        self.visits: list[tuple[float, str]] = []
        self.url = ""

    def page(self, method: str, path: str) -> tuple[int, dict[str, str], str]:
        if method == "POST":
            if m := re.fullmatch(r"/api/delete/(\d+)", path):
                if m.group(1) not in self.ignores_delete:
                    self.deleted.add(m.group(1))
            elif m := re.fullmatch(r"/api/unretweet/(\d+)", path):
                self.unreposted.add(m.group(1))
            return 200, {}, "{}"
        self.visits.append((self.clock.now(), path))
        if self.signed_out and not path.startswith("/i/flow/login"):
            return 302, {"location": "/i/flow/login"}, ""
        if path == "/i/flow/login":
            return 200, {}, LOGIN_PAGE
        if path == "/home":
            return 200, {}, HOME_PAGE.format(handle=self.handle)
        if path == "/account/access":
            return 200, {}, NOTICE_PAGE.format(notice="Verify it’s you to continue.")
        if m := re.fullmatch(r"/someone/status/(\d+)", path):
            button = "retweet" if m.group(1) in self.unreposted else "unretweet"
            return 200, {}, SOURCE_PAGE.format(id=m.group(1), button=button)
        m = re.fullmatch(rf"/{self.handle}/status/(\d+)", path)
        if m is None:
            return 404, {}, GONE_PAGE
        post_id = m.group(1)
        if post_id in self.limited:
            return 429, {}, NOTICE_PAGE.format(notice="Rate limit exceeded")
        if post_id in self.challenged:
            return 302, {"location": "/account/access"}, ""
        if post_id in self.notices:
            return 200, {}, NOTICE_PAGE.format(notice=self.notices[post_id])
        if post_id in self.sources:
            return 302, {"location": f"/someone/status/{self.sources[post_id]}"}, ""
        if post_id in self.deleted:
            return 200, {}, GONE_PAGE
        caret = "" if post_id in self.no_caret else '<button data-testid="caret" aria-label="More">⋯</button>'
        return 200, {}, POST_PAGE.format(handle=self.handle, id=post_id, text=self.post_text, caret=caret)


@contextmanager
def serve_site(clock: FakeClock) -> Iterator[FakeSite]:
    site = FakeSite(clock)

    class Handler(BaseHTTPRequestHandler):
        def _handle(self) -> None:
            status, headers, body = site.page(self.command, self.path.split("?")[0])
            payload = body.encode("utf-8")
            self.send_response(status)
            self.send_header("content-type", "text/html; charset=utf-8")
            self.send_header("content-length", str(len(payload)))
            for k, v in headers.items():
                self.send_header(k, v)
            self.end_headers()
            self.wfile.write(payload)

        do_GET = do_POST = _handle  # noqa: N815

        def log_message(self, format: str, *args: Any) -> None:
            return

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    site.url = f"http://127.0.0.1:{server.server_address[1]}"
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        yield site
    finally:
        server.shutdown()
        server.server_close()


@pytest.fixture
def clock() -> FakeClock:
    return FakeClock()


@pytest.fixture
def site(clock: FakeClock) -> Iterator[FakeSite]:
    with serve_site(clock) as s:
        yield s


@pytest.fixture
def browser(site: FakeSite, tmp_path: Path) -> Iterator[XBrowserClient]:
    settings = BrowserDeletionSettings(site_url=site.url, headless=True, page_timeout_s=3)
    client = XBrowserClient(settings, tmp_path / "profile")
    if client.health() != HealthStatus.OK:
        client.close()
        pytest.skip("Chromium is not installed; run `uv run playwright install chromium`")
    yield client
    client.close()


def stop_code(call: Any) -> ErrorCode:
    with pytest.raises(AppError) as e:
        call()
    return e.value.code


def test_reads_the_signed_in_handle_and_keeps_the_profile_owner_only(browser: XBrowserClient, tmp_path: Path) -> None:
    assert browser.signed_in_handle() == OWNER_HANDLE
    assert stat.S_IMODE((tmp_path / "profile").stat().st_mode) == 0o700  # it holds the X session cookies


def test_ids_and_handles_that_are_not_x_ones_never_reach_a_url_or_selector(
    browser: XBrowserClient, site: FakeSite
) -> None:
    for handle, post_id in ((OWNER_HANDLE, "../../home"), (OWNER_HANDLE, '1"],a[href'), ("a/b", "101"), ("", "101")):
        assert stop_code(partial(browser.delete_post, handle, post_id)) == ErrorCode.X_ID_INVALID
        assert stop_code(partial(browser.undo_repost, handle, post_id)) == ErrorCode.X_ID_INVALID
    assert site.visits == [] and site.deleted == set()


def test_a_handle_that_is_not_an_x_handle_stops(browser: XBrowserClient, site: FakeSite) -> None:
    site.handle = "erase_test/status"
    assert stop_code(browser.signed_in_handle) == ErrorCode.BROWSER_SELECTOR_MISSING


def test_deletes_a_post_and_verifies_it_is_gone(browser: XBrowserClient, site: FakeSite) -> None:
    result = browser.delete_post(OWNER_HANDLE, "101")
    assert result.outcome == StepOutcome.OK and site.deleted == {"101"}
    # The post's own text quotes notices; only text outside posts can stop a run.
    assert browser.delete_post(OWNER_HANDLE, "101").outcome == StepOutcome.GONE


def test_undoes_a_repost_shown_as_its_source(browser: XBrowserClient, site: FakeSite) -> None:
    assert browser.undo_repost(OWNER_HANDLE, "901").outcome == StepOutcome.OK
    assert site.unreposted == {"555"}
    assert browser.undo_repost(OWNER_HANDLE, "901").outcome == StepOutcome.GONE


def test_a_missing_button_or_a_post_that_stays_fails_the_item(browser: XBrowserClient, site: FakeSite) -> None:
    site.no_caret = {"102"}
    site.ignores_delete = {"103"}
    missing = browser.delete_post(OWNER_HANDLE, "102")
    assert (missing.outcome, missing.error) == (StepOutcome.FAILED, ErrorCode.BROWSER_SELECTOR_MISSING)
    stayed = browser.delete_post(OWNER_HANDLE, "103")
    assert (stayed.outcome, stayed.error) == (StepOutcome.FAILED, ErrorCode.BROWSER_NOT_VERIFIED)


def test_login_challenge_limit_and_error_pages_stop(browser: XBrowserClient, site: FakeSite) -> None:
    site.challenged = {"201"}
    site.notices = {"202": "Your account is locked.", "203": "Something went wrong. Try reloading."}
    site.limited = {"204"}
    assert stop_code(lambda: browser.delete_post(OWNER_HANDLE, "201")) == ErrorCode.BROWSER_CHALLENGE
    assert stop_code(lambda: browser.delete_post(OWNER_HANDLE, "202")) == ErrorCode.BROWSER_CHALLENGE
    assert stop_code(lambda: browser.delete_post(OWNER_HANDLE, "203")) == ErrorCode.BROWSER_ERROR_PAGE
    assert stop_code(lambda: browser.delete_post(OWNER_HANDLE, "204")) == ErrorCode.BROWSER_RATE_LIMITED
    site.signed_out = True
    assert stop_code(browser.signed_in_handle) == ErrorCode.BROWSER_LOGIN_REQUIRED
    assert stop_code(lambda: browser.delete_post(OWNER_HANDLE, "205")) == ErrorCode.BROWSER_LOGIN_REQUIRED
    assert site.deleted == set()


def run_browser(
    tmp_path: Path, browser: XBrowserClient, clock: FakeClock, *items: tuple[str, PostKind]
) -> tuple[RunStatus, ErrorCode | None, dict[str, QueueState]]:
    archive = archive_of(*items)
    sel = Selection(
        account_id=archive.account_id,
        username=OWNER_HANDLE,
        generated_at="2026-12-13T00:00:00Z",
        items=[SelectionItem(id=i, kind=k, repost_of_handle=None) for i, k in items],
    )
    queue = DeletionQueueRepository(tmp_path / "delete")
    queue.add([i for i, _ in items])
    settings = BrowserDeletionSettings(long_pause_every=2, long_pause_s=60)
    runner = DeletionService.browser_runner(browser, queue, sel, archive, clock, settings, lambda low, high: low)
    state = runner.run()
    return state.status, state.stop_code, {e.id: e.state for e in queue.entries()}


def test_runner_paces_every_action(tmp_path: Path, browser: XBrowserClient, site: FakeSite, clock: FakeClock) -> None:
    status, _, states = run_browser(
        tmp_path, browser, clock, ("101", PostKind.POST), ("901", PostKind.REPOST), ("102", PostKind.REPLY)
    )
    assert status == RunStatus.FINISHED and set(states.values()) == {QueueState.DONE}
    starts = [at for at, path in site.visits if path == "/home" or path.startswith(f"/{OWNER_HANDLE}/status/")]
    firsts = sorted(set(starts))  # each action's first page load (its verify reload has the same time)
    assert [b - a for a, b in zip(firsts, firsts[1:], strict=False)] == [4.0, 60.0, 4.0]  # pause, long pause, pause


def test_runner_stops_on_a_challenge_and_keeps_the_rest(
    tmp_path: Path, browser: XBrowserClient, site: FakeSite, clock: FakeClock
) -> None:
    site.challenged = {"102"}
    status, code, states = run_browser(
        tmp_path, browser, clock, ("101", PostKind.POST), ("102", PostKind.POST), ("103", PostKind.POST)
    )
    assert (status, code) == (RunStatus.HALTED, ErrorCode.BROWSER_CHALLENGE)
    assert states == {"101": QueueState.DONE, "102": QueueState.PENDING, "103": QueueState.PENDING}


def test_runner_refuses_another_account(
    tmp_path: Path, browser: XBrowserClient, site: FakeSite, clock: FakeClock
) -> None:
    site.handle = "someone_else"
    status, code, states = run_browser(tmp_path, browser, clock, ("101", PostKind.POST))
    assert (status, code) == (RunStatus.HALTED, ErrorCode.X_OWNER_MISMATCH)
    assert [path for _, path in site.visits] == ["/home"] and set(states.values()) == {QueueState.PENDING}


def test_three_missing_selectors_in_a_row_stop(
    tmp_path: Path, browser: XBrowserClient, site: FakeSite, clock: FakeClock
) -> None:
    site.no_caret = {"101", "102", "103"}
    status, code, states = run_browser(
        tmp_path, browser, clock, *[(i, PostKind.POST) for i in ("101", "102", "103", "104")]
    )
    assert (status, code) == (RunStatus.HALTED, ErrorCode.DELETION_TOO_MANY_ERRORS)
    assert states["104"] == QueueState.PENDING and states["101"] == QueueState.FAILED
