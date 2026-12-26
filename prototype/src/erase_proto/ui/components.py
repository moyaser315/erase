"""Small pieces of UI shared by several screens."""

import html
import re
from collections.abc import Sequence

import streamlit as st

from erase_proto.enums.browse import LensSource
from erase_proto.enums.post import LangClass
from erase_proto.schemas.analysis import CategoryView
from erase_proto.schemas.archive import Post
from erase_proto.schemas.browse import CategoryLens
from erase_proto.services.analysis_service import AnalysisService
from erase_proto.services.browse_service import BrowseService
from erase_proto.ui import resources, session
from erase_proto.ui.cards import CardInfo, Owner, tweet_card, tweet_grid
from erase_proto.ui.theme import category_colors

# Every ASCII punctuation mark: CommonMark lets each be backslash-escaped, which leaves no link, image, HTML,
# emphasis, LaTeX ($) or Streamlit directive (:) to interpret.
_MARKDOWN_PUNCTUATION = re.compile(r"([!-/:-@\[-`{-~])")


def md(text: str) -> str:
    """Text from outside the code (model output, archive data, URLs, paths, typed input) for anything Streamlit renders
    as Markdown, labels included: one line, shown as written, never a link, image or format."""
    return _MARKDOWN_PUNCTUATION.sub(r"\\\1", " ".join(text.split()))


def category_name(cat: int, view: CategoryView | None) -> str:
    """The user's name for a category, else its built-in topic, else its id and top three terms."""
    if cat == -1:
        return "No text"
    r = session.review()
    # Unicode isolates (FSI ... PDI) keep Arabic names from reordering the text around them.
    if cat in r.renames:
        return f"⁨{r.renames[cat]}⁩"
    if view is not None and cat in view.topics:
        return f"#{cat} ⁨{resources.topics().topics[view.topics[cat]].name}⁩"
    terms = view.labels.get(cat, []) if view else []
    label = " · ".join(terms[:3]) if terms else "(no words)"
    return f"#{cat} ⁨{label}⁩"


def post_card(p: Post, note: str = "") -> None:
    """A post, rendered so Arabic reads right-to-left. dir="auto" follows the first strong character, which is a
    Latin @mention in many Arabic replies, so Arabic posts get rtl."""
    meta = f"{p.created_at[:10]} · {p.kind.value} · {p.lang_class.value}"
    if note:
        meta += f" · {note}"
    direction = "rtl" if p.lang_class == LangClass.ARABIC else "auto"
    st.html(
        '<div style="border:1px solid rgba(128,128,128,.35);border-radius:8px;padding:8px 12px;margin:4px 0">'
        f'<div dir="{direction}" style="white-space:pre-wrap;font-size:1rem">{html.escape(p.text)}</div>'
        f'<div dir="ltr" style="opacity:.6;font-size:.8rem;margin-top:4px">{html.escape(meta)}</div></div>'
    )


def lens() -> CategoryLens | None:
    """The categories Browse, Eras and Insights show: the AI categories once posts are labeled, else the clusters."""
    a, view = session.analysis(), session.current_view()
    if a is None or view is None:
        return None
    r = session.review()
    if r.taxonomy is not None and r.labels:
        return BrowseService.ai_lens(a.archive.posts, r)
    names = {g: category_name(g, view) for g in [*view.group_ids, -1]}
    everyday = [g for g, t in view.topics.items() if resources.topics().topics[t].everyday]
    return BrowseService.cluster_lens(AnalysisService.primary_by_id(a, view), names, everyday)


def lens_colors(lens: CategoryLens) -> dict[int, str]:
    return category_colors(list(lens.names), lens.builtin)


def owner() -> Owner:
    arch = session.archive()
    if arch is None or arch.account is None:
        return Owner(username="")
    return Owner(username=arch.account.username, display_name=arch.account.display_name)


def tweet_cards(posts: Sequence[Post], lens: CategoryLens, show_category: bool = True) -> None:
    """Posts as cards that look like posts on X; each opens the post on X in a new tab."""
    if not posts:
        return
    colors = lens_colors(lens)
    labels = session.review().labels if lens.source == LensSource.AI else {}
    who = owner()
    cards = []
    for p in posts:
        cid = lens.primary.get(p.id)
        label = labels.get(p.id)
        info = CardInfo(
            category=lens.names.get(cid) if show_category and cid is not None else None,
            color=colors.get(cid) if cid is not None else None,
            relevance=label.relevance if label is not None else None,
        )
        cards.append(tweet_card(p, who, info))
    st.html(tweet_grid(cards))
