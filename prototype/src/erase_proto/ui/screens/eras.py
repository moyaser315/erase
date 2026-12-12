"""Eras screen: posting eras, language mix, rhythm, vocabulary drift, likes vs posts."""

from collections import Counter
from datetime import date

import pandas as pd
import plotly.express as px
import plotly.graph_objects as go
import streamlit as st

from erase_proto.schemas.analysis import Analysis, CategoryView
from erase_proto.services.analysis_service import AnalysisService
from erase_proto.services.insights_service import InsightsService
from erase_proto.ui import resources, session
from erase_proto.ui.components import category_name, md


def render() -> None:
    a = session.need_analysis()
    view = session.current_view()
    if a is None or view is None:
        return
    insights = resources.settings().insights
    st.header("Eras")
    primary = AnalysisService.primary_by_id(a, view)
    posts = a.archive.posts
    era_list = InsightsService.eras(posts, primary, insights.era_min_posts)
    if era_list:
        df = pd.DataFrame(
            [
                {
                    "era": category_name(e.category, view),
                    "start": _q_to_date(e.start),
                    "end": _q_to_date(e.end, end=True),
                    "share": e.share,
                    "range": f"{e.start}–{e.end}",
                }
                for e in era_list
            ]
        )
        fig = px.timeline(
            df, x_start="start", x_end="end", y="era", color="era", hover_data=["range", "share"], title="Posting eras"
        )
        st.plotly_chart(fig)
    else:
        st.info("Not enough posts per quarter to find eras.")

    qcounts = Counter((InsightsService.quarter(p.created_at), primary[p.id]) for p in posts if primary[p.id] >= 0)
    if qcounts:
        df = pd.DataFrame(
            [{"quarter": q, "category": category_name(c, view), "posts": n} for (q, c), n in qcounts.items()]
        )
        df = df.sort_values("quarter")
        st.plotly_chart(
            px.bar(df, x="quarter", y="posts", color="category", title="Posts per quarter by primary category")
        )

    mix = InsightsService.language_mix(posts)
    df = pd.DataFrame(
        [{"quarter": m.quarter, "language": k.value, "posts": v} for m in mix for k, v in m.counts.items()]
    )
    st.plotly_chart(px.bar(df, x="quarter", y="posts", color="language", title="Language mix per quarter"))

    rh = InsightsService.rhythm(posts)
    c1, c2 = st.columns(2)
    c1.plotly_chart(px.bar(x=list(range(24)), y=rh.by_hour, labels={"x": "hour (UTC)", "y": "posts"}, title="By hour"))
    c2.plotly_chart(
        px.bar(
            x=["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
            y=rh.by_weekday,
            labels={"x": "", "y": "posts"},
            title="By weekday",
        )
    )
    st.metric(
        "Longest daily streak", f"{rh.longest_streak_days} days", help=f"starting {md(str(rh.longest_streak_start))}"
    )

    drift = InsightsService.vocabulary_drift(posts, resources.lexicon(), insights.drift_top_n, insights.drift_min_count)
    st.subheader(f"Vocabulary drift: {drift.first_year} → {drift.last_year}")
    c1, c2 = st.columns(2)
    c1.caption("Rising")
    c1.dataframe(pd.DataFrame([t.model_dump() for t in drift.rising]), hide_index=True)
    c2.caption("Falling")
    c2.dataframe(pd.DataFrame([t.model_dump() for t in drift.falling]), hide_index=True)
    _likes_vs_posts(a, view)


def _likes_vs_posts(a: Analysis, view: CategoryView) -> None:
    st.subheader("Likes vs posts")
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


def _q_to_date(q: str, end: bool = False) -> date:
    y, n = int(q[:4]), int(q[5:])
    if end:
        return date(y + (n == 4), 1 if n == 4 else 3 * n + 1, 1)
    return date(y, 3 * (n - 1) + 1, 1)


render()
