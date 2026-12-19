"""Colors shared by the charts and cards, so a category has the same color on every screen."""

from collections.abc import Iterable

from erase_proto.enums.llm import Relevance
from erase_proto.enums.post import LangClass

# Distinct hues that read on both the light and dark Streamlit themes.
PALETTE = [
    "#1D9BF0",
    "#F91880",
    "#00BA7C",
    "#FFB020",
    "#7856FF",
    "#FF7A00",
    "#00B5C8",
    "#E0245E",
    "#8BC34A",
    "#A970FF",
    "#FF5C5C",
    "#2EC4B6",
    "#C49A6C",
    "#5C7CFA",
    "#F06595",
    "#94D82D",
]
MUTED = "#8B98A5"
ACCENT = "#1D9BF0"
LANG_COLORS = {
    LangClass.ARABIC: "#00BA7C",
    LangClass.ARABIZI: "#FFB020",
    LangClass.LATIN: ACCENT,
    LangClass.NONE: MUTED,
}
REL_COLORS = {Relevance.KEEP: "#00BA7C", Relevance.BORDERLINE: "#F5A623", Relevance.OFF_TOPIC: MUTED}


def category_colors(ids: Iterable[int], builtin: Iterable[int]) -> dict[int, str]:
    """A color per category id in display order; built-in categories are muted."""
    skip = set(builtin)
    out: dict[int, str] = {}
    i = 0
    for cid in ids:
        if cid in skip:
            out[cid] = MUTED
        else:
            out[cid] = PALETTE[i % len(PALETTE)]
            i += 1
    return out
