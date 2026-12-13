"""Delete screen: the estimate for both methods, the dry run, sign-in, then a confirmed, paced, resumable run."""

import random
import webbrowser
from collections.abc import Callable
from datetime import datetime

import pandas as pd
import streamlit as st
from pydantic import SecretStr

from erase_proto.enums.deletion import DeletionMethod, QueueState, RequestKind, RunStatus
from erase_proto.enums.health import HealthStatus
from erase_proto.enums.review import Mark
from erase_proto.errors import MESSAGES, AppError, ErrorCode
from erase_proto.repositories.deletion_queue_repository import DeletionQueueRepository
from erase_proto.schemas.archive import Archive
from erase_proto.schemas.deletion import DeletionEstimate, PlannedStep, RunState, XCredentials
from erase_proto.schemas.export import Selection
from erase_proto.services.deletion_runner import DeletionRunner, DeletionRunnerRegistry
from erase_proto.services.deletion_service import DeletionService
from erase_proto.services.export_service import ExportService
from erase_proto.services.workspace_service import WorkspaceService
from erase_proto.services.x_auth_service import XAuthService
from erase_proto.ui import resources, session
from erase_proto.ui.components import md

METHOD_LABELS = {DeletionMethod.API: "X API (your developer app)", DeletionMethod.BROWSER: "Browser (x.com, free)"}
REQUEST_LABELS = {
    RequestKind.ME: "GET /2/users/me (ownership check)",
    RequestKind.DELETE_POST: "DELETE /2/tweets/:id",
    RequestKind.LOOKUP_REPOSTS: "GET /2/tweets?ids= (repost sources, 100 per request)",
    RequestKind.UNREPOST: "DELETE /2/users/:id/retweets/:source_id",
    RequestKind.BROWSER_ACTION: "Browser actions (one per post, plus the ownership check)",
}
BROWSER_RISK = (
    "Automating X's website is against X's terms. X can limit, lock or suspend the account, and X can change its "
    "site at any time, which breaks this method. The API method is the one within X's terms. The browser method goes "
    "slowly on purpose and stops at any check, limit or error page; it never solves a CAPTCHA or a verification."
)


@st.cache_resource
def _runners() -> DeletionRunnerRegistry:
    """One registry per process, so every tab and reload finds the account's run."""
    return DeletionRunnerRegistry()


def render() -> None:
    a = session.need_analysis()
    if a is None:
        return
    arch = a.archive
    st.header("Delete")
    if arch.account is None:
        st.error(MESSAGES[ErrorCode.SELECTION_MISMATCH])
        return
    s = resources.settings()
    delete_ids = [pid for pid, v in session.decisions().items() if v == Mark.DELETE]
    selection = ExportService.selection(arch, delete_ids)
    try:
        queue = DeletionQueueRepository(WorkspaceService.account_dir(s.paths, arch.account_id))
    except AppError as e:
        st.error(e.message)
        return
    counts = DeletionService.counts(selection, arch, queue.entries())
    st.markdown(f"To delete: {counts.total} ({counts.posts} posts, {counts.replies} replies, {counts.reposts} reposts)")
    st.caption(
        f"{counts.skipped_deleted} already in deleted-tweets.js are skipped. "
        f"{counts.already_finished} were finished by an earlier run."
    )

    st.subheader("Estimate")
    columns = st.columns(2)
    for column, shown in zip(columns, DeletionMethod, strict=True):
        with column:
            _estimate(DeletionService.estimate(counts, shown, s.x_api, s.browser_deletion))

    picked = st.radio(
        "Method", list(DeletionMethod), format_func=METHOD_LABELS.__getitem__, horizontal=True, key="delete_method"
    )
    method = picked or DeletionMethod.API
    plan = DeletionService.plan(selection, arch, queue.entries(), method, s.x_api, s.browser_deletion)
    with st.expander("Dry run: each post and what a real run would do (nothing is sent)"):
        st.caption(f"First the ownership check, then {len(plan.steps)} steps in this order.")
        st.dataframe(pd.DataFrame([step.model_dump(mode="json") for step in plan.steps]), hide_index=True)

    if method == DeletionMethod.API:
        _api_setup()
    else:
        _browser_setup()
    _real_run(selection, arch, queue, method, plan.steps)
    st.fragment(_progress, run_every=2.0 if _running(arch.account_id) else None)(selection, arch, method)


def _estimate(est: DeletionEstimate) -> None:
    st.markdown(f"**{METHOD_LABELS[est.method]}**")
    rows = [
        {"request": REQUEST_LABELS[kind], "count": n, "price (USD)": est.unit_prices[kind]}
        for kind, n in est.requests.items()
    ]
    st.dataframe(pd.DataFrame(rows), hide_index=True)
    if est.method == DeletionMethod.API:
        # Escaped: two dollar signs in one Markdown string render as LaTeX.
        st.markdown(md(f"Cost: about ${est.cost_low_usd:,.2f} to ${est.cost_high_usd:,.2f}"))
        st.caption(
            md(
                "Low: no repost lookup returns a billed post. High: every repost lookup does ($ per post returned). "
                f"Prices verified {est.prices_verified} on {est.pricing_url}; X does not name each endpoint's price, "
                "so check it there before a big run."
            )
        )
    else:
        st.markdown("Cost: $0")
    st.markdown(f"Time: about {_duration(est.duration_s)}")
    st.caption(
        "From X's per-user limit of 50 requests per 15 minutes per endpoint, one request at a time."
        if est.method == DeletionMethod.API
        else "From the pacing: a pause of several seconds between actions, long pauses, at most 120 an hour and "
        "800 a day."
    )


def _api_setup() -> None:
    s = resources.settings()
    st.subheader("Your X developer app")
    callback = f"http://{s.x_api.callback_host}:{s.x_api.callback_port}{s.x_api.callback_path}"
    st.markdown(
        f"1. Create an app in the X developer console at {md(s.x_api.developer_console_url)} as a **Native App** "
        "(public client: a client id, no secret).\n"
        f"2. Set its callback URL to {md(callback)} and its permissions to read and write.\n"
        "3. Buy credits and set a spending limit for the billing cycle.\n"
        f"4. When you are done, revoke the app's access at {md(s.x_api.revoke_url)}."
    )
    try:
        stored = XAuthService.credentials(s.x_api, s.secrets)
        signed_in = resources.x_client().health() == HealthStatus.OK
    except AppError as e:
        st.error(e.message)
        return
    client_id = st.text_input(
        "Client id", type="password", placeholder="stored" if stored else "", key="x_client_id_input"
    )
    client_secret = st.text_input("Client secret (web apps only)", type="password", key="x_client_secret_input")
    c1, c2, c3 = st.columns(3)
    if c1.button("Save app", disabled=not client_id):
        secret = SecretStr(client_secret) if client_secret else None
        _guarded(
            lambda: XAuthService.save_credentials(
                XCredentials(client_id=SecretStr(client_id), client_secret=secret), s.secrets
            )
        )
        resources.x_client.clear()
        st.rerun()
    if c2.button("Sign in with X", disabled=stored is None):
        if _guarded(lambda: resources.x_client().sign_in(webbrowser.open)):
            st.rerun()
    if c3.button("Sign out", disabled=not signed_in):
        _guarded(lambda: XAuthService.sign_out(resources.x_client(), s.secrets))
        resources.x_client.clear()
        st.rerun()
    st.caption("Signed in: the token is in the system keychain." if signed_in else "Not signed in.")


def _browser_setup() -> None:
    st.subheader("Browser method")
    st.warning(BROWSER_RISK)
    st.checkbox("I understand the risk to my account", key="delete_browser_risk")
    st.markdown(
        "Sign in to X yourself in the window that opens. This app never types, reads or stores your password, "
        "cookies or codes. The window keeps its own profile, so you sign in once."
    )
    c1, c2 = st.columns(2)
    if c1.button("Install the browser (once, about 150 MB)"):
        with st.spinner("Installing Chromium"):
            if _guarded(lambda: resources.x_browser_client().install_chromium()):
                st.success("Chromium is installed.")
    if c2.button("Open the browser to sign in"):
        _guarded(lambda: resources.x_browser_client().open_sign_in())


def _real_run(
    selection: Selection,
    arch: Archive,
    queue: DeletionQueueRepository,
    method: DeletionMethod,
    steps: list[PlannedStep],
) -> None:
    st.subheader("Real run")
    st.caption(
        "Dry run is the default. A real run writes a backup first (the selected posts as an archive and a copy of "
        "your tweets files), checks that the signed-in account owns this archive, then works one post at a time."
    )
    if st.session_state.pop("delete_started", False):
        # A started run needs Execute and the phrase again for the next one.
        st.session_state.delete_execute = False
        st.session_state.delete_phrase = ""
        st.session_state.pop("delete_phrase_selection", None)
    current = DeletionService.selection_hash(selection)
    typed_for = st.session_state.get("delete_phrase_selection")
    if typed_for is not None and typed_for != current:
        # The phrase was typed for other posts (a project was loaded, marks changed): it must be typed again.
        st.session_state.delete_phrase = ""
        del st.session_state["delete_phrase_selection"]
        st.warning(MESSAGES[ErrorCode.DELETION_SELECTION_CHANGED])
    execute = st.toggle("Execute: delete for real", key="delete_execute")
    phrase = DeletionService.confirmation_phrase(len(steps))
    typed = st.text_input(
        f'Type "{phrase}" to confirm',
        key="delete_phrase",
        disabled=not execute,
        on_change=_phrase_typed,
        args=(current,),
    )
    if execute:
        st.caption("These posts will be deleted:")
        rows = [{"id": step.id, "kind": step.kind.value, "text": step.text} for step in steps]
        st.dataframe(pd.DataFrame(rows), hide_index=True)
    running = _running(arch.account_id)
    if not st.button("Start or resume", disabled=running or not execute or not steps, type="primary"):
        return
    s = resources.settings()
    try:
        if method == DeletionMethod.API and resources.x_client().health() != HealthStatus.OK:
            raise AppError(ErrorCode.X_SIGN_IN_REQUIRED)
        runner = _runner(selection, arch, queue, method)
        prepared = DeletionService.prepare_run(
            selection,
            arch,
            queue,
            method,
            execute,
            typed,
            st.session_state.get("delete_phrase_selection", ""),
            bool(st.session_state.get("delete_browser_risk")),
            WorkspaceService.backup_dir(s.paths, arch.account_id),
            s.upload,
        )
    except AppError as e:
        st.error(e.message)
        return
    _runners().start(arch.account_id, runner)
    st.session_state.delete_started = True
    st.success(f"Started on {prepared.pending} posts. Backup: {md(str(prepared.backup_dir))}")
    st.rerun()


def _phrase_typed(selection_hash: str) -> None:
    """The phrase binds to the selection shown when it was typed; a changed selection needs it typed again."""
    st.session_state.delete_phrase_selection = selection_hash


def _runner(
    selection: Selection, arch: Archive, queue: DeletionQueueRepository, method: DeletionMethod
) -> DeletionRunner:
    s = resources.settings()
    if method == DeletionMethod.API:
        return DeletionService.api_runner(resources.x_client(), queue, selection, arch, resources.clock(), s.x_api)
    return DeletionService.browser_runner(
        resources.x_browser_client(), queue, selection, arch, resources.clock(), s.browser_deletion, random.uniform
    )


def _progress(selection: Selection, arch: Archive, method: DeletionMethod) -> None:
    s = resources.settings()
    runner = _runners().get(arch.account_id)
    state = runner.state() if runner else RunState()
    try:
        queue = DeletionQueueRepository(WorkspaceService.account_dir(s.paths, arch.account_id))
    except AppError as e:
        st.error(e.message)
        return
    status = DeletionService.status(selection, arch, queue, method, s.x_api, s.browser_deletion)
    st.subheader("Progress")
    cols = st.columns(6)
    cols[0].metric("Done", status.counts[QueueState.DONE])
    cols[1].metric("Already gone", status.counts[QueueState.GONE])
    cols[2].metric("Failed", status.counts[QueueState.FAILED])
    cols[3].metric("Remaining", status.counts[QueueState.PENDING])
    cols[4].metric("Spent so far (about)", f"${status.spent_usd:,.2f}")
    cols[5].metric("Time left", _duration(status.time_left_s))
    _run_state(state, method)
    if state.status == RunStatus.RUNNING and st.button("Stop"):
        if runner is not None:
            runner.stop()
    if st.session_state.get("deletion_was_running") and state.status != RunStatus.RUNNING:
        st.session_state.deletion_was_running = False
        st.rerun(scope="app")
    st.session_state.deletion_was_running = state.status == RunStatus.RUNNING
    if status.failed:
        st.markdown("**Failed**")
        rows = [
            {
                "id": f.id,
                "kind": f.kind.value,
                "text": f.text,
                "code": f.error.value if f.error else "",
                "why": _message(f.error),
            }
            for f in status.failed
        ]
        st.dataframe(pd.DataFrame(rows), hide_index=True)
        if st.button("Retry failed", disabled=state.status == RunStatus.RUNNING):
            if _guarded(lambda: DeletionService.retry_failed(selection, queue)):
                st.success("Failed posts are pending again. Start or resume to retry them.")
                st.rerun(scope="app")


def _run_state(state: RunState, method: DeletionMethod) -> None:
    if state.status == RunStatus.RUNNING:
        if state.waiting_until is not None:
            until = datetime.fromtimestamp(state.waiting_until).strftime("%H:%M:%S")
            st.info(f"Running. Waiting for the rate limit until {md(until)}.")
        else:
            st.info("Running.")
    elif state.status == RunStatus.FINISHED:
        st.success("Finished.")
    elif state.status == RunStatus.STOPPED:
        st.warning("Stopped. Start or resume continues where it stopped.")
    elif state.status == RunStatus.HALTED and state.stop_code is not None:
        st.error(MESSAGES[state.stop_code])
        if method == DeletionMethod.BROWSER and st.button("Show the browser window"):
            _guarded(lambda: resources.x_browser_client().show())


def _running(account_id: str) -> bool:
    runner = _runners().get(account_id)
    return runner is not None and runner.state().status == RunStatus.RUNNING


def _guarded(call: Callable[[], object]) -> bool:
    try:
        call()
    except AppError as e:
        st.error(e.message)
        return False
    return True


def _message(code: ErrorCode | None) -> str:
    return MESSAGES[code] if code else ""


def _duration(seconds: float) -> str:
    minutes = round(seconds / 60)
    if minutes < 60:
        return f"{minutes} min"
    hours, rest = divmod(minutes, 60)
    return f"{hours} h {rest} min" if hours < 48 else f"{hours / 24:.1f} days"


render()
