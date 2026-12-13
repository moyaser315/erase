"""Export screen: download or write the filtered archive, selection, CSV, threads and backup."""

from pathlib import Path

import streamlit as st

from erase_proto.enums.review import Mark
from erase_proto.errors import MESSAGES, AppError, ErrorCode
from erase_proto.repositories.export_repository import ExportRepository
from erase_proto.services.analysis_service import AnalysisService
from erase_proto.services.export_service import ExportService
from erase_proto.services.workspace_service import WorkspaceService
from erase_proto.ui import resources, session
from erase_proto.ui.components import category_name, md


def render() -> None:
    a = session.need_analysis()
    view = session.current_view()
    if a is None or view is None:
        return
    arch = a.archive
    st.header("Export")
    notice = st.session_state.pop("export_notice", None)
    if notice:
        st.success(notice)
    d = session.decisions()
    delete_ids = [pid for pid, v in d.items() if v == Mark.DELETE]
    keep_ids = [pid for pid, v in d.items() if v != Mark.DELETE]
    st.write(f"{len(delete_ids)} posts marked for deletion, {len(keep_ids)} kept.")
    primary = AnalysisService.primary_by_id(a, view)
    names = {g: category_name(g, view) for g in [*view.group_ids, -1]}
    stamp = ExportService.now_iso()
    files = {
        "tweets.js (filtered archive: posts to delete)": (
            "tweets.js",
            ExportService.filtered_archive(arch, delete_ids).encode("utf-8"),
            "application/javascript",
        ),
        "posts.csv (all posts, with decisions)": (
            "posts.csv",
            ExportService.csv_bytes(arch, primary, names, delete_ids),
            "text/csv",
        ),
        "threads.md (kept threads)": (
            "threads.md",
            ExportService.markdown_threads(arch, keep_ids).encode("utf-8"),
            "text/markdown",
        ),
        "backup.json (full JSON of posts to delete)": (
            "backup.json",
            ExportService.json_file(ExportService.backup(arch, delete_ids, stamp)).encode("utf-8"),
            "application/json",
        ),
    }
    if arch.account is not None:
        files["selection.json (for the deleter)"] = (
            "selection.json",
            ExportService.json_file(ExportService.selection(arch, delete_ids, stamp)).encode("utf-8"),
            "application/json",
        )
    else:
        st.info(MESSAGES[ErrorCode.SELECTION_NO_ACCOUNT])
    for title, (fname, data, mime) in files.items():
        st.download_button(title, data=data, file_name=fname, mime=mime, key=f"dl_{fname}")
    st.divider()
    out = st.text_input(
        "Or write them all to a folder", value=str(WorkspaceService.export_dir(resources.settings().paths))
    )
    out_p = Path(out)
    to_write = {out_p / fname: data for fname, data, _ in files.values()}
    to_write[ExportRepository.filtered_archive_path(out_p / "filtered-archive")] = files[
        "tweets.js (filtered archive: posts to delete)"
    ][1]
    if st.button("Write files"):
        _write(out, to_write, overwrite=False)
    if st.session_state.get("export_confirm") == out:
        existing = ExportRepository.existing(to_write)
        st.warning(
            f"{len(existing)} of these files already exist in {md(out)}: "
            f"{md(', '.join(str(p.relative_to(out_p)) for p in existing))}. Replace them?"
        )
        if st.button("Replace them", key="export_overwrite"):
            _write(out, to_write, overwrite=True)


def _write(out: str, files: dict[Path, bytes], overwrite: bool) -> None:
    """Write every file; when some exist, ask first and write nothing until the user confirms."""
    if not overwrite and ExportRepository.existing(files):
        st.session_state.export_confirm = out
        return
    try:
        written = ExportRepository.write_files(files, overwrite=overwrite)
    except AppError as e:
        st.error(e.message)
        return
    st.session_state.pop("export_confirm", None)
    st.session_state.export_notice = f"Wrote {len(written)} files to {md(out)}"
    st.rerun()


render()
