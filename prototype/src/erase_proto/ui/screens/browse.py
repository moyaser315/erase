"""Browse screen: every category as a tile, then its posts as cards that open on X."""

from collections.abc import Sequence

import pandas as pd
import plotly.express as px
import streamlit as st

from erase_proto.enums.browse import LensSource, PostSort
from erase_proto.enums.llm import Relevance
from erase_proto.enums.post import PostKind
from erase_proto.enums.review import Mark
from erase_proto.schemas.analysis import Analysis
from erase_proto.schemas.archive import Post
from erase_proto.schemas.browse import CategoryLens, CategoryProfile, PostFilter
from erase_proto.services.browse_service import BrowseService
from erase_proto.ui import session
from erase_proto.ui.cards import category_header, sparkline
from erase_proto.ui.components import lens, lens_colors, md, tweet_cards
from erase_proto.ui.theme import LANG_COLORS

PAGE = 24
_TILES_PER_ROW = 3


def render() -> None:
    a = session.need_analysis()
    lz = lens()
    if a is None or lz is None:
        return
    st.header("Browse")
    labels = session.review().labels if lz.source == LensSource.AI else {}
    profiles = BrowseService.profiles(a.archive.posts, lz, labels)
    if lz.source == LensSource.CLUSTERS:
        st.caption("Showing the embedding clusters. Label your posts on Categories to browse the AI categories.")
    selected = st.session_state.get("browse_cat")
    by_id = {p.id: p for p in profiles}
    if selected in by_id:
        _category(a, lz, by_id[selected], profiles)
    else:
        _overview(a, lz, profiles)


def _open(cid: int | None) -> None:
    st.session_state.browse_cat = cid
    st.session_state.browse_limit = PAGE


def _overview(a: Analysis, lz: CategoryLens, profiles: list[CategoryProfile]) -> None:
    colors = lens_colors(lz)
    st.caption(f"{len(profiles)} categories · {len(a.archive.posts)} posts. Open a category to see its posts.")
    df = pd.DataFrame([{"category": p.name, "posts": p.count, "color": str(p.id)} for p in profiles])
    fig = px.treemap(
        df,
        path=["category"],
        values="posts",
        color="color",
        color_discrete_map={str(p.id): colors[p.id] for p in profiles},
    )
    fig.update_traces(textinfo="label+value+percent root", hovertemplate="%{label}: %{value} posts<extra></extra>")
    fig.update_layout(margin={"t": 10, "l": 0, "r": 0, "b": 0}, height=340)
    st.plotly_chart(fig)

    years = sorted({int(p.created_at[:4]) for p in a.archive.posts})
    for row in range(0, len(profiles), _TILES_PER_ROW):
        cols = st.columns(_TILES_PER_ROW)
        for col, p in zip(cols, profiles[row : row + _TILES_PER_ROW], strict=False):
            with col.container(border=True):
                st.html(category_header(p.name, colors[p.id]) + sparkline(p.per_year, years, colors[p.id]))
                span = f"{p.first[:4]}–{p.last[:4]}" if p.first and p.last else ""
                st.caption(f"{p.count} posts · {p.share:.0%} · {span} · ♡ {p.likes}")
                if p.description:
                    st.caption(md(p.description))
                st.button("Browse →", key=f"browse_open_{p.id}", on_click=_open, args=(p.id,))

    st.subheader("Search every post")
    query = st.text_input("Words to find", key="browse_all_query", placeholder="e.g. rust, الأهلي, exams")
    if query.strip():
        found = BrowseService.posts(a.archive.posts, lz, {}, PostFilter(query=query))
        st.caption(f"{len(found)} posts match")
        _cards_page(found, lz, show_category=True)


def _category(a: Analysis, lz: CategoryLens, p: CategoryProfile, profiles: Sequence[CategoryProfile]) -> None:
    colors = lens_colors(lz)
    r = session.review()
    st.button("← All categories", on_click=_open, args=(None,))
    st.html(category_header(p.name, colors[p.id], size="1.7rem"))
    if p.description:
        st.caption(md(p.description))

    m = st.columns(5 if lz.source == LensSource.AI else 4)
    m[0].metric("Posts", p.count, help=f"{p.share:.1%} of all posts")
    m[1].metric("Since", p.first[:4] if p.first else "-", help=f"Latest post {p.last or '-'}")
    m[2].metric("Peak year", p.peak_year or "-", help=f"{p.per_year.get(p.peak_year or 0, 0)} posts")
    m[3].metric("Likes received", f"{p.likes:,}")
    if lz.source == LensSource.AI:
        m[4].metric(
            "On focus",
            p.relevance[Relevance.KEEP],
            help=f"{p.relevance[Relevance.BORDERLINE]} borderline, {p.relevance[Relevance.OFF_TOPIC]} off topic",
        )

    widget = f"browse_mark_{lz.source.value}_{p.id}"
    if lz.source == LensSource.AI:
        _decision(r.llm_category_marks, p.name, widget)
    else:
        _decision(r.category_marks, p.id, widget)

    c1, c2 = st.columns([3, 2])
    years = pd.DataFrame([{"year": str(y), "posts": n} for y, n in p.per_year.items()])
    bar = px.bar(years, x="year", y="posts", color_discrete_sequence=[colors[p.id]], title="Posts per year")
    bar.update_layout(margin={"t": 40, "l": 0, "r": 0, "b": 0}, height=260)
    c1.plotly_chart(bar)
    langs = pd.DataFrame([{"language": k.value, "posts": v} for k, v in p.languages.items() if v])
    pie = px.pie(
        langs,
        names="language",
        values="posts",
        hole=0.55,
        title="Language",
        color="language",
        color_discrete_map={k.value: c for k, c in LANG_COLORS.items()},
    )
    pie.update_layout(margin={"t": 40, "l": 0, "r": 0, "b": 0}, height=260, showlegend=True)
    c2.plotly_chart(pie)

    f1, f2, f3 = st.columns([3, 2, 2])
    query = f1.text_input("Search in this category", key=f"browse_q_{p.id}")
    sort = f2.selectbox("Sort", list(PostSort), format_func=lambda s: s.value.capitalize(), key="browse_sort")
    kinds = f3.pills("Kinds", list(PostKind), selection_mode="multi", format_func=lambda k: k.value, key="browse_kinds")
    relevance: list[Relevance] = []
    if lz.source == LensSource.AI:
        relevance = st.pills(
            "Fit with your focus",
            list(Relevance),
            selection_mode="multi",
            format_func=lambda v: v.value.replace("_", " "),
            key="browse_rel",
        )
    flt = PostFilter(category=p.id, query=query, sort=sort, kinds=list(kinds), relevance=list(relevance))
    posts = BrowseService.posts(a.archive.posts, lz, r.labels, flt)
    st.caption(f"{len(posts)} of {p.count} posts. Click a card to open it on X.")
    _cards_page(posts, lz, show_category=False)


def _decision[K: (int, str)](marks: dict[K, Mark], key: K, widget: str) -> None:
    current = marks[key].value if key in marks else None
    choice = st.segmented_control(
        "Your decision for this category", [Mark.KEEP.value, Mark.DELETE.value], default=current, key=widget
    )
    if choice:
        marks[key] = Mark(choice)
    else:
        marks.pop(key, None)


def _cards_page(posts: Sequence[Post], lz: CategoryLens, show_category: bool) -> None:
    limit = st.session_state.get("browse_limit", PAGE)
    tweet_cards(posts[:limit], lz, show_category=show_category)
    if len(posts) > limit:
        st.button(
            f"Show more ({len(posts) - limit} left)",
            on_click=lambda: st.session_state.update(browse_limit=limit + PAGE),
        )


render()
