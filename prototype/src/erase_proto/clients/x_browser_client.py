import logging
import subprocess
import sys
import time
import urllib.parse
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from playwright.sync_api import BrowserContext, Locator, Page, Playwright, sync_playwright
from playwright.sync_api import Error as PlaywrightError
from playwright.sync_api import TimeoutError as PlaywrightTimeoutError

from erase_proto.clients import x_browser_selectors as sel
from erase_proto.enums.deletion import BrowserPageState, StepOutcome
from erase_proto.enums.health import HealthStatus
from erase_proto.errors import AppError, ErrorCode
from erase_proto.repositories.private_files import PrivateFiles
from erase_proto.schemas.deletion import BrowserActionResult
from erase_proto.schemas.settings import BrowserDeletionSettings
from erase_proto.schemas.validation import is_x_handle, is_x_id

logger = logging.getLogger(__name__)

_POLL_MS = 250
_STOP_CODES = {
    BrowserPageState.LOGIN: ErrorCode.BROWSER_LOGIN_REQUIRED,
    BrowserPageState.CHALLENGE: ErrorCode.BROWSER_CHALLENGE,
    BrowserPageState.RATE_LIMITED: ErrorCode.BROWSER_RATE_LIMITED,
    BrowserPageState.ERROR: ErrorCode.BROWSER_ERROR_PAGE,
}


class XBrowserClient:
    """The X website in a Chromium window the user signs in to themselves (Playwright, sync API).

    The app never types, reads or stores a password, a cookie value or a one-time code, and never touches a CAPTCHA
    or a challenge: it stops and shows the window. Every Playwright call runs on one worker thread, because
    Playwright's sync objects belong to the thread that created them. One page only, never a second tab.
    """

    def __init__(self, settings: BrowserDeletionSettings, profile_dir: Path) -> None:
        self._settings = settings
        self._profile_dir = profile_dir
        self._worker = ThreadPoolExecutor(max_workers=1, thread_name_prefix="x-browser")
        self._playwright: Playwright | None = None
        self._context: BrowserContext | None = None
        self._page: Page | None = None

    def health(self) -> HealthStatus:
        """ok when Playwright's Chromium is installed."""
        return self._run(self._health)

    def install_chromium(self) -> None:
        """Run `playwright install chromium` once (downloads about 150 MB from Playwright's servers)."""
        cmd = [sys.executable, "-m", "playwright", "install", "chromium"]
        try:
            subprocess.run(cmd, check=True, capture_output=True, timeout=self._settings.install_timeout_s)
        except (subprocess.CalledProcessError, subprocess.TimeoutExpired, OSError):
            logger.exception("playwright install chromium failed")
            raise AppError(ErrorCode.BROWSER_INSTALL_FAILED) from None

    def open_sign_in(self) -> None:
        """Open X in the window so the user can sign in there."""
        self._run(self._open_sign_in)

    def signed_in_handle(self) -> str:
        """The handle in the side bar's profile link. Stops on a login page or a challenge."""
        return self._run(self._signed_in_handle)

    def delete_post(self, handle: str, post_id: str) -> BrowserActionResult:
        """Open the post, More, Delete, confirm, then reload to verify it is gone."""
        _require_valid(handle, post_id)
        return self._run(lambda: self._delete_post(handle, post_id))

    def undo_repost(self, handle: str, repost_id: str) -> BrowserActionResult:
        """Open the repost, Undo repost, confirm, then reload to verify."""
        _require_valid(handle, repost_id)
        return self._run(lambda: self._undo_repost(handle, repost_id))

    def show(self) -> None:
        """Bring the window to the front."""
        self._run(lambda: self._ensure_page().bring_to_front())

    def close(self) -> None:
        """Close the window and stop Playwright."""
        self._run(self._close)
        self._worker.shutdown()

    def _run[T](self, call: Callable[[], T]) -> T:
        return self._worker.submit(call).result()

    def _health(self) -> HealthStatus:
        try:
            executable = Path(self._start().chromium.executable_path)
        except PlaywrightError:
            logger.exception("Playwright could not start")
            return HealthStatus.UNAVAILABLE
        return HealthStatus.OK if executable.is_file() else HealthStatus.UNAVAILABLE

    def _start(self) -> Playwright:
        if self._playwright is None:
            self._playwright = sync_playwright().start()
        return self._playwright

    def _ensure_page(self) -> Page:
        if self._page is not None and not self._page.is_closed():
            return self._page
        # The profile holds the X session cookies: owner-only, and tightened if it already exists.
        PrivateFiles.ensure_dir(self._profile_dir)
        try:
            self._context = self._start().chromium.launch_persistent_context(
                str(self._profile_dir), headless=self._settings.headless
            )
        except PlaywrightError as exc:
            logger.exception("Chromium could not be launched")
            missing = "Executable doesn't exist" in str(exc)
            raise AppError(ErrorCode.BROWSER_NOT_INSTALLED if missing else ErrorCode.BROWSER_LAUNCH_FAILED) from None
        page = self._context.pages[0] if self._context.pages else self._context.new_page()
        page.set_default_timeout(self._settings.page_timeout_s * 1000)
        self._page = page
        return page

    def _close(self) -> None:
        if self._context is not None:
            self._context.close()
        if self._playwright is not None:
            self._playwright.stop()
        self._context, self._page, self._playwright = None, None, None

    def _open_sign_in(self) -> None:
        page = self._ensure_page()
        self._goto(page, self._settings.site_url + sel.HOME_PATH)
        page.bring_to_front()

    def _signed_in_handle(self) -> str:
        page = self._ensure_page()
        self._goto(page, self._settings.site_url + sel.HOME_PATH)
        state = self._settle(page, lambda: sel.PROFILE_LINK)
        if state != BrowserPageState.READY:
            raise self._stop(page, state)
        href = page.locator(sel.PROFILE_LINK).first.get_attribute("href") or ""
        handle = urllib.parse.urlparse(href).path.strip("/")
        if not is_x_handle(handle):
            raise self._stop(page, None)
        return handle

    def _delete_post(self, handle: str, post_id: str) -> BrowserActionResult:
        page = self._ensure_page()
        url = f"{self._settings.site_url}/{handle}/status/{post_id}"
        self._goto(page, url)
        state = self._settle(page, lambda: sel.post_article(post_id))
        if state != BrowserPageState.READY:
            return self._not_ready(page, state)
        article = page.locator(sel.post_article(post_id)).first
        try:
            article.locator(sel.MORE_BUTTON).first.click()
            page.locator(sel.MENU_ITEM).filter(has_text=sel.DELETE_MENU_LABEL).first.click()
            page.locator(sel.CONFIRM_BUTTON).first.click()
        except PlaywrightTimeoutError:
            logger.warning("A delete button was not found on the post page")
            return _failed(ErrorCode.BROWSER_SELECTOR_MISSING)
        self._wait_detached(article)
        self._goto(page, url)
        state = self._settle(page, lambda: sel.post_article(post_id))
        if state == BrowserPageState.GONE:
            return BrowserActionResult(outcome=StepOutcome.OK)
        if state in _STOP_CODES:
            raise self._stop(page, state)
        return _failed(ErrorCode.BROWSER_NOT_VERIFIED)

    def _undo_repost(self, handle: str, repost_id: str) -> BrowserActionResult:
        page = self._ensure_page()
        url = f"{self._settings.site_url}/{handle}/status/{repost_id}"
        self._goto(page, url)
        # X shows the reposted post; once the page settles its own id is in the URL.
        state = self._settle(page, lambda: sel.post_article(_shown_id(page, repost_id)))
        if state != BrowserPageState.READY:
            return self._not_ready(page, state)
        article = page.locator(sel.post_article(_shown_id(page, repost_id))).first
        if article.locator(sel.UNREPOST_BUTTON).count() == 0:
            if article.locator(sel.REPOST_BUTTON).count() > 0:
                return BrowserActionResult(outcome=StepOutcome.GONE)
            return _failed(ErrorCode.BROWSER_SELECTOR_MISSING)
        try:
            article.locator(sel.UNREPOST_BUTTON).first.click()
            page.locator(sel.UNREPOST_CONFIRM).first.click()
            article.locator(sel.REPOST_BUTTON).first.wait_for()
        except PlaywrightTimeoutError:
            logger.warning("An undo-repost button was not found on the post page")
            return _failed(ErrorCode.BROWSER_SELECTOR_MISSING)
        self._goto(page, url)
        state = self._settle(page, lambda: sel.post_article(_shown_id(page, repost_id)))
        if state == BrowserPageState.GONE:
            return BrowserActionResult(outcome=StepOutcome.OK)
        if state in _STOP_CODES:
            raise self._stop(page, state)
        article = page.locator(sel.post_article(_shown_id(page, repost_id))).first
        if state == BrowserPageState.READY and article.locator(sel.UNREPOST_BUTTON).count() == 0:
            return BrowserActionResult(outcome=StepOutcome.OK)
        return _failed(ErrorCode.BROWSER_NOT_VERIFIED)

    def _not_ready(self, page: Page, state: BrowserPageState | None) -> BrowserActionResult:
        if state == BrowserPageState.GONE:
            return BrowserActionResult(outcome=StepOutcome.GONE)
        if state is None:
            logger.warning("The post page did not show the post, a deleted state or a known notice")
            return _failed(ErrorCode.BROWSER_SELECTOR_MISSING)
        raise self._stop(page, state)

    def _goto(self, page: Page, url: str) -> None:
        try:
            response = page.goto(url, wait_until="domcontentloaded")
        except PlaywrightError:
            logger.exception("The page did not load")
            raise self._stop(page, BrowserPageState.ERROR) from None
        if response is not None and response.status == 429:
            raise self._stop(page, BrowserPageState.RATE_LIMITED)
        if response is not None and response.status >= 500:
            raise self._stop(page, BrowserPageState.ERROR)

    def _settle(self, page: Page, target: Callable[[], str]) -> BrowserPageState | None:
        """Poll until the page shows the target, a deleted state or a stop state; None after the page timeout."""
        deadline = time.monotonic() + self._settings.page_timeout_s
        while True:
            state = _classify(page, target())
            if state is not None or time.monotonic() >= deadline:
                return state
            page.wait_for_timeout(_POLL_MS)

    def _wait_detached(self, article: Locator) -> None:
        # Wait for X to finish the delete before reloading, so the reload cannot cancel it. Verification decides.
        try:
            article.wait_for(state="detached")
        except PlaywrightTimeoutError:
            logger.info("The deleted post stayed on the page; verifying by reload")

    def _stop(self, page: Page, state: BrowserPageState | None) -> AppError:
        page.bring_to_front()
        code = (
            _STOP_CODES.get(state, ErrorCode.BROWSER_SELECTOR_MISSING) if state else ErrorCode.BROWSER_SELECTOR_MISSING
        )
        logger.warning(f"Browser run stops: {code.value}")
        return AppError(code)


def _classify(page: Page, target: str) -> BrowserPageState | None:
    path = urllib.parse.urlparse(page.url).path
    if sel.CHALLENGE_URL.search(path) or page.locator(sel.CHALLENGE_MARKERS).count() > 0:
        return BrowserPageState.CHALLENGE
    if sel.LOGIN_URL.search(path):
        return BrowserPageState.LOGIN
    text = str(page.evaluate(sel.PAGE_TEXT_WITHOUT_POSTS))
    if sel.CHALLENGE_LABELS.search(text):
        return BrowserPageState.CHALLENGE
    if page.locator(sel.LOGIN_MARKERS).count() > 0:
        return BrowserPageState.LOGIN
    if sel.RATE_LIMIT_LABELS.search(text):
        return BrowserPageState.RATE_LIMITED
    if sel.ERROR_LABELS.search(text):
        return BrowserPageState.ERROR
    if page.locator(target).count() > 0:
        return BrowserPageState.READY
    if page.locator(sel.GONE_MARKERS).count() > 0 or sel.GONE_LABELS.search(text):
        return BrowserPageState.GONE
    return None


def _shown_id(page: Page, fallback: str) -> str:
    match = sel.STATUS_ID_IN_URL.search(urllib.parse.urlparse(page.url).path)
    return match.group(1) if match else fallback


def _failed(code: ErrorCode) -> BrowserActionResult:
    return BrowserActionResult(outcome=StepOutcome.FAILED, error=code)


def _require_valid(handle: str, post_id: str) -> None:
    """The handle and id go into a URL and a selector, so both must have X's format."""
    if not is_x_handle(handle) or not is_x_id(post_id):
        raise AppError(ErrorCode.X_ID_INVALID)
