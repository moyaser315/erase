"""Streamlit app: load an archive, review discovered categories, export or delete.

Run with `uv run erase-proto` or `uv run streamlit run src/erase_proto/ui/app.py`.
"""

from pathlib import Path

import streamlit as st

from erase_proto.enums.review import Mark
from erase_proto.errors import AppError, ErrorCode
from erase_proto.repositories.project_repository import ProjectRepository
from erase_proto.services.workspace_service import WorkspaceService
from erase_proto.ui import resources, session
from erase_proto.ui.components import md

# Not "pages/": Streamlit treats a pages/ folder next to the main script as an old-style multipage app,
# which conflicts with st.navigation (the sidebar is dropped on reruns).
SCREENS_DIR = Path(__file__).with_name("screens")

# The screens, in sidebar order: (title, file in screens/, URL path).
PAGES: list[tuple[str, str, str]] = [
    ("Load", "load.py", "load"),
    ("AI settings", "ai_settings.py", "ai-settings"),
    ("Categories", "categories.py", "categories"),
    ("Browse", "browse.py", "browse"),
    ("Swipe", "swipe.py", "swipe"),
    ("Brand", "brand.py", "brand"),
    ("Recruiter view", "recruiter.py", "recruiter"),
    ("Insights", "insights.py", "insights"),
    ("Eras", "eras.py", "eras"),
    ("Export", "export.py", "export"),
    ("Delete", "delete.py", "delete"),
]


def sidebar() -> None:
    """Deletion count and the project file controls."""
    a = session.analysis()
    if a is not None:
        d = session.decisions()
        n_del = sum(1 for v in d.values() if v == Mark.DELETE)
        st.sidebar.metric("Marked for deletion", f"{n_del} / {len(d)}")
    arch = session.archive()
    if arch is None:
        return
    st.sidebar.divider()
    st.sidebar.caption("Review state")
    try:
        default = WorkspaceService.project_path(resources.settings().paths, arch.account_id)
    except AppError as e:
        st.sidebar.caption(e.message)
        return
    path = st.sidebar.text_input("Project file", value=st.session_state.get("project_path", str(default)))
    st.session_state.project_path = path
    c1, c2 = st.sidebar.columns(2)
    if c1.button("Save", key="project_save"):
        _save(Path(path), default.parent, overwrite=False)
    if st.session_state.get("confirm_overwrite") == path and st.sidebar.button("Replace it", key="project_overwrite"):
        _save(Path(path), default.parent, overwrite=True)
    if c2.button("Load", key="project_load"):
        try:
            loaded = ProjectRepository.load(Path(path))
        except AppError as e:
            st.sidebar.error(e.message)
        else:
            session.offer_project(loaded)
            st.rerun()
    _pending_project()


def _save(path: Path, folder: Path, overwrite: bool) -> None:
    """Save into the app's project folder; a file there that is not a project is replaced only after a confirm."""
    arch = session.archive()
    if arch is None:
        return
    r = session.review()
    r.archive_path, r.account_id = str(arch.source), arch.account_id
    try:
        ProjectRepository.save(r, path, folder, overwrite=overwrite)
    except AppError as e:
        if e.code == ErrorCode.PROJECT_OVERWRITE_UNCONFIRMED:
            st.session_state.confirm_overwrite = str(path)
        st.sidebar.error(e.message)
        return
    st.session_state.pop("confirm_overwrite", None)
    st.sidebar.success("Saved")


def _pending_project() -> None:
    """A loaded project file saved for another archive or account is only used once the user says so."""
    pending = session.pending_project()
    if pending is None:
        return
    where = md(pending.archive_path) if pending.archive_path else "no archive"
    st.sidebar.warning(
        f"This project file was saved for another archive or account ({where}). Using it replaces the current "
        "review, marks included."
    )
    c1, c2 = st.sidebar.columns(2)
    if c1.button("Use it", key="project_use"):
        session.use_pending_project()
        st.rerun()
    if c2.button("Ignore it", key="project_ignore"):
        session.drop_pending_project()
        st.rerun()


def main() -> None:
    st.set_page_config(page_title="erase prototype", layout="wide")
    # Streamlit drops a widget's state when its screen isn't shown; re-assigning keeps it.
    for key in ("archive_input", "embedder_kind"):
        if key in st.session_state:
            st.session_state[key] = st.session_state[key]
    st.sidebar.title("erase · prototype")
    page = st.navigation(
        [st.Page(SCREENS_DIR / file, title=title, url_path=url_path) for title, file, url_path in PAGES]
    )
    sidebar()
    page.run()


main()
