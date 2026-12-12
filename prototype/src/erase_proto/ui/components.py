"""Small pieces of UI shared by several screens."""

import html
import re

import streamlit as st

from erase_proto.enums.post import LangClass
from erase_proto.schemas.analysis import CategoryView
from erase_proto.schemas.archive import Post
from erase_proto.ui import session

# Every ASCII punctuation mark: CommonMark lets each be backslash-escaped, which leaves no link, image, HTML,
# emphasis, LaTeX ($) or Streamlit directive (:) to interpret.
_MARKDOWN_PUNCTUATION = re.compile(r"([!-/:-@\[-`{-~])")


def md(text: str) -> str:
    """Text from outside the code (model output, archive data, URLs, paths, typed input) for anything Streamlit renders
    as Markdown, labels included: one line, shown as written, never a link, image or format."""
    return _MARKDOWN_PUNCTUATION.sub(r"\\\1", " ".join(text.split()))


def category_name(cat: int, view: CategoryView | None) -> str:
    """The user's name for a category, or its id and top three terms."""
    if cat == -1:
        return "No text"
    r = session.review()
    # Unicode isolates (FSI ... PDI) keep Arabic names from reordering the text around them.
    if cat in r.renames:
        return f"⁨{r.renames[cat]}⁩"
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
