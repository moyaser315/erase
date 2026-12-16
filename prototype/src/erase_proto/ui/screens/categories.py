"""Categories screen: AI categories (discover, label, review, mark) and the embedding clusters."""

from collections import Counter
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
import plotly.express as px
import streamlit as st
from streamlit.delta_generator import DeltaGenerator

from erase_proto.enums.llm import Relevance
from erase_proto.enums.post import LangClass
from erase_proto.enums.review import Mark
from erase_proto.errors import AppError
from erase_proto.schemas.analysis import Analysis, CategoryView
from erase_proto.schemas.categories import CategorySummary, DiscoveryGroup, LlmEstimate, LlmPrices, PostLabel
from erase_proto.schemas.llm import LlmConnection
from erase_proto.schemas.review import ReviewState
from erase_proto.schemas.validation import is_label_name
from erase_proto.services.analysis_service import AnalysisService
from erase_proto.services.classification_service import ClassificationService
from erase_proto.services.clustering_service import ClusteringService
from erase_proto.services.discovery_service import DiscoveryService
from erase_proto.services.label_service import LabelService
from erase_proto.services.naming_service import NamingService
from erase_proto.services.review_service import ReviewService
from erase_proto.services.scoring_service import ScoringService
from erase_proto.services.taxonomy_service import TaxonomyService
from erase_proto.services.workspace_service import WorkspaceService
from erase_proto.ui import resources, session
from erase_proto.ui.components import category_name, md, post_card

_MARK_OPTIONS = ["", Mark.KEEP.value, Mark.DELETE.value]


def render() -> None:
    a = session.need_analysis()
    if a is None:
        return
    st.header("Categories")
    tab_ai, tab_review, tab_compare = st.tabs(["AI categories", "Clusters", "HDBSCAN comparison"])
    with tab_ai:
        _ai(a)
    with tab_review:
        _review(a)
    with tab_compare:
        view = session.current_view()
        if view is not None:
            _compare_hdbscan(a, view)


def _ai(a: Analysis) -> None:
    r = session.review()
    try:
        connection = session.llm_connection()
    except AppError as e:
        st.info(e.message)
        return
    where = "on this machine" if connection.local else f"cloud service at {md(connection.host)}"
    st.caption(
        f"AI provider: {md(connection.preset)}, model {md(connection.model)}, {where}. Change it in AI settings."
    )
    notice = st.session_state.pop("llm_notice", None)
    if notice:
        st.success(notice)
    prices = _prices(connection)
    _discover(a, connection, prices)
    if r.taxonomy is None:
        return
    _label(a, connection, prices)
    if r.labels:
        _ai_review(a)


def _prices(connection: LlmConnection) -> LlmPrices:
    if connection.local:
        return LlmPrices()
    with st.expander("Prices for the cost estimate (optional)"):
        c1, c2 = st.columns(2)
        price_in = c1.number_input("USD per million input tokens", min_value=0.0, value=None, key="llm_price_in")
        price_out = c2.number_input("USD per million output tokens", min_value=0.0, value=None, key="llm_price_out")
    return LlmPrices(input_usd_per_mtok=price_in, output_usd_per_mtok=price_out)


def _discover(a: Analysis, connection: LlmConnection, prices: LlmPrices) -> None:
    r, llm = session.review(), resources.settings().llm
    if st.session_state.get("discovery_key") != id(a):
        try:
            st.session_state.discovery = DiscoveryService.discover(a, resources.topic_rules(), llm)
        except AppError as e:
            st.warning(e.message)
            return
        st.session_state.discovery_key = id(a)
    groups: list[DiscoveryGroup] = st.session_state.discovery
    with st.expander("Step 1: discover categories", expanded=r.taxonomy is None):
        st.write(
            f"Posts with a topic fall into {len(groups)} groups of similar posts. The model names each group from "
            "its most typical posts, then merges the names into categories."
        )
        estimate = NamingService.estimate(groups, connection, llm, prices)
        ready = _consent(estimate, "discover")
        label = "Discover categories" if r.taxonomy is None else "Discover again (clears AI labels and marks)"
        if not st.button(label, disabled=not ready):
            return
        bar = st.progress(0.0, text="Naming groups")

        def progress(done: int, total: int) -> None:
            bar.progress(done / total, text=f"Named {done} of {total} groups")

        try:
            taxonomy = NamingService.taxonomy(
                groups,
                resources.llm_client(connection),
                llm,
                on_progress=progress,
            )
        except AppError as e:
            st.error(e.message)
            return
        TaxonomyService.set_taxonomy(r, taxonomy)
        _used_consent("discover")
        st.session_state.llm_notice = f"Found {len(taxonomy.categories)} categories. Label the posts next."
        st.rerun()


def _label(a: Analysis, connection: LlmConnection, prices: LlmPrices) -> None:
    r, settings = session.review(), resources.settings()
    taxonomy = r.taxonomy
    if taxonomy is None:
        return
    ids = [p.id for p in a.archive.posts]
    todo = TaxonomyService.unclassified(ids, r)
    try:
        cache_dir = WorkspaceService.label_cache_dir(settings.paths, a.archive.account_id)
    except AppError as e:
        st.error(e.message)
        return
    with st.expander("Step 2: label every post", expanded=bool(todo)):
        st.write(
            f"{len(todo)} of {len(ids)} posts need a label. Posts with no words left after removing links, mentions, "
            "emoji and laughter are labeled No topic without the model; posts labeled before are not sent again."
        )
        if todo:
            estimate = ClassificationService.estimate(
                a.archive,
                todo,
                taxonomy,
                r.llm_focus,
                resources.topic_rules(),
                connection,
                settings.llm,
                prices,
                cache_dir,
            )
            ready = _consent(estimate, "label")
            if st.button(f"Label {len(todo)} posts", type="primary", disabled=not ready):
                _run_labels(a, todo, connection, cache_dir)
        if r.labels and st.button(
            "Label every post again", help="Posts whose text, categories and focus are unchanged come from the cache."
        ):
            r.labels.clear()
            st.rerun()


def _run_labels(a: Analysis, todo: list[str], connection: LlmConnection, cache_dir: Path) -> None:
    r, llm = session.review(), resources.settings().llm
    if r.taxonomy is None:
        return
    bar = st.progress(0.0, text="Labeling posts")

    def progress(done: int, total: int) -> None:
        bar.progress(done / total if total else 1.0, text=f"Labeled {done} of {total} posts")

    try:
        run = ClassificationService.classify(
            a.archive,
            todo,
            r.taxonomy,
            r.llm_focus,
            resources.topic_rules(),
            resources.llm_client(connection),
            llm,
            cache_dir,
            on_progress=progress,
        )
    except AppError as e:
        st.error(e.message + " Labels finished so far are cached; run again to continue.")
        return
    TaxonomyService.apply_run(r, run)
    _used_consent("label")
    st.session_state.llm_notice = (
        f"Labeled {len(run.labels)} posts in {run.seconds:.0f} s: {run.rule} by the no-topic rule, {run.cached} from "
        f"the cache, {run.sent} by the model in {run.requests} requests, {run.unclassified} left unclassified."
    )
    st.rerun()


def _consent(estimate: LlmEstimate, step: str) -> bool:
    """Show what a run sends. A cloud run needs a fresh checkbox each time."""
    sent = (
        f"{estimate.posts} posts ({estimate.characters:,} characters) in {estimate.requests} requests, "
        f"about {estimate.input_tokens:,} input and {estimate.output_tokens:,} output tokens"
    )
    if estimate.local:
        st.caption(f"Runs on this machine: {sent}. Nothing leaves it.")
        return True
    cost = f", about ${estimate.cost_usd:.2f}" if estimate.cost_usd is not None else ""
    st.warning(
        f"Sends to {md(estimate.host)}: {sent}{cost}. Only post text and kind are sent: no account email, no handles "
        "beyond those in the text."
    )
    n = st.session_state.get(f"consent_runs_{step}", 0)
    return st.checkbox(f"Send this to {md(estimate.host)}", key=f"consent_{step}_{n}")


def _used_consent(step: str) -> None:
    key = f"consent_runs_{step}"
    st.session_state[key] = st.session_state.get(key, 0) + 1


def _ai_review(a: Analysis) -> None:
    r, llm = session.review(), resources.settings().llm
    summaries = TaxonomyService.summaries(r, llm.summary_samples)
    with_relevance = any(sum(s.relevance.values()) for s in summaries)
    st.dataframe(pd.DataFrame([_summary_row(s, r, with_relevance) for s in summaries]), hide_index=True)
    if with_relevance:
        st.caption("Mark by relevance to your focus. A category's own mark wins over these.")
        cols = st.columns(len(Relevance))
        for col, level in zip(cols, Relevance, strict=True):
            _choose_mark(col, level.value.replace("_", " "), r.relevance_marks, level, f"rel_{level.value}")
    names = r.taxonomy.names() if r.taxonomy else []
    for summary in summaries:
        title = f"{md(summary.name)} — {summary.count} posts ({summary.share:.0%})"
        if summary.name in r.llm_category_marks:
            title += f" [{r.llm_category_marks[summary.name].value}]"
        with st.expander(title):
            st.caption(md(summary.description))
            if with_relevance:
                st.caption(
                    "Relevance: "
                    + ", ".join(f"{n} {level.value.replace('_', ' ')}" for level, n in summary.relevance.items())
                )
            if summary.low_confidence:
                st.caption(f"{summary.low_confidence} posts the model was unsure about")
            for pid in summary.sample_ids:
                post_card(a.archive.by_id[pid], note=_label_note(r.labels[pid]))
            _choose_mark(st.container(), "Mark", r.llm_category_marks, summary.name, f"llm_mk_{summary.name}")
            if not summary.builtin:
                _category_edits(summary.name, [n for n in names if n != summary.name])
    _review_queue(a)


def _summary_row(s: CategorySummary, r: ReviewState, with_relevance: bool) -> dict[str, object]:
    row: dict[str, object] = {"category": s.name, "posts": s.count, "share": f"{s.share:.0%}"}
    if with_relevance:
        row.update({level.value.replace("_", " "): s.relevance[level] for level in Relevance})
    row["unsure"] = s.low_confidence
    row["mark"] = r.llm_category_marks[s.name].value if s.name in r.llm_category_marks else ""
    return row


def _label_note(label: PostLabel) -> str:
    parts = [" + ".join(label.categories) or "unclassified"]
    if label.relevance is not None:
        parts.append(label.relevance.value.replace("_", " "))
    if label.confidence is not None:
        parts.append(f"{label.confidence.value} confidence")
    return " · ".join(parts)


def _choose_mark(where: DeltaGenerator, label: str, marks: dict[Any, Mark], target: Any, key: str) -> None:
    current = marks[target].value if target in marks else ""
    mark = where.radio(
        label,
        _MARK_OPTIONS,
        index=_MARK_OPTIONS.index(current),
        format_func=lambda m: m or "unmarked",
        key=key,
        horizontal=True,
    )
    if mark:
        marks[target] = Mark(mark)
    else:
        marks.pop(target, None)


def _category_edits(name: str, others: list[str]) -> None:
    r = session.review()
    c1, c2, c3 = st.columns([2, 2, 1])
    new = c1.text_input("New name", key=f"llm_rn_{name}")
    target = c2.selectbox("Merge into", others, key=f"llm_mg_{name}") if others else None
    try:
        if c1.button("Rename", key=f"llm_rnb_{name}", disabled=not new.strip()):
            TaxonomyService.rename(r, name, new)
            st.rerun()
        if target is not None and c2.button("Merge", key=f"llm_mgb_{name}"):
            TaxonomyService.merge(r, name, target)
            st.rerun()
    except AppError as e:
        st.error(e.message)
    if c3.button("Drop", key=f"llm_drop_{name}", help="Posts only in this category get labeled again."):
        affected = TaxonomyService.drop(r, name)
        st.session_state.llm_notice = f"Dropped {md(name)}. {len(affected)} posts need a new label (Step 2)."
        st.rerun()


def _review_queue(a: Analysis) -> None:
    r = session.review()
    queue = TaxonomyService.review_queue([p.id for p in a.archive.posts], r)
    st.subheader(f"Unsure posts ({len(queue)})")
    if not queue:
        st.caption("No low-confidence or unclassified posts left to check.")
        return
    st.caption("Posts the model was unsure about or could not label. Your choice here wins over category marks.")
    for pid in queue[:10]:
        cols = st.columns([6, 1, 1])
        with cols[0]:
            post_card(a.archive.by_id[pid], note=_label_note(r.labels[pid]))
        if cols[1].button("Keep", key=f"q_keep_{pid}"):
            r.post_marks[pid] = Mark.KEEP
            st.rerun()
        if cols[2].button("Delete", key=f"q_del_{pid}"):
            r.post_marks[pid] = Mark.DELETE
            st.rerun()


def _review(a: Analysis) -> None:
    r = session.review()
    clustering = resources.settings().clustering
    c1, c2, c3 = st.columns([3, 1, 1])
    k = c1.slider("Granularity (number of categories)", clustering.k_min, clustering.k_max, int(r.k))
    if k != r.k:
        if ReviewService.has_category_edits(r):
            st.warning("Changing granularity cleared merges, names, rejections and category marks (post marks stay).")
        r.k = k
        ReviewService.reset_categories(r)
    centered = st.toggle(
        "Language centering",
        value=r.centered,
        help="Subtracts each language's mean embedding so posts group by topic rather than by language. "
        "Turn it off to see the raw clustering. tau/delta defaults are tuned for centered similarities.",
    )
    if centered != r.centered:
        if ReviewService.has_category_edits(r):
            st.warning("Switching centering cleared merges, names, rejections and category marks (post marks stay).")
        r.centered = centered
        ReviewService.reset_categories(r)
    tau, delta = session.tau_delta()
    r.tau = c2.number_input("τ (min similarity)", 0.0, 1.0, tau, 0.01, format="%.2f")
    r.delta = c3.number_input("δ (within best)", 0.0, 0.5, delta, 0.01, format="%.2f")
    view = session.current_view()
    if view is None:
        return

    posts = a.embedded_posts()
    langs = [p.lang_class.value for p in posts]
    st.caption(
        f"{'Centered' if view.centered else 'Raw'} vectors. Agreement between categories and language "
        f"(adjusted Rand, 0 = independent): {ClusteringService.adjusted_rand(view.cut_rows, langs):.2f}"
    )
    st.dataframe(_category_rows(a, view, r), hide_index=True)
    vecs = a.vectors(view.centered)
    ids, mat = ScoringService.centroids(vecs, view.groups)
    centroid_of = dict(zip(ids, mat, strict=True))
    for g in view.group_ids:
        rows_g = np.flatnonzero(view.groups == g)
        title = f"{md(category_name(g, view))} — {len(rows_g)} posts"
        if g in r.rejected:
            title += " (rejected)"
        if g in r.category_marks:
            title += f" [{r.category_marks[g].value}]"
        with st.expander(title):
            st.caption("Top words: " + (md(", ".join(view.labels.get(g, []))) or "none"))
            sims = np.asarray(vecs[rows_g], dtype=np.float64) @ centroid_of[g]
            for i in rows_g[np.argsort(-sims)][:6]:
                post_card(posts[i])
            _category_controls(g, view, r)
    no_text = [p for p in a.archive.posts if p.lang_class == LangClass.NONE]
    with st.expander(f"No text — {len(no_text)} posts (media, emoji, links)"):
        for p in no_text[:6]:
            post_card(p)
        _mark_radio(-1, f"mk_{r.k}_none", r, st.container())


def _category_controls(g: int, view: CategoryView, r: ReviewState) -> None:
    cc = st.columns(4)
    name = cc[0].text_input("Rename", value=r.renames.get(g, ""), key=f"rn_{r.k}_{g}")
    if name.strip() and is_label_name(name):
        r.renames[g] = name.strip()
    elif name.strip():
        cc[0].warning("Use up to 60 characters on one line, without [ ] ( ) ! < > ` * _ # |")
    elif g in r.renames:
        del r.renames[g]
    _mark_radio(g, f"mk_{r.k}_{g}", r, cc[1])
    rej = cc[2].checkbox(
        "Reject (its posts fall back to their next category)", value=g in r.rejected, key=f"rj_{r.k}_{g}"
    )
    if rej and g not in r.rejected:
        r.rejected.append(g)
        st.rerun()
    if not rej and g in r.rejected:
        r.rejected.remove(g)
        st.rerun()
    others = [o for o in view.group_ids if o != g]
    if others:
        target = cc[3].selectbox(
            "Merge into", others, format_func=lambda o: category_name(o, view), key=f"mg_{r.k}_{g}"
        )
        if cc[3].button("Merge", key=f"mgb_{r.k}_{g}"):
            ReviewService.merge(r, g, int(target))
            st.rerun()


def _mark_radio(cat: int, key: str, r: ReviewState, where: DeltaGenerator) -> None:
    current = r.category_marks[cat].value if cat in r.category_marks else ""
    mark = where.radio(
        "Mark",
        _MARK_OPTIONS,
        index=_MARK_OPTIONS.index(current),
        format_func=lambda m: m or "unmarked",
        key=key,
        horizontal=True,
    )
    if mark:
        r.category_marks[cat] = Mark(mark)
    else:
        r.category_marks.pop(cat, None)


def _category_rows(a: Analysis, view: CategoryView, r: ReviewState) -> pd.DataFrame:
    sizes = view.sizes()
    prim = Counter(view.primary_rows)
    rows = []
    for g in view.group_ids:
        rows.append(
            {
                "id": g,
                "name": category_name(g, view),
                "posts (cluster)": sizes[g],
                "posts (primary)": prim.get(g, 0),
                "mark": r.category_marks[g].value if g in r.category_marks else "",
                "rejected": g in r.rejected,
                "terms": ", ".join(view.labels.get(g, [])[:6]),
            }
        )
    none_count = sum(1 for p in a.archive.posts if p.lang_class == LangClass.NONE)
    rows.append(
        {
            "id": -1,
            "name": "No text",
            "posts (cluster)": none_count,
            "posts (primary)": none_count,
            "mark": r.category_marks[-1].value if -1 in r.category_marks else "",
            "rejected": False,
            "terms": "media, emoji, links only",
        }
    )
    return pd.DataFrame(rows)


def _compare_hdbscan(a: Analysis, view: CategoryView) -> None:
    st.caption("HDBSCAN on the same vectors, next to the agglomerative cut. Noise is -1.")
    r = session.review()
    clustering = resources.settings().clustering
    c1, c2 = st.columns(2)
    centered = c1.toggle(
        "Language centering",
        value=r.centered,
        key="hdb_centered",
        help="Compare both methods on centered or raw vectors.",
    )
    mcs = c2.slider("HDBSCAN min cluster size", 2, 50, clustering.hdbscan_min_cluster_size)
    vecs = a.vectors(centered)
    if centered != view.centered:
        tau, delta = session.tau_delta()
        view = AnalysisService.category_view(
            a, r.k, resources.lexicon(), clustering.top_terms, tau, delta, centered=centered
        )
    if st.button("Run HDBSCAN"):
        with st.spinner("Clustering"):
            st.session_state.hdb = (mcs, centered, ClusteringService.hdbscan_labels(vecs, min_cluster_size=mcs))
    elif "hdb" not in st.session_state:
        return
    mcs_used, hdb_centered, hdb = st.session_state.hdb
    if len(hdb) != a.n:
        return
    if hdb_centered != centered:
        st.info(
            "The HDBSCAN result below was computed with centering "
            + ("on" if hdb_centered else "off")
            + ". Run it again to compare."
        )
    posts = a.embedded_posts()
    langs = [p.lang_class.value for p in posts]
    texts = [p.clean_text for p in posts]
    m = st.columns(5)
    m[0].metric("HDBSCAN clusters", len(set(hdb.tolist()) - {-1}))
    m[1].metric("Noise", f"{float(np.mean(hdb == -1)):.0%}")
    m[2].metric("Agglomerative k", len(view.group_ids))
    m[3].metric("ARI agglomerative vs HDBSCAN", f"{ClusteringService.adjusted_rand(view.cut_rows, hdb):.3f}")
    m[4].metric(
        "ARI agglomerative vs language",
        f"{ClusteringService.adjusted_rand(view.cut_rows, langs):.3f}",
        help="Near 0 means categories don't just follow language.",
    )
    hl = LabelService.label_categories(texts, hdb.tolist(), resources.lexicon(), clustering.top_terms)
    left, right = st.columns(2)
    with left:
        st.subheader("Agglomerative")
        agg_rows = [
            {"id": g, "size": int((view.cut_rows == g).sum()), "terms": ", ".join(view.labels.get(g, [])[:6])}
            for g in sorted(set(view.cut_rows.tolist()))
        ]
        st.dataframe(pd.DataFrame(agg_rows), hide_index=True)
    with right:
        st.subheader(f"HDBSCAN (min size {mcs_used})")
        hdb_rows = [
            {"id": c, "size": int((hdb == c).sum()), "terms": ", ".join(hl.get(c, [])[:6]) if c >= 0 else "noise"}
            for c in sorted(set(hdb.tolist()))
        ]
        st.dataframe(pd.DataFrame(hdb_rows), hide_index=True)
    ct = pd.crosstab(pd.Series(view.cut_rows, name="agglomerative"), pd.Series(hdb, name="hdbscan"))
    st.plotly_chart(px.imshow(ct, text_auto=True, aspect="auto", title="Posts per (agglomerative, HDBSCAN) pair"))
    if a.n >= 3:
        from sklearn.decomposition import PCA

        xy = PCA(n_components=2, random_state=0).fit_transform(vecs)
        df = pd.DataFrame(
            {
                "x": xy[:, 0],
                "y": xy[:, 1],
                "agglomerative": view.cut_rows.astype(str),
                "hdbscan": hdb.astype(str),
                "language": langs,
                "text": [t[:80] for t in texts],
            }
        )
        l2, r2, x2 = st.columns(3)
        l2.plotly_chart(
            px.scatter(df, x="x", y="y", color="agglomerative", hover_data=["text"], title="PCA, agglomerative")
        )
        r2.plotly_chart(px.scatter(df, x="x", y="y", color="hdbscan", hover_data=["text"], title="PCA, HDBSCAN"))
        x2.plotly_chart(px.scatter(df, x="x", y="y", color="language", hover_data=["text"], title="PCA, language"))


render()
