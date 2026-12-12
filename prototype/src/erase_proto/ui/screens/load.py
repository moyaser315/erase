"""Load screen: pick or upload an archive, then compute categories."""

from pathlib import Path

import streamlit as st

from erase_proto.enums.embedding import EmbedderKind
from erase_proto.errors import AppError
from erase_proto.repositories.project_repository import ProjectRepository
from erase_proto.schemas.archive import Archive
from erase_proto.services.analysis_service import AnalysisService
from erase_proto.services.archive_service import ArchiveService
from erase_proto.services.workspace_service import WorkspaceService
from erase_proto.ui import resources, session
from erase_proto.ui.components import md

_EMBEDDER_LABELS = {
    EmbedderKind.E5: "multilingual-e5-small (real; downloads the model once)",
    EmbedderKind.OFFLINE: "offline stand-in (character n-grams; no download, rough categories)",
}


def render() -> None:
    st.header("Load an archive")
    st.caption("Your archive stays on this machine. Only the embedding model is downloaded (once).")
    synth = WorkspaceService.synthetic_archives(resources.settings().paths.resources_dir)
    cols = st.columns(len(synth) + 1)
    for i, (name, p) in enumerate(synth.items()):
        if cols[i].button(f"Use synthetic {name}"):
            st.session_state.archive_input = str(p)
    c_path, c_upload = st.columns(2)
    with c_upload:
        _upload()
        _remove_uploads()
    path = c_path.text_input(
        "Archive zip or unzipped folder", key="archive_input", placeholder="~/Downloads/twitter-....zip"
    )
    st.radio(
        "Embeddings",
        [k.value for k in EmbedderKind],
        format_func=lambda k: _EMBEDDER_LABELS[EmbedderKind(k)],
        horizontal=True,
        key="embedder_kind",
    )
    default_cache = str(WorkspaceService.cache_dir(resources.settings().paths)) if path else ""
    cache = st.text_input(
        "Cache folder", value=default_cache, help="Embeddings are cached here by model and text hash."
    )

    if st.button("Load", type="primary", disabled=not path):
        _load(Path(path))

    arch = session.archive()
    if arch is None:
        return
    _summary(arch)
    if st.button("Compute categories", type="primary"):
        _compute(arch, Path(cache) if cache else None)
    a = session.analysis()
    if a is not None:
        st.caption(f"Ready: {a.n} embedded posts ({md(a.embedder_name)}). Go to Categories.")


def _upload() -> None:
    """Extract a newly uploaded zip once and put its folder in the path field."""
    uploaded = st.file_uploader("Or upload the archive zip", type=["zip"], key="archive_upload")
    if uploaded is None or st.session_state.get("imported_upload") == uploaded.file_id:
        return
    settings = resources.settings()
    try:
        with st.spinner("Extracting the archive's data files"):
            folder = ArchiveService.import_upload(uploaded, settings.paths.workspace_dir, settings.upload)
    except AppError as e:
        st.error(e.message)
        return
    st.session_state.imported_upload = uploaded.file_id
    st.session_state.archive_input = str(folder)


def _remove_uploads() -> None:
    """Delete what earlier uploads extracted, after a fresh tick each time."""
    with st.expander("Remove extracted data"):
        st.caption(
            "Uploaded zips are extracted into the app's folder so they can be read. This deletes every extracted "
            "upload; the zip files themselves are not touched."
        )
        n = st.session_state.get("remove_uploads_runs", 0)
        sure = st.checkbox("Delete every extracted upload", key=f"remove_uploads_{n}")
        if not st.button("Remove extracted data", disabled=not sure):
            return
        try:
            removed = ArchiveService.remove_uploads(resources.settings().paths.workspace_dir)
        except AppError as e:
            st.error(e.message)
            return
        st.session_state.remove_uploads_runs = n + 1
        st.success(f"Removed {removed} extracted uploads.")


def _load(path: Path) -> None:
    try:
        with st.spinner("Reading the archive"):
            st.session_state.archive = arch = ArchiveService.load(
                path, resources.lexicon(), resources.settings().upload
            )
        st.session_state.pop("analysis", None)
        st.session_state.pop("view_key", None)
        proj = WorkspaceService.project_path(resources.settings().paths, arch.account_id) if arch.account else None
        saved = ProjectRepository.load_if_exists(proj) if proj is not None else None
        st.session_state.review = session.new_review(arch)
        if saved is not None and session.offer_project(saved):
            st.info(f"Loaded saved review from {md(str(proj))}")
        elif saved is not None:
            st.warning(
                "A saved review was found, but for another archive or account. Use it or ignore it in the sidebar."
            )
    except AppError as e:
        st.error(e.message)


def _summary(arch: Archive) -> None:
    c = ArchiveService.counts(arch)
    langs = {k.value: v for k, v in c.lang_class.items()}
    kinds = {k.value: v for k, v in c.kinds.items()}
    st.subheader(f"@{md(arch.username)}" if arch.username else "Archive")
    m = st.columns(5)
    m[0].metric("Posts", c.posts)
    m[1].metric("Replies", kinds["reply"])
    m[2].metric("Reposts", kinds["repost"])
    m[3].metric("Likes", c.likes)
    m[4].metric("Already deleted", c.deleted)
    st.write(
        f"From {c.first[:10] if c.first else '-'} to {c.last[:10] if c.last else '-'}. "
        f"Language: {langs['arabic']} Arabic, {langs['arabizi']} Arabizi, "
        f"{langs['latin']} Latin, {langs['none']} with no text (not clustered)."
    )


def _compute(arch: Archive, cache_dir: Path | None) -> None:
    kind = EmbedderKind(st.session_state.get("embedder_kind", EmbedderKind.E5.value))
    try:
        with st.spinner("Embedding posts (the first run downloads the model)"):
            a = AnalysisService.analyze(
                arch, resources.embedding_client(kind), cache_dir, resources.settings().clustering
            )
    except AppError as e:
        st.error(e.message)
        return
    st.session_state.analysis = a
    st.session_state.pop("view_key", None)
    session.review().embedder = a.embedder_name
    st.success(f"Embedded {a.n} posts with {a.embedder_name}.")


render()
