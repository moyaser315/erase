"""Typed access to the Streamlit session state shared by the screens."""

import streamlit as st

from erase_proto.clients.embedding_client import EmbeddingClient
from erase_proto.enums.embedding import EmbedderKind
from erase_proto.enums.review import Mark
from erase_proto.schemas.analysis import Analysis, CategoryView
from erase_proto.schemas.archive import Archive
from erase_proto.schemas.llm import LlmConnection
from erase_proto.schemas.review import ReviewState
from erase_proto.services.analysis_service import AnalysisService
from erase_proto.services.llm_config_service import LlmConfigService
from erase_proto.services.review_service import ReviewService
from erase_proto.services.taxonomy_service import TaxonomyService
from erase_proto.ui import resources


def archive() -> Archive | None:
    value: Archive | None = st.session_state.get("archive")
    return value


def analysis() -> Analysis | None:
    value: Analysis | None = st.session_state.get("analysis")
    return value


def new_review(arch: Archive | None = None) -> ReviewState:
    return ReviewState(
        k=resources.settings().clustering.k_default,
        archive_path=str(arch.source) if arch else "",
        account_id=arch.account_id if arch else "",
    )


def offer_project(state: ReviewState) -> bool:
    """Use a loaded project file when it was saved for the loaded archive and account; otherwise hold it until the
    user confirms. True when it is in use."""
    arch = archive()
    if arch is not None and state.belongs_to(str(arch.source), arch.account_id):
        st.session_state.review = state
        st.session_state.pop("pending_project", None)
        return True
    st.session_state.pending_project = state
    return False


def pending_project() -> ReviewState | None:
    value: ReviewState | None = st.session_state.get("pending_project")
    return value


def use_pending_project() -> None:
    state = st.session_state.pop("pending_project", None)
    if state is not None:
        st.session_state.review = state


def drop_pending_project() -> None:
    st.session_state.pop("pending_project", None)


def review() -> ReviewState:
    if "review" not in st.session_state:
        st.session_state.review = new_review()
    state: ReviewState = st.session_state.review
    return state


def need_analysis() -> Analysis | None:
    a = analysis()
    if a is None:
        st.info("Load an archive and compute categories on the Load page first.")
    return a


def embedder_kind() -> EmbedderKind:
    """The embedder of the current analysis, else the one picked on the Load page."""
    a = analysis()
    if a is not None:
        return EmbedderKind.OFFLINE if a.embedder_name.startswith("offline") else EmbedderKind.E5
    return EmbedderKind(st.session_state.get("embedder_kind", EmbedderKind.E5.value))


def analysis_client() -> EmbeddingClient:
    """The client the current analysis was computed with; queries must use the same one."""
    return resources.embedding_client(embedder_kind())


def tau_delta() -> tuple[float, float]:
    r = review()
    scoring = resources.settings().scoring
    return (
        scoring.tau if r.tau is None else float(r.tau),
        scoring.delta if r.delta is None else float(r.delta),
    )


def current_view() -> CategoryView | None:
    """The category view for the current review, recomputed only when its inputs change."""
    a = analysis()
    if a is None:
        return None
    r = review()
    tau, delta = tau_delta()
    key = (id(a), r.k, r.centered, tuple(sorted(r.merges.items())), tuple(sorted(r.rejected)), tau, delta)
    if st.session_state.get("view_key") != key:
        st.session_state.view = AnalysisService.category_view(
            a,
            r.k,
            resources.lexicon(),
            resources.settings().clustering.top_terms,
            tau,
            delta,
            merges=r.merges,
            rejected=r.rejected,
            centered=r.centered,
            topic_vectors=resources.topic_vectors(embedder_kind()),
        )
        st.session_state.view_key = key
    view: CategoryView = st.session_state.view
    return view


def decisions() -> dict[str, Mark]:
    """Keep or delete per post: from the AI categories once posts are labeled, else from the clusters."""
    a, view = analysis(), current_view()
    if a is None or view is None:
        return {}
    r = review()
    if r.taxonomy is not None and r.labels:
        return TaxonomyService.decide([p.id for p in a.archive.posts], r)
    return ReviewService.decide([p.id for p in a.archive.posts], AnalysisService.categories_by_id(a, view), review())


def llm_connection() -> LlmConnection:
    """The AI provider chosen for this project. Raises AppError when it is incomplete."""
    r, s = review(), resources.settings()
    return LlmConfigService.connection(r.llm_preset, r.llm_base_url, r.llm_model, s.llm, s.secrets)
