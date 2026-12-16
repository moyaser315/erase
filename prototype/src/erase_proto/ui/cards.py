"""HTML for post cards that look like posts on X, and for stat tiles.

Every value from the archive or the model is escaped here. The only link is https://x.com/<handle>/status/<id> with
both parts validated; it opens in a new tab so the app keeps its state. Colors only come from ui.theme.
"""

import html
import re
from collections.abc import Sequence
from typing import Annotated
from urllib.parse import urlsplit

from pydantic import BaseModel, Field

from erase_proto.enums.llm import Relevance
from erase_proto.enums.post import LangClass, PostKind
from erase_proto.schemas.archive import Post
from erase_proto.schemas.validation import is_x_handle
from erase_proto.services.browse_service import BrowseService
from erase_proto.services.text_service import TextService
from erase_proto.ui.theme import ACCENT, MUTED

_TCO = re.compile(r"https?://t\.co/\S+")
_RT_PREFIX = re.compile(r"^RT @\w{1,15}: ")
# On text escaped with quote=False, so no "&#..;" entity can contain the # or @ this matches.
_TAG = re.compile(r"(?<![\w&])([#@][\w؀-ۿ]+)")
_COLOR = re.compile(r"^#[0-9A-Fa-f]{6}$")
_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

CSS = """<style>
.ers-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:12px;margin:6px 0 12px}
.ers-card{display:block;text-decoration:none!important;color:inherit!important;border:1px solid rgba(128,128,128,.28);
 border-radius:16px;padding:12px 14px;background:rgba(128,128,128,.05);
 transition:transform .12s ease,border-color .12s ease,box-shadow .12s ease}
a.ers-card:hover{transform:translateY(-2px);border-color:rgba(29,155,240,.75);box-shadow:0 8px 22px rgba(0,0,0,.18)}
.ers-head{display:flex;align-items:center;gap:10px}
.ers-av{width:40px;height:40px;border-radius:50%;display:flex;align-items:center;justify-content:center;
 font-weight:700;color:#fff;flex:none;font-size:1.05rem}
.ers-who{min-width:0;line-height:1.25}
.ers-name{font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ers-handle{opacity:.6;font-size:.86rem}
.ers-x{margin-left:auto;opacity:.45;font-weight:800;font-size:1.1rem}
.ers-ctx{opacity:.6;font-size:.82rem;margin:6px 0 0}
.ers-text{white-space:pre-wrap;overflow-wrap:anywhere;font-size:1rem;line-height:1.5;margin:8px 0}
.ers-tag{color:#1D9BF0}
.ers-links{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px}
.ers-link{font-size:.76rem;opacity:.75;border:1px solid rgba(128,128,128,.35);border-radius:999px;padding:1px 8px}
.ers-foot{display:flex;flex-wrap:wrap;align-items:center;gap:12px;font-size:.84rem}
.ers-stat{opacity:.75}
.ers-chip{border-radius:999px;padding:2px 10px;font-size:.74rem;font-weight:600;color:#fff;max-width:100%;
 overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ers-rel{border-radius:999px;padding:1px 8px;font-size:.72rem;border:1px solid currentColor}
.ers-rel-keep{color:#00BA7C}.ers-rel-borderline{color:#F5A623}.ers-rel-off_topic{color:#8B98A5}
.ers-tiles{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:12px;margin:6px 0 16px}
.ers-tile{border-radius:16px;padding:14px 16px;background:rgba(128,128,128,.06);
 border:1px solid rgba(128,128,128,.22);border-top:4px solid var(--c)}
.ers-tile-title{font-size:.8rem;opacity:.7;text-transform:uppercase;letter-spacing:.04em}
.ers-tile-value{font-size:1.65rem;font-weight:800;line-height:1.2;margin:4px 0;overflow-wrap:anywhere}
.ers-tile-detail{font-size:.86rem;opacity:.75}
.ers-chapter{border-radius:16px;padding:12px 14px;border:1px solid rgba(128,128,128,.25);
 border-left:6px solid var(--c);background:rgba(128,128,128,.04)}
.ers-chapter-n{font-size:.75rem;opacity:.6;text-transform:uppercase;letter-spacing:.05em}
.ers-chapter-name{font-weight:800;font-size:1.05rem;margin:2px 0}
.ers-chapter-when{font-size:.85rem;opacity:.75;margin-bottom:8px}
</style>"""


class CardInfo(BaseModel):
    """What a card shows next to the post itself."""

    category: Annotated[str | None, Field(description="Category name for the chip")] = None
    color: Annotated[str | None, Field(description="Chip color from ui.theme")] = None
    relevance: Annotated[Relevance | None, Field(description="Fit with the focus")] = None


class Owner(BaseModel):
    """The archive owner, shown as the author of every card."""

    username: Annotated[str, Field(description="Handle without @; may be empty")]
    display_name: Annotated[str | None, Field(description="Display name")] = None


class StatTile(BaseModel):
    """One headline number."""

    title: Annotated[str, Field(description="Short caption")]
    value: Annotated[str, Field(description="The number or name")]
    detail: Annotated[str, Field(description="One line of context")] = ""
    color: Annotated[str, Field(description="Accent color from ui.theme")] = ACCENT


def display_text(p: Post) -> str:
    """The post's text as X shows it: entities decoded, t.co links and the RT prefix removed."""
    text = TextService.unescape_entities(p.text)
    if p.kind == PostKind.REPOST:
        text = _RT_PREFIX.sub("", text)
    return _TCO.sub("", text).strip()


def _color(c: str | None) -> str:
    return c if c is not None and _COLOR.match(c) else MUTED


def _date(iso: str) -> str:
    return f"{int(iso[8:10])} {_MONTHS[int(iso[5:7]) - 1]} {iso[:4]}"


def tweet_card(p: Post, owner: Owner, info: CardInfo | None = None) -> str:
    """One post as a card. A link to the post on X when the handle and id are valid, else a plain card."""
    info = info or CardInfo()
    name = owner.display_name or owner.username or "You"
    handle = f"@{owner.username}" if is_x_handle(owner.username) else ""
    avatar = ACCENT
    if p.kind == PostKind.REPOST and p.repost_of_handle and is_x_handle(p.repost_of_handle):
        # As on X: a repost shows the original author; the link still opens it through the user's own repost id.
        name, handle, avatar = p.repost_of_handle, f"@{p.repost_of_handle}", MUTED
    initial = html.escape(name.strip()[:1].upper() or "?")
    when = _date(p.created_at)
    ctx = ""
    if p.kind == PostKind.REPLY and p.reply_to_handle and is_x_handle(p.reply_to_handle):
        ctx = f'<div class="ers-ctx">Replying to <span class="ers-tag">@{p.reply_to_handle}</span></div>'
    elif p.kind == PostKind.REPOST:
        ctx = '<div class="ers-ctx">⟲ You reposted</div>'
    text = display_text(p)
    body = _TAG.sub(r'<span class="ers-tag">\1</span>', html.escape(text, quote=False))
    if not body:
        body = '<span style="opacity:.6">(media only)</span>' if p.has_media else ""
    direction = "rtl" if p.lang_class == LangClass.ARABIC else "auto"
    hosts = []
    for u in p.urls:
        host = (urlsplit(u).hostname or "").removeprefix("www.")
        if host and host not in hosts:
            hosts.append(host)
    links = "".join(f'<span class="ers-link">🔗 {html.escape(h)}</span>' for h in hosts[:3])
    if p.has_media:
        links += '<span class="ers-link">🖼 media</span>'
    chip = ""
    if info.category:
        chip = (
            f'<span class="ers-chip" style="background:{_color(info.color)}" dir="auto">'
            f"{html.escape(info.category)}</span>"
        )
    rel = ""
    if info.relevance is not None:
        rel = f'<span class="ers-rel ers-rel-{info.relevance.value}">{info.relevance.value.replace("_", " ")}</span>'
    inner = (
        f'<div class="ers-head"><div class="ers-av" style="background:{avatar}">{initial}</div>'
        f'<div class="ers-who"><div class="ers-name" dir="auto">{html.escape(name)}</div>'
        f'<div class="ers-handle">{html.escape(handle)}{" · " if handle else ""}{when}</div></div>'
        '<div class="ers-x">𝕏</div></div>'
        f"{ctx}"
        f'<div class="ers-text" dir="{direction}">{body}</div>'
        f'{f"<div class=ers-links>{links}</div>" if links else ""}'
        f'<div class="ers-foot"><span class="ers-stat">♡ {p.likes}</span>'
        f'<span class="ers-stat">⟲ {p.reposts}</span>{chip}{rel}</div>'
    )
    url = BrowseService.post_url(owner.username, p)
    if url is None:
        return f'<div class="ers-card">{inner}</div>'
    return f'<a class="ers-card" href="{url}" target="_blank" rel="noopener noreferrer">{inner}</a>'


def tweet_grid(cards: Sequence[str]) -> str:
    """Cards in a responsive grid, with the shared styles."""
    return CSS + '<div class="ers-grid">' + "".join(cards) + "</div>"


def stat_tiles(tiles: Sequence[StatTile]) -> str:
    """Headline numbers as tiles."""
    out = []
    for t in tiles:
        out.append(
            f'<div class="ers-tile" style="--c:{_color(t.color)}">'
            f'<div class="ers-tile-title">{html.escape(t.title)}</div>'
            f'<div class="ers-tile-value" dir="auto">{html.escape(t.value)}</div>'
            f'<div class="ers-tile-detail" dir="auto">{html.escape(t.detail)}</div></div>'
        )
    return CSS + '<div class="ers-tiles">' + "".join(out) + "</div>"


def chapter(n: int, name: str, when: str, detail: str, color: str, card: str) -> str:
    """One era as a chapter: number, category, dates and its best post."""
    return (
        f'<div class="ers-chapter" style="--c:{_color(color)}">'
        f'<div class="ers-chapter-n">Chapter {n}</div>'
        f'<div class="ers-chapter-name" dir="auto">{html.escape(name)}</div>'
        f'<div class="ers-chapter-when">{html.escape(when)} · {html.escape(detail)}</div>{card}</div>'
    )


def category_header(name: str, color: str, size: str = "1.05rem") -> str:
    """A category's colored dot and name."""
    return (
        '<div style="display:flex;gap:8px;align-items:center">'
        f'<span style="width:12px;height:12px;border-radius:50%;flex:none;background:{_color(color)}"></span>'
        f'<span dir="auto" style="font-weight:800;font-size:{html.escape(size)}">{html.escape(name)}</span></div>'
    )


def sparkline(per_year: dict[int, int], years: Sequence[int], color: str) -> str:
    """Posts per year as small bars over the archive's years, with the first and last year below."""
    if not years:
        return ""
    top = max(per_year.values(), default=0) or 1
    bars = "".join(
        f'<div title="{y}: {per_year.get(y, 0)}" style="flex:1;background:{_color(color)};border-radius:2px 2px 0 0;'
        f'height:{max(4, round(per_year.get(y, 0) / top * 100)) if per_year.get(y, 0) else 0}%;opacity:.85"></div>'
        for y in years
    )
    return (
        '<div style="display:flex;align-items:flex-end;gap:2px;height:38px;margin:6px 0 2px;'
        f'border-bottom:1px solid rgba(128,128,128,.3)">{bars}</div>'
        '<div style="display:flex;justify-content:space-between;font-size:.7rem;opacity:.6">'
        f"<span>{years[0]}</span><span>{years[-1]}</span></div>"
    )
