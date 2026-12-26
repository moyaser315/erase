"""Eras screen: the posting eras as a timeline and as chapters, the topic mix over time, likes vs posts."""

from collections import Counter
from datetime import date

import pandas as pd
import plotly.express as px
import plotly.graph_objects as go
import streamlit as st

from erase_proto.enums.browse import LensSource
from erase_proto.schemas.analysis import Analysis, CategoryView
from erase_proto.schemas.browse import CategoryLens
from erase_proto.schemas.insights import Era
from erase_proto.services.analysis_service import AnalysisService
from erase_proto.services.insights_service import InsightsService
from erase_proto.services.story_service import StoryService
from erase_proto.ui import resources, session
from erase_proto.ui.cards import CSS, CardInfo, chapter, tweet_card
from erase_proto.ui.components import category_name, lens, lens_colors, owner

MAX_CHAPTERS = 12


def render() -> None:
    a = session.need_analysis()
    lz = lens()
    if a is None or lz is None:
        return
    st.header("Eras")
    source = "AI categories" if lz.source == LensSource.AI else "embedding clusters"
    st.caption(
        f"An era is a run of quarters where one topic led your posts ({source}; posts with no real topic are left "
        "out)."
    )
    topic_ids = lz.topic_ids()
    eras = InsightsService.eras(a.archive.posts, topic_ids, resources.settings().insights)
    if eras:
        colors = lens_colors(lz)
        _timeline(eras, lz, colors)
        _chapters(a, eras, lz, colors, topic_ids)
        _topic_mix(a, lz, colors, topic_ids)
    else:
        st.info("No era yet: no topic led your posts clearly for at least two quarters in a row.")
    view = session.current_view()
    if view is not None:
        with st.expander("Likes vs posts (embedding clusters)"):
            _likes_vs_posts(a, view)


def _timeline(eras: list[Era], lz: CategoryLens, colors: dict[int, str]) -> None:
    order = list(dict.fromkeys(e.category for e in eras))
    df = pd.DataFrame(
        [
            {
                "era": lz.names[e.category],
                "start": _q_to_date(e.start),
                "end": _q_to_date(e.end, end=True),
                "when": f"{e.start} – {e.end}",
                "share": f"{e.share:.0%}",
            }
            for e in eras
        ]
    )
    fig = px.timeline(
        df,
        x_start="start",
        x_end="end",
        y="era",
        color="era",
        color_discrete_map={lz.names[c]: colors[c] for c in order},
        category_orders={"era": [lz.names[c] for c in order]},
        hover_data={"when": True, "share": True, "start": False, "end": False, "era": False},
    )
    fig.update_traces(marker_line_width=0, opacity=0.95)
    fig.update_layout(
        title="Your eras",
        showlegend=False,
        height=max(260, 46 * len(order) + 90),
        margin={"t": 50, "l": 0, "r": 0, "b": 0},
        yaxis_title=None,
        xaxis_title=None,
        bargap=0.35,
    )
    st.plotly_chart(fig)


def _chapters(
    a: Analysis, eras: list[Era], lz: CategoryLens, colors: dict[int, str], topic_ids: dict[str, int]
) -> None:
    shown = eras
    if len(shown) > MAX_CHAPTERS:
        longest = sorted(eras, key=lambda e: (-_quarters(e), e.start))[:MAX_CHAPTERS]
        shown = sorted(longest, key=lambda e: e.start)
    st.subheader("Your story in chapters")
    if len(shown) < len(eras):
        st.caption(f"The {len(shown)} longest of {len(eras)} eras, each with its most liked post.")
    else:
        st.caption("Each era with its most liked post. Click a post to open it on X.")
    who = owner()
    parts = []
    for n, e in enumerate(shown, start=1):
        top = StoryService.era_top_post(a.archive.posts, topic_ids, e)
        card = tweet_card(top, who, CardInfo()) if top is not None else ""
        q = _quarters(e)
        parts.append(
            chapter(
                n,
                lz.names[e.category],
                f"{e.start} – {e.end}",
                f"{q} quarter{'s' if q > 1 else ''} · {e.share:.0%} of posts",
                colors[e.category],
                card,
            )
        )
    st.html(CSS + '<div class="ers-grid">' + "".join(parts) + "</div>")


def _topic_mix(a: Analysis, lz: CategoryLens, colors: dict[int, str], topic_ids: dict[str, int]) -> None:
    counts = Counter((InsightsService.quarter(p.created_at), topic_ids[p.id]) for p in a.archive.posts)
    rows = [{"quarter": q, "topic": lz.names[c], "posts": n} for (q, c), n in counts.items() if c >= 0]
    if not rows:
        return
    df = pd.DataFrame(rows)
    quarters = sorted(df["quarter"].unique(), key=lambda q: (int(q[:4]), int(q[5:])))
    topics = [lz.names[c] for c in lz.names if c >= 0 and lz.names[c] in set(df["topic"])]
    full = pd.MultiIndex.from_product([quarters, topics], names=["quarter", "topic"])
    df = df.set_index(["quarter", "topic"]).reindex(full, fill_value=0).reset_index()
    fig = px.area(
        df,
        x="quarter",
        y="posts",
        color="topic",
        groupnorm="percent",
        line_shape="spline",
        color_discrete_map={lz.names[c]: colors[c] for c in lz.names},
        category_orders={"quarter": quarters, "topic": topics},
    )
    fig.update_traces(line_width=0.5)
    fig.update_layout(
        title="Topic mix over time (share of each quarter's posts)",
        height=440,
        margin={"t": 50, "l": 0, "r": 0, "b": 0},
        yaxis_title="% of posts",
        xaxis_title=None,
        legend_title=None,
    )
    st.plotly_chart(fig)


def _likes_vs_posts(a: Analysis, view: CategoryView) -> None:
    if st.button("Compare with my likes (embeds liked posts)"):
        with st.spinner("Embedding likes"):
            cats = AnalysisService.like_categories(
                a, session.analysis_client(), view, resources.lexicon(), session.review().rejected
            )
            st.session_state.like_cats = (st.session_state.get("view_key"), cats)
    like_cats = st.session_state.get("like_cats")
    if like_cats and like_cats[0] == st.session_state.get("view_key"):
        rows = InsightsService.likes_vs_posts(view.primary_rows, like_cats[1], view.group_ids)
        df = pd.DataFrame(
            [
                {"category": category_name(s.category, view), "posts": s.posts_share, "likes": s.likes_share}
                for s in rows
            ]
        )
        fig = go.Figure(
            [
                go.Bar(name="posts", x=df["category"], y=df["posts"]),
                go.Bar(name="likes", x=df["category"], y=df["likes"]),
            ]
        )
        fig.update_layout(barmode="group", title="Share of posts vs share of likes per category")
        st.plotly_chart(fig)


def _quarters(e: Era) -> int:
    return (int(e.end[:4]) - int(e.start[:4])) * 4 + int(e.end[5:]) - int(e.start[5:]) + 1


def _q_to_date(q: str, end: bool = False) -> date:
    y, n = int(q[:4]), int(q[5:])
    if end:
        return date(y + (n == 4), 1 if n == 4 else 3 * n + 1, 1)
    return date(y, 3 * (n - 1) + 1, 1)


render()
