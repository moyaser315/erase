"""Insights screen: your history on X in headline numbers and charts."""

from collections import Counter
from datetime import datetime

import pandas as pd
import plotly.express as px
import plotly.graph_objects as go
import streamlit as st

from erase_proto.enums.browse import LensSource
from erase_proto.enums.llm import Relevance
from erase_proto.enums.post import LangClass
from erase_proto.schemas.analysis import Analysis
from erase_proto.schemas.browse import CategoryLens, StoryHighlights
from erase_proto.services.insights_service import InsightsService
from erase_proto.services.story_service import StoryService
from erase_proto.ui import resources, session
from erase_proto.ui.cards import StatTile, stat_tiles
from erase_proto.ui.components import lens, lens_colors, tweet_cards
from erase_proto.ui.theme import ACCENT, LANG_COLORS, MUTED, PALETTE, REL_COLORS

_WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
_REL_COLORS = REL_COLORS
_LANG_COLORS = {k: v for k, v in LANG_COLORS.items() if k != LangClass.NONE}


def render() -> None:
    a = session.need_analysis()
    lz = lens()
    if a is None or lz is None:
        return
    st.header("Insights")
    offset = _offset()
    posts = a.archive.posts
    topic_ids = lz.topic_ids()
    eras = InsightsService.eras(posts, topic_ids, resources.settings().insights.era_min_posts)
    h = StoryService.highlights(posts, topic_ids, eras, offset)
    colors = lens_colors(lz)
    st.html(stat_tiles(_tiles(h, lz, colors)))

    st.plotly_chart(_topic_bars(a, lz, colors))
    c1, c2 = st.columns(2)
    c1.plotly_chart(_kind_donut(h))
    if lz.source == LensSource.AI:
        c2.plotly_chart(_focus_donut())
    st.plotly_chart(_per_year(a, lz, colors, topic_ids))
    st.plotly_chart(_heatmap(a, offset))
    st.plotly_chart(_languages(a))
    _drift(a)
    if h.most_liked:
        st.subheader("Your most liked posts")
        tweet_cards([a.archive.by_id[pid] for pid in h.most_liked], lz)


def _offset() -> float:
    local = datetime.now().astimezone().utcoffset()
    default = round(local.total_seconds() / 3600) if local is not None else 0
    options = list(range(-12, 15))
    return float(
        st.select_slider(
            "Your time zone (hours from UTC), for the times of day",
            options=options,
            value=default if default in options else 0,
            key="insights_offset",
            format_func=lambda o: f"UTC{o:+d}",
        )
    )


def _tiles(h: StoryHighlights, lz: CategoryLens, colors: dict[int, str]) -> list[StatTile]:
    tiles = [
        StatTile(title="On X for", value=f"{h.years_active} years", detail=f"since {h.first_post or '-'}"),
        StatTile(
            title="Posts",
            value=f"{h.posts:,}",
            detail=f"{h.originals:,} posts · {h.replies:,} replies · {h.reposts:,} reposts",
            color=PALETTE[1],
        ),
    ]
    if h.busiest_year is not None:
        tiles.append(
            StatTile(
                title="Busiest year",
                value=str(h.busiest_year),
                detail=f"{h.busiest_year_posts:,} posts",
                color=PALETTE[3],
            )
        )
    if h.top_category is not None:
        tiles.append(
            StatTile(
                title="Your #1 topic",
                value=lz.names[h.top_category],
                detail=f"{h.top_category_share:.0%} of posts with a topic",
                color=colors[h.top_category],
            )
        )
    if h.longest_era is not None:
        e = h.longest_era
        tiles.append(
            StatTile(
                title="Longest era",
                value=lz.names[e.category],
                detail=f"{e.start} – {e.end} · {e.quarters} quarters",
                color=colors[e.category],
            )
        )
    if h.rising is not None:
        tiles.append(
            StatTile(
                title="Rising",
                value=lz.names[h.rising.category],
                detail=f"{h.rising.early:.0%} → {h.rising.late:.0%} of your posts",
                color=colors[h.rising.category],
            )
        )
    if h.faded is not None:
        tiles.append(
            StatTile(
                title="Left behind",
                value=lz.names[h.faded.category],
                detail=f"{h.faded.early:.0%} → {h.faded.late:.0%} of your posts",
                color=colors[h.faded.category],
            )
        )
    peak = f" · busiest hour {h.peak_hour}:00" if h.peak_hour is not None else ""
    tiles.append(
        StatTile(title="Night owl", value=f"{h.night_share:.0%}", detail=f"posted midnight–5 am{peak}", color="#7856FF")
    )
    if h.first_year is not None and h.last_year is not None and h.first_year != h.last_year:
        tiles.append(
            StatTile(
                title="Arabic",
                value=f"{h.arabic_first:.0%} → {h.arabic_last:.0%}",
                detail=f"of posts with text, {h.first_year} vs {h.last_year}",
                color=_LANG_COLORS[LangClass.ARABIC],
            )
        )
    tiles.append(
        StatTile(
            title="Longest streak",
            value=f"{h.longest_streak_days} days",
            detail="in a row with a post",
            color="#FF7A00",
        )
    )
    if lz.source == LensSource.AI:
        rel = Counter(label.relevance for label in session.review().labels.values() if label.relevance is not None)
        if rel:
            tiles.append(
                StatTile(
                    title="Fits your focus",
                    value=f"{rel[Relevance.KEEP]:,}",
                    detail=f"{rel[Relevance.BORDERLINE]:,} borderline · {rel[Relevance.OFF_TOPIC]:,} off topic",
                    color=_REL_COLORS[Relevance.KEEP],
                )
            )
    return tiles


def _donut(df: pd.DataFrame, names: str, colors: dict[str, str], title: str) -> go.Figure:
    fig = px.pie(df, names=names, values="posts", hole=0.6, color=names, color_discrete_map=colors)
    fig.update_traces(textposition="inside", textinfo="percent", sort=False)
    fig.update_layout(
        title=title, height=380, margin={"t": 50, "l": 0, "r": 0, "b": 0}, legend={"orientation": "h", "title": None}
    )
    return fig


def _topic_bars(a: Analysis, lz: CategoryLens, colors: dict[int, str]) -> go.Figure:
    counts = Counter(lz.primary.get(p.id, -2) for p in a.archive.posts)
    total = sum(counts.values()) or 1
    order = sorted(counts, key=lambda c: (c in lz.builtin, -counts[c]))
    names = [lz.names.get(c, "Unlabeled") for c in order]
    fig = go.Figure(
        go.Bar(
            x=[counts[c] for c in order],
            y=names,
            orientation="h",
            marker_color=[colors.get(c, MUTED) for c in order],
            text=[f"{counts[c] / total:.0%}" for c in order],
            textposition="outside",
            cliponaxis=False,
            hovertemplate="%{y}: %{x} posts<extra></extra>",
        )
    )
    fig.update_layout(
        title="What you post about",
        height=max(320, 28 * len(order) + 80),
        margin={"t": 50, "l": 0, "r": 50, "b": 0},
        yaxis={"autorange": "reversed"},
        xaxis_title="posts",
    )
    return fig


def _focus_donut() -> go.Figure:
    r = session.review()
    rel = Counter(label.relevance for label in r.labels.values() if label.relevance is not None)
    rows = [{"fit": level.value.replace("_", " "), "posts": rel[level]} for level in Relevance]
    cmap = {level.value.replace("_", " "): _REL_COLORS[level] for level in Relevance}
    focus = r.llm_focus or "your focus"
    return _donut(pd.DataFrame(rows), "fit", cmap, f"Fit with your focus: {focus[:40]}")


def _kind_donut(h: StoryHighlights) -> go.Figure:
    rows = [{"kind": "posts", "posts": h.originals}, {"kind": "replies", "posts": h.replies}]
    rows.append({"kind": "reposts", "posts": h.reposts})
    cmap = {"posts": ACCENT, "replies": PALETTE[2], "reposts": PALETTE[3]}
    return _donut(pd.DataFrame(rows), "kind", cmap, "Posts, replies and reposts")


def _per_year(a: Analysis, lz: CategoryLens, colors: dict[int, str], topic_ids: dict[str, int]) -> go.Figure:
    counts = Counter((p.created_at[:4], lz.primary.get(p.id, -2)) for p in a.archive.posts)
    rows = [{"year": y, "topic": lz.names.get(c, "Unlabeled"), "posts": n} for (y, c), n in counts.items()]
    order = [lz.names[c] for c in lz.names]
    fig = px.bar(
        pd.DataFrame(rows),
        x="year",
        y="posts",
        color="topic",
        color_discrete_map={lz.names[c]: colors[c] for c in lz.names},
        category_orders={"topic": order},
    )
    fig.update_layout(
        title="Posts per year",
        height=520,
        margin={"t": 50, "l": 0, "r": 0, "b": 0},
        legend={"orientation": "h", "title": None, "y": -0.15},
        bargap=0.2,
    )
    return fig


def _heatmap(a: Analysis, offset: float) -> go.Figure:
    grid = StoryService.hour_weekday(a.archive.posts, offset)
    fig = go.Figure(
        go.Heatmap(
            z=grid,
            x=[f"{h:02d}" for h in range(24)],
            y=_WEEKDAYS,
            colorscale=[[0, "rgba(29,155,240,0.04)"], [1, ACCENT]],
            hovertemplate="%{y} %{x}:00 · %{z} posts<extra></extra>",
            showscale=False,
            xgap=2,
            ygap=2,
        )
    )
    fig.update_layout(
        title=f"When you post (UTC{offset:+.0f})",
        height=300,
        margin={"t": 50, "l": 0, "r": 0, "b": 0},
        yaxis={"autorange": "reversed"},
    )
    return fig


def _languages(a: Analysis) -> go.Figure:
    counts = Counter((p.created_at[:4], p.lang_class) for p in a.archive.posts if p.lang_class != LangClass.NONE)
    rows = [{"year": y, "language": k.value, "posts": n} for (y, k), n in counts.items()]
    df = pd.DataFrame(rows)
    years = sorted(df["year"].unique())
    langs = [k.value for k in _LANG_COLORS]
    full = pd.MultiIndex.from_product([years, langs], names=["year", "language"])
    df = df.set_index(["year", "language"]).reindex(full, fill_value=0).reset_index()
    fig = px.area(
        df,
        x="year",
        y="posts",
        color="language",
        groupnorm="percent",
        line_shape="spline",
        color_discrete_map={k.value: c for k, c in _LANG_COLORS.items()},
        category_orders={"language": langs},
    )
    fig.update_layout(
        title="Languages over time", height=320, margin={"t": 50, "l": 0, "r": 0, "b": 0}, yaxis_title="% of posts"
    )
    return fig


def _drift(a: Analysis) -> None:
    insights = resources.settings().insights
    drift = InsightsService.vocabulary_drift(
        a.archive.posts, resources.lexicon(), insights.drift_top_n, insights.drift_min_count
    )
    if not drift.rising and not drift.falling:
        return
    st.subheader(f"Words you picked up and dropped: {drift.first_year} → {drift.last_year}")
    c1, c2 = st.columns(2)
    for col, terms, color, title in (
        (c1, drift.rising[:10], "#00BA7C", "Picked up"),
        (c2, drift.falling[:10], "#F91880", "Dropped"),
    ):
        if not terms:
            continue
        df = pd.DataFrame([{"word": t.term, "change": abs(t.change) * 1000} for t in terms])
        fig = px.bar(df, x="change", y="word", orientation="h", color_discrete_sequence=[color], title=title)
        fig.update_layout(
            height=360,
            margin={"t": 50, "l": 0, "r": 0, "b": 0},
            yaxis={"autorange": "reversed", "title": None},
            xaxis_title="change per 1,000 words",
        )
        col.plotly_chart(fig)


render()
