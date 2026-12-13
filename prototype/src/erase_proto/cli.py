"""`erase-proto`: launches the Streamlit app. `erase-proto delete`: deletes a selection from X, dry run by default."""

import argparse
import logging
import random
import sys
import unicodedata
import webbrowser
from collections.abc import Callable
from pathlib import Path

from erase_proto.clients.x_browser_client import XBrowserClient
from erase_proto.clients.x_client import XClient
from erase_proto.clock import Clock, SystemClock
from erase_proto.config import Settings
from erase_proto.enums.deletion import DeletionMethod, QueueState, RunStatus
from erase_proto.enums.health import HealthStatus
from erase_proto.errors import MESSAGES, AppError
from erase_proto.repositories.deletion_queue_repository import DeletionQueueRepository
from erase_proto.repositories.resource_repository import ResourceRepository
from erase_proto.repositories.selection_repository import SelectionRepository
from erase_proto.schemas.archive import Archive
from erase_proto.schemas.deletion import DeletionEstimate, XToken
from erase_proto.schemas.export import Selection
from erase_proto.services.archive_service import ArchiveService
from erase_proto.services.deletion_runner import DeletionRunner
from erase_proto.services.deletion_service import DeletionService
from erase_proto.services.text_service import TextService
from erase_proto.services.workspace_service import WorkspaceService
from erase_proto.services.x_auth_service import XAuthService

APP = Path(__file__).with_name("ui") / "app.py"
PROGRESS_EVERY_S = 2.0
BROWSER_RISK = (
    "The browser method automates X's website, which is against X's terms. X can limit, lock or suspend the "
    "account, and can change its site at any time. The API method is the one within X's terms."
)


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    if sys.argv[1:2] == ["delete"]:
        sys.exit(delete_command(sys.argv[2:]))
    from streamlit.web import cli as stcli

    sys.argv = streamlit_argv(Settings(), sys.argv[1:])
    sys.exit(stcli.main())


def streamlit_argv(settings: Settings, extra: list[str]) -> list[str]:
    """`streamlit run` for the app with the server settings (by default: localhost only, no usage statistics)."""
    return [
        "streamlit",
        "run",
        str(APP),
        f"--server.address={settings.server.address}",
        f"--browser.gatherUsageStats={str(settings.server.gather_usage_stats).lower()}",
        f"--server.maxUploadSize={settings.upload.max_upload_mb}",
        *extra,
    ]


def delete_command(argv: list[str], input_fn: Callable[[str], str] = input, clock: Clock | None = None) -> int:
    """Show the estimate and the dry run; with --execute and the typed phrase, back up, sign in and delete."""
    parser = argparse.ArgumentParser(prog="erase-proto delete", description=delete_command.__doc__)
    parser.add_argument("archive", help="the X archive (zip or folder)")
    parser.add_argument("--selection", required=True, help="selection.json written by the Export or Delete page")
    parser.add_argument("--method", choices=[m.value for m in DeletionMethod], default=DeletionMethod.API.value)
    parser.add_argument("--execute", action="store_true", help="delete for real (asks for a typed confirmation)")
    parser.add_argument("--accept-browser-risk", action="store_true", help="needed for a real browser run")
    args = parser.parse_args(argv)
    settings = Settings()
    try:
        return _delete(args, settings, clock or SystemClock(), input_fn)
    except AppError as e:
        print(f"Stopped: {e.message}", file=sys.stderr)
        return 1


def _delete(args: argparse.Namespace, settings: Settings, clock: Clock, input_fn: Callable[[str], str]) -> int:
    lexicon = TextService.lexicon(ResourceRepository.load_word_lists(settings.paths.resources_dir))
    archive = ArchiveService.load(Path(args.archive), lexicon, settings.upload)
    selection = SelectionRepository.read(Path(args.selection))
    DeletionService.check_selection(selection, archive)
    method = DeletionMethod(args.method)
    queue = DeletionQueueRepository(WorkspaceService.account_dir(settings.paths, archive.account_id))
    plan = DeletionService.plan(selection, archive, queue.entries(), method, settings.x_api, settings.browser_deletion)
    print(f"Account: @{_plain(archive.username)} ({archive.account_id})")
    for line in _estimate_lines(plan.estimate):
        print(line)
    print("Posts, in the order they would be deleted:")
    for step in plan.steps:
        print(f"  {step.kind.value:>6} {step.id}: {step.action}\n         {_plain(step.text)}")
    if not args.execute:
        print("Dry run: nothing was deleted. Add --execute to delete for real.")
        return 0
    total = plan.estimate.counts.total
    if method == DeletionMethod.BROWSER:
        print(BROWSER_RISK)
    phrase = DeletionService.confirmation_phrase(total)
    typed = input_fn(f'This permanently deletes the {total} posts above. Type "{phrase}" to continue: ')
    confirmed = DeletionService.selection_hash(selection)
    backup_root = WorkspaceService.backup_dir(settings.paths, archive.account_id)
    try:
        prepared = DeletionService.prepare_run(
            selection,
            archive,
            queue,
            method,
            True,
            typed,
            confirmed,
            args.accept_browser_risk,
            backup_root,
            settings.upload,
        )
        print(f"Backup written: {prepared.backup_dir}")
        if method == DeletionMethod.API:
            return _api_run(selection, archive, queue, settings, clock)
        return _browser_run(selection, archive, queue, settings, clock, input_fn)
    finally:
        queue.unlock()


def _api_run(
    selection: Selection, archive: Archive, queue: DeletionQueueRepository, settings: Settings, clock: Clock
) -> int:
    credentials = XAuthService.credentials(settings.x_api, settings.secrets)
    if credentials is None:
        print("Save your X app's client id on the Delete page or set ERASE_X_API__CLIENT_ID.", file=sys.stderr)
        return 1

    def save_token(token: XToken) -> None:
        XAuthService.save_token(token, settings.secrets)

    client = XClient(settings.x_api, credentials, XAuthService.token(settings.secrets), clock, save_token)
    try:
        if client.health() != HealthStatus.OK:
            client.sign_in(_open_sign_in)
        runner = DeletionService.api_runner(client, queue, selection, archive, clock, settings.x_api)
        code = _watch(runner, selection, archive, queue, DeletionMethod.API, settings)
    finally:
        client.close()
    print(f"When you are done, revoke the app's access: {settings.x_api.revoke_url}")
    return code


def _browser_run(
    selection: Selection,
    archive: Archive,
    queue: DeletionQueueRepository,
    settings: Settings,
    clock: Clock,
    input_fn: Callable[[str], str],
) -> int:
    client = XBrowserClient(settings.browser_deletion, WorkspaceService.browser_profile_dir(settings.paths))
    try:
        client.open_sign_in()
        input_fn("Sign in to X yourself in the browser window, then press Enter: ")
        runner = DeletionService.browser_runner(
            client, queue, selection, archive, clock, settings.browser_deletion, random.uniform
        )
        return _watch(runner, selection, archive, queue, DeletionMethod.BROWSER, settings)
    finally:
        client.close()


def _watch(
    runner: DeletionRunner,
    selection: Selection,
    archive: Archive,
    queue: DeletionQueueRepository,
    method: DeletionMethod,
    settings: Settings,
) -> int:
    runner.start()
    last = ""
    try:
        while True:
            ended = runner.join(PROGRESS_EVERY_S)
            status = DeletionService.status(
                selection, archive, queue, method, settings.x_api, settings.browser_deletion
            )
            c = status.counts
            line = (
                f"done {c[QueueState.DONE]}, gone {c[QueueState.GONE]}, failed {c[QueueState.FAILED]}, "
                f"remaining {c[QueueState.PENDING]}, spent about ${status.spent_usd:.2f}"
            )
            if line != last:
                print(line)
                last = line
            if ended:
                break
    except KeyboardInterrupt:
        print("Stopping after the current request...")
        runner.stop()
        runner.join()
    state = runner.state()
    if state.status == RunStatus.HALTED and state.stop_code is not None:
        print(f"Stopped: {MESSAGES[state.stop_code]}", file=sys.stderr)
    elif state.status == RunStatus.STOPPED:
        print("Stopped. Run the same command again to resume.")
    return 0 if state.status == RunStatus.FINISHED else 1


def _plain(text: str) -> str:
    """Archive text for the terminal: one line, without control characters that could drive the terminal."""
    return "".join(" " if unicodedata.category(ch) == "Cc" else ch for ch in text)


def _open_sign_in(url: str) -> None:
    print(f"Opening X's sign-in page. If it does not open, visit:\n{url}")
    webbrowser.open(url)


def _estimate_lines(est: DeletionEstimate) -> list[str]:
    c = est.counts
    lines = [
        f"To delete: {c.total} ({c.posts} posts, {c.replies} replies, {c.reposts} reposts); "
        f"{c.skipped_deleted} already deleted, {c.already_finished} finished earlier",
        "Requests: " + ", ".join(f"{kind.value} {n}" for kind, n in est.requests.items()),
    ]
    if est.method == DeletionMethod.API:
        lines.append(
            f"Cost: about ${est.cost_low_usd:.2f} to ${est.cost_high_usd:.2f} "
            f"(prices verified {est.prices_verified}: {est.pricing_url})"
        )
    else:
        lines.append("Cost: $0")
    lines.append(f"Time: about {est.duration_s / 3600:.1f} h at the rate limits and pacing")
    return lines


if __name__ == "__main__":
    main()
