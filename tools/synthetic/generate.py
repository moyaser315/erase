#!/usr/bin/env python3
"""Generate deterministic synthetic X (Twitter) archives.

Writes fixtures/synthetic/small (200 posts) and fixtures/synthetic/full (2,000 posts),
each with data/tweets.js, data/like.js, data/account.js and data/deleted-tweets.js in
the same layout and field shapes as a real archive. Everything is invented.

Standard library only. The same seed gives the same bytes on every run.

    python3 tools/synthetic/generate.py [--out DIR] [--sizes small full]
"""

from __future__ import annotations

import argparse
import json
import random
import re
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import templates as T  # noqa: E402

UTC = timezone.utc
SEED = 20261211
SIZES = {"small": 200, "full": 2000, "large": 60000}
# `large` is for performance benchmarks only; it is written only when asked for (--sizes large).
DEFAULT_SIZES = ["small", "full"]
REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_OUT = REPO_ROOT / "fixtures" / "synthetic"

TWITTER_EPOCH_MS = 1288834974657
START = datetime(2018, 1, 1, tzinfo=UTC)
END = datetime(2026, 12, 10, 23, 0, tzinfo=UTC)
ARCHIVE_TIME = datetime(2026, 12, 11, 9, 15, 2, tzinfo=UTC)

USERNAME = "synthetic_user"
DISPLAY_NAME = "Synthetic User"
ACCOUNT_CREATED = datetime(2017, 3, 14, 18, 22, 41, tzinfo=UTC)
# Snowflake for ACCOUNT_CREATED with fixed worker/sequence bits.
ACCOUNT_ID = str(((int(ACCOUNT_CREATED.timestamp() * 1000) + 317 - TWITTER_EPOCH_MS) << 22) | (5 << 12) | 77)

DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

# ---------------------------------------------------------------------------
# Proportions
# ---------------------------------------------------------------------------
YEAR_WEIGHTS = {2018: 8, 2019: 12, 2020: 14, 2021: 11, 2022: 11, 2023: 10, 2024: 12, 2025: 12, 2026: 10}
HOUR_WEIGHTS = [4, 3, 2, 1, 1, 1, 2, 3, 4, 4, 4, 4, 5, 5, 5, 6, 6, 7, 8, 9, 10, 10, 9, 6]  # UTC
KIND_WEIGHTS = {"repost": 0.225, "reply": 0.205, "post": 0.57}  # threads add self-replies on top

POST_LANG_WEIGHTS = {
    "uni": {"ar_eg": 0.60, "ar_msa": 0.05, "en": 0.14, "arabizi": 0.11, "mixed": 0.10},
    "tech": {"ar_eg": 0.39, "ar_msa": 0.09, "en": 0.31, "arabizi": 0.07, "mixed": 0.14},
    "religion": {"ar_eg": 0.32, "ar_msa": 0.55, "en": 0.08, "arabizi": 0.03, "mixed": 0.02},
    "sports": {"ar_eg": 0.66, "ar_msa": 0.08, "en": 0.14, "arabizi": 0.08, "mixed": 0.04},
    "memes": {"ar_eg": 0.64, "ar_msa": 0.06, "en": 0.15, "arabizi": 0.09, "mixed": 0.06},
}
# Likes lean more English and more tech than the posts.
LIKE_LANG_WEIGHTS = {
    "tech": {"ar_eg": 0.15, "ar_msa": 0.07, "en": 0.65, "arabizi": 0.03, "mixed": 0.10},
    "other": {"ar_eg": 0.45, "ar_msa": 0.12, "en": 0.33, "arabizi": 0.05, "mixed": 0.05},
}
# X's language guesses for Arabizi text.
ARABIZI_X_LANG = {"und": 0.68, "en": 0.12, "in": 0.07, "tl": 0.06, "et": 0.04, "ht": 0.03}

HASHTAG_P = {"uni": 0.10, "tech": 0.20, "religion": 0.15, "sports": 0.22, "memes": 0.07}
URL_P = {"uni": 0.05, "tech": 0.16, "religion": 0.05, "sports": 0.06, "memes": 0.04}
MEDIA_P = {"uni": 0.06, "tech": 0.07, "religion": 0.05, "sports": 0.13, "memes": 0.14}

SOURCES = {
    "android": '<a href="http://twitter.com/download/android" rel="nofollow">Twitter for Android</a>',
    "iphone": '<a href="http://twitter.com/download/iphone" rel="nofollow">Twitter for iPhone</a>',
    "web": '<a href="https://mobile.twitter.com" rel="nofollow">Twitter Web App</a>',
}

ALNUM = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"
FLAG_RE = re.compile(r"^([ELRFG]+)\|")
SLOT_RE = re.compile(r"\{([^{}]+)\}")
HASHTAG_RE = re.compile(r"(?<![\w&])#(\w*[^\W\d_]\w*)")
MENTION_RE = re.compile(r"(?<![\w@])@([A-Za-z0-9_]{1,15})")
TCO_RE = re.compile(r"https://t\.co/[A-Za-z0-9]{10}")
ARABIC_RE = re.compile(r"[؀-ۿݐ-ݿࢠ-ࣿﭐ-﷿ﹰ-﻿]")
LATIN_RE = re.compile(r"[A-Za-z]")


# ---------------------------------------------------------------------------
# Small helpers
# ---------------------------------------------------------------------------
def d(s: str) -> datetime:
    return datetime.strptime(s, "%Y-%m-%d").replace(tzinfo=UTC)


BURSTS = [(d(a), d(b) + timedelta(days=1), car, cen, tags) for a, b, car, cen, tags in T.SPORT_BURSTS]
RAMADANS = [(d(s), d(s) + timedelta(days=33)) for s in T.RAMADAN_STARTS]
GRAD_WINDOW = (d("2021-09-01"), d("2022-09-30"))


def fmt_created(dt: datetime) -> str:
    return f"{DAYS[dt.weekday()]} {MONTHS[dt.month - 1]} {dt.day:02d} {dt:%H:%M:%S} +0000 {dt.year}"


def fmt_iso(dt: datetime) -> str:
    return dt.strftime("%Y-%m-%dT%H:%M:%S.000Z")


def x_escape(text: str) -> str:
    return text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def weighted(rng: random.Random, weights: dict):
    keys = list(weights)
    return rng.choices(keys, weights=[weights[k] for k in keys], k=1)[0]


def burst_at(dt: datetime):
    for start, end, comp_ar, comp_en, tags in BURSTS:
        if start <= dt < end:
            return comp_ar, comp_en, tags
    return None


def in_ramadan(dt: datetime) -> bool:
    return any(start <= dt < end for start, end in RAMADANS)


def lang_family(style: str) -> str:
    return "ar" if style in ("ar_eg", "ar_msa") else "en"


# ---------------------------------------------------------------------------
# The generator
# ---------------------------------------------------------------------------
class Generator:
    def __init__(self, seed: int):
        self.rng = random.Random(seed)
        self.used_ids: set[int] = set()
        self.used_tco: set[str] = set()
        self.users = self._make_users()
        self.user_by_handle = {u["screen_name"]: u for u in self.users}
        self.users_by_theme = {th: [u for u in self.users if u["theme"] == th] for th in T.THEMES}

    # -- ids -----------------------------------------------------------------
    def snowflake(self, dt: datetime) -> str:
        """Snowflake-style id: milliseconds since the Twitter epoch, worker and sequence bits."""
        while True:
            ms = int(dt.timestamp() * 1000) + self.rng.randrange(1000) - TWITTER_EPOCH_MS
            value = (ms << 22) | (self.rng.randrange(1024) << 12) | self.rng.randrange(4096)
            if value not in self.used_ids:
                self.used_ids.add(value)
                return str(value)

    def tco(self) -> str:
        while True:
            code = "".join(self.rng.choice(ALNUM) for _ in range(10))
            if code not in self.used_tco:
                self.used_tco.add(code)
                return "https://t.co/" + code

    # -- fake accounts -------------------------------------------------------
    def _make_users(self) -> list[dict]:
        rng = self.rng
        users, seen = [], set()
        for theme in T.THEMES:
            count = 0
            while count < 26:
                first = rng.choice(T.HANDLE_FIRST)
                handle = first + rng.choice(T.HANDLE_TOPIC[theme])
                if rng.random() < 0.7:
                    handle += str(rng.randrange(10, 1000))
                handle = handle[:15]
                if handle in seen:
                    continue
                seen.add(handle)
                style = rng.random()
                if style < 0.4:
                    name = T.DISPLAY_AR[first]
                elif style < 0.8:
                    name = first.capitalize()
                else:
                    name = f"{first.capitalize()} | {T.DISPLAY_AR[first]}"
                if rng.random() < 0.2:
                    name += " " + rng.choice(T.EMOJI[theme])
                if rng.random() < 0.3:
                    uid = str(rng.randrange(100_000_000, 4_000_000_000))  # pre-snowflake account
                else:
                    joined = datetime(rng.randrange(2014, 2022), rng.randrange(1, 13), rng.randrange(1, 29), tzinfo=UTC)
                    uid = self.snowflake(joined)
                users.append({"screen_name": handle, "name": name, "id_str": uid, "theme": theme})
                count += 1
        return users

    def pick_user(self, theme: str, exclude: tuple = ()) -> dict:
        pool = self.users_by_theme[theme] if self.rng.random() < 0.8 else self.users
        while True:
            u = self.rng.choice(pool)
            if u["screen_name"] not in exclude:
                return u

    # -- time ----------------------------------------------------------------
    def sample_time(self) -> datetime:
        rng = self.rng
        r = rng.random()
        if r < 0.05:  # extra posting during tournaments
            start, end, *_ = rng.choice(BURSTS)
            day = start + timedelta(days=rng.randrange((end - start).days))
        elif r < 0.08:  # and during Ramadan
            start, end = rng.choice(RAMADANS)
            day = start + timedelta(days=rng.randrange((end - start).days))
        else:
            year = weighted(rng, YEAR_WEIGHTS)
            first = datetime(year, 1, 1, tzinfo=UTC)
            last = min(datetime(year + 1, 1, 1, tzinfo=UTC), END)
            day = first + timedelta(days=rng.randrange((last - first).days))
        hour = rng.choices(range(24), weights=HOUR_WEIGHTS, k=1)[0]
        dt = day.replace(hour=hour, minute=rng.randrange(60), second=rng.randrange(60))
        return min(max(dt, START), END)

    # -- topics --------------------------------------------------------------
    @staticmethod
    def post_theme_weights(dt: datetime) -> dict:
        y = dt.year + (0.5 if dt.month > 6 else 0.0)
        if y < 2022:
            uni = 0.38
        elif y < 2022.5:
            uni = 0.32
        elif y < 2023:
            uni = 0.08
        elif y < 2024:
            uni = 0.05
        else:
            uni = 0.02
        if y < 2022:
            tech = {2018: 0.04, 2019: 0.05, 2020: 0.07, 2021: 0.08}.get(dt.year, 0.04)
        elif y < 2024:
            tech = {2022.0: 0.10, 2022.5: 0.25, 2023.0: 0.36, 2023.5: 0.40}[y]
        else:
            tech = min(0.55, 0.45 + (y - 2024) * 0.04)
        memes = 0.28 if y < 2023 else 0.22
        w = {"uni": uni, "tech": tech, "religion": 0.13, "sports": 0.10, "memes": memes}
        if in_ramadan(dt):
            w["religion"] *= 3.0
        if dt.weekday() == 4:
            w["religion"] *= 1.5
        if burst_at(dt):
            w["sports"] *= 10.0
        return w

    @staticmethod
    def like_theme_weights(dt: datetime) -> dict:
        if dt.year < 2023:
            return {"uni": 0.14, "tech": 0.30, "religion": 0.10, "sports": 0.16, "memes": 0.30}
        return {"uni": 0.04, "tech": 0.46, "religion": 0.12, "sports": 0.13, "memes": 0.25}

    # -- text ----------------------------------------------------------------
    def eligible(self, items: list[str], dt: datetime) -> list[tuple[str, str]]:
        out = []
        for raw in items:
            m = FLAG_RE.match(raw)
            flags, text = (m.group(1), raw[m.end():]) if m else ("", raw)
            ok = True
            if "E" in flags and dt.year >= 2023:
                ok = False
            if "L" in flags and dt.year < 2023:
                ok = False
            if "R" in flags and not in_ramadan(dt):
                ok = False
            if "F" in flags and dt.weekday() != 4:
                ok = False
            if "G" in flags and not (GRAD_WINDOW[0] <= dt < GRAD_WINDOW[1]):
                ok = False
            if ok:
                out.append((flags, text))
        return out

    def choose_template(self, items: list[str], dt: datetime, exclude: set) -> str | None:
        pool = [p for p in self.eligible(items, dt) if p[1] not in exclude]
        if not pool:
            return None
        special = [p for p in pool if "R" in p[0] or "F" in p[0]]
        if special and self.rng.random() < 0.6:
            pool = special
        return self.rng.choice(pool)[1]

    def fill(self, template: str, dt: datetime, theme: str, ctx: dict, mentions: list) -> str:
        era = "early" if dt.year < 2023 else "late"

        def repl(m: re.Match) -> str:
            key = m.group(1)
            if key == "num":
                return str(self.rng.randrange(2, 10))
            if key == "@":
                user = self.pick_user(theme, exclude=tuple(u["screen_name"] for u in mentions))
                mentions.append(user)
                return "@" + user["screen_name"]
            if key in ctx and self.rng.random() < 0.8:
                return ctx[key]
            values = T.SLOTS[key]
            if isinstance(values, dict):
                values = values[era] if self.rng.random() < 0.85 else values["early" if era == "late" else "late"]
            return self.rng.choice(values)

        return SLOT_RE.sub(repl, template)

    def compose(self, theme: str, style: str, dt: datetime, *, pool: list[str] | None = None,
                allow_multi: bool = True, long: bool = False) -> str:
        """One to three template sentences of one theme and language."""
        rng = self.rng
        ctx = {}
        burst = burst_at(dt)
        if burst and theme == "sports":
            ctx = {"comp_ar": burst[0], "comp_en": burst[1]}
        items = pool if pool is not None else T.TEMPLATES[theme][style]
        r = rng.random()
        if long:
            n = 2 if r < 0.7 else 3
        else:
            n = 1 if (not allow_multi or r < 0.78) else (2 if r < 0.97 else 3)
        parts, used, mentions = [], set(), []
        for _ in range(n):
            tpl = self.choose_template(items, dt, used)
            if tpl is None:
                break
            used.add(tpl)
            parts.append(self.fill(tpl, dt, theme, ctx, mentions))
        text = parts[0]
        for part in parts[1:]:
            if rng.random() < 0.35:
                text += "\n" + part
            elif text[-1] in ".!?؟…" or text[-1] > " ":
                text += " " + part
            elif lang_family(style) == "ar" or style == "mixed":
                text += "، " + part
            else:
                text += ". " + part
        if rng.random() < 0.15:
            text += " " + rng.choice(T.EMOJI[theme])
        return text

    def hashtags_for(self, theme: str, style: str, dt: datetime) -> list[str]:
        rng = self.rng
        p = HASHTAG_P[theme]
        burst = burst_at(dt)
        if theme == "sports" and burst:
            p = 0.45
        if theme == "religion" and in_ramadan(dt):
            p = 0.35
        if rng.random() >= p:
            return []
        fam = lang_family(style) if style != "mixed" else rng.choice(["ar", "en"])
        pool = self.tag_pool(theme, fam, dt)
        k = 1 if rng.random() < 0.8 or len(pool) < 2 else 2
        return rng.sample(pool, k)

    @staticmethod
    def tag_pool(theme: str, fam: str, dt: datetime) -> list[str]:
        burst = burst_at(dt)
        if theme == "sports" and burst:
            return burst[2]
        if theme == "religion" and in_ramadan(dt):
            return T.RAMADAN_TAGS[fam]
        if theme == "religion" and dt.weekday() == 4:
            return T.FRIDAY_TAGS[fam]
        pool = T.HASHTAGS[theme][fam]
        if isinstance(pool, dict):
            pool = pool["early" if dt.year < 2023 else "late"]
        return pool

    def expanded_url(self, theme: str) -> str:
        rng = self.rng
        tpl = rng.choice(T.URLS[theme])
        slug = "-".join(rng.sample(T.SLUG_WORDS, 2)) + "-" + str(rng.randrange(10, 1000))
        vid = "".join(rng.choice(ALNUM + "-_") for _ in range(11))
        return tpl.format(slug=slug, vid=vid)

    @staticmethod
    def display_url(expanded: str) -> str:
        shown = expanded.split("://", 1)[1]
        return shown if len(shown) <= 25 else shown[:24] + "…"

    def x_lang(self, style: str, text: str) -> str:
        if style in ("ar_eg", "ar_msa"):
            return "ar"
        if style == "en":
            return "en"
        if style == "arabizi":
            return weighted(self.rng, ARABIZI_X_LANG)
        arabic = len(ARABIC_RE.findall(text))
        latin = len(LATIN_RE.findall(text))
        return "ar" if arabic >= latin else "en"

    # -- entities ------------------------------------------------------------
    def entities(self, text: str, urls: dict, limit: int | None = None) -> dict:
        """Entities found in the text as stored (HTML-escaped, like X's full_text).

        Indices are code point offsets into that escaped text, as strings, which is what real
        archives do: display_text_range and indices count `&amp;` as five characters.
        """
        # A truncated repost keeps only entities that end before the cut.
        end_ok = (lambda e: e < limit) if limit is not None else (lambda e: True)
        hashtags = [{"text": m.group(1), "indices": [str(m.start()), str(m.end())]}
                    for m in HASHTAG_RE.finditer(text) if end_ok(m.end())]
        mentions = []
        for m in MENTION_RE.finditer(text):
            user = self.user_by_handle.get(m.group(1))
            if user and end_ok(m.end()):
                mentions.append({"name": user["name"], "screen_name": user["screen_name"],
                                 "indices": [str(m.start()), str(m.end())],
                                 "id_str": user["id_str"], "id": user["id_str"]})
        url_entities = []
        for m in TCO_RE.finditer(text):
            if m.group(0) in urls and end_ok(m.end()):
                expanded = urls[m.group(0)]
                url_entities.append({"url": m.group(0), "expanded_url": expanded,
                                     "display_url": self.display_url(expanded),
                                     "indices": [str(m.start()), str(m.end())]})
        return {"hashtags": hashtags, "symbols": [], "user_mentions": mentions, "urls": url_entities}

    def media(self, tweet_id: str, dt: datetime, tco: str, start: int) -> list[dict]:
        rng = self.rng
        r = rng.random()
        kind, count = ("animated_gif", 1) if r < 0.07 else ("photo", 2 if r < 0.17 else 1)
        w, h = rng.choice([(1080, 1350), (1200, 675), (1080, 1080), (750, 1334), (1600, 900)])
        out = []
        for i in range(count):
            mid = self.snowflake(dt - timedelta(seconds=rng.randrange(5, 120)))
            key = "".join(rng.choice(ALNUM + "_-") for _ in range(15))
            if kind == "photo":
                media_url = f"http://pbs.twimg.com/media/{key}.jpg"
            else:
                media_url = f"http://pbs.twimg.com/tweet_video_thumb/{key}.jpg"
            sizes = {}
            for name, cap in (("thumb", 150), ("small", 680), ("medium", 1200), ("large", 2048)):
                if name == "thumb":
                    sizes[name] = {"w": "150", "h": "150", "resize": "crop"}
                else:
                    scale = min(1.0, cap / max(w, h))
                    sizes[name] = {"w": str(round(w * scale)), "h": str(round(h * scale)), "resize": "fit"}
            item = {
                "expanded_url": f"https://twitter.com/{USERNAME}/status/{tweet_id}/photo/{i + 1}",
                "indices": [str(start), str(start + len(tco))],
                "url": tco,
                "media_url": media_url,
                "id_str": mid,
                "id": mid,
                "media_url_https": media_url.replace("http://", "https://"),
                "sizes": sizes,
                "type": kind,
                "display_url": "pic.twitter.com/" + tco.rsplit("/", 1)[1],
            }
            if kind == "animated_gif":
                item["video_info"] = {
                    "aspect_ratio": [str(w // 120), str(h // 120)],
                    "variants": [{"bitrate": "0", "content_type": "video/mp4",
                                  "url": f"https://video.twimg.com/tweet_video/{key}.mp4"}],
                }
            out.append(item)
        return out

    def source(self, dt: datetime, theme: str) -> str:
        r = self.rng.random()
        if theme == "tech" and r < 0.45:
            return SOURCES["web"]
        if dt.year < 2021:
            return SOURCES["android"] if r < 0.75 else SOURCES["web"]
        return SOURCES["iphone"] if r < 0.75 else (SOURCES["web"] if r < 0.92 else SOURCES["android"])

    def engagement(self, kind: str, theme: str, dt: datetime) -> tuple[int, int]:
        rng = self.rng
        if kind == "repost":
            return 0, 0
        late_tech = theme == "tech" and dt.year >= 2023
        mult = (3.0 + (dt.year - 2023) * 1.5) if late_tech else 1.0
        if kind == "reply":
            mult *= 0.3
        viral_p = 0.04 if late_tech else 0.006
        if kind != "reply" and rng.random() < viral_p:
            fav = rng.randrange(400, 6000)
        else:
            fav = int((rng.paretovariate(1.4) - 1) * 2.2 * mult)
        rts = int(fav * rng.uniform(0.0, 0.3))
        return fav, rts

    # -- tweets --------------------------------------------------------------
    def make_tweet(self, dt: datetime, kind: str, theme: str, style: str, *, form: str = "text",
                   reply_to: dict | None = None, thread_parent: str | None = None,
                   thread_pos: int = 0, thread_head: bool = False) -> tuple[dict, dict]:
        """Build one tweet object. form: text | media_only | link_only | tags_only | mentions_only."""
        rng = self.rng
        tweet_id = self.snowflake(dt)
        urls: dict[str, str] = {}
        prefix = ""
        reply_users: list[dict] = []

        if kind == "reply" and thread_parent is None:
            target = reply_to or self.pick_user(theme)
            reply_users.append(target)
            if rng.random() < 0.15 or form == "mentions_only":
                reply_users.append(self.pick_user(theme, exclude=(target["screen_name"],)))
            prefix = "".join("@" + u["screen_name"] + " " for u in reply_users)

        body = ""
        lang = None
        if form == "media_only":
            lang = "zxx"
        elif form == "link_only":
            link = self.tco()
            urls[link] = self.expanded_url(theme)
            body = link
            lang = "qme"
        elif form == "tags_only":
            pool = self.tag_pool(theme, lang_family(style), dt)
            body = " ".join(rng.sample(pool, min(len(pool), rng.choice([1, 1, 2]))))
            lang = "qht"
        elif form == "mentions_only":
            prefix = prefix.rstrip()
            lang = "qam"
        else:
            if thread_head:
                body = self.compose(theme, style, dt, pool=T.THREAD_HEADS[theme][style], allow_multi=False)
            elif kind == "reply" and thread_parent is None and rng.random() < 0.55:
                body = self.compose(theme, style, dt, pool=T.REPLIES[style], allow_multi=False)
            else:
                body = self.compose(theme, style, dt)
            if thread_pos and rng.random() < 0.6:
                body = f"{thread_pos}/ " + body
            tags = self.hashtags_for(theme, style, dt) if kind != "reply" or rng.random() < 0.3 else []
            if tags:
                body += (" " if rng.random() < 0.7 else "\n") + " ".join(tags)
            if rng.random() < URL_P[theme] * (1.3 if dt.year >= 2023 else 1.0):
                link = self.tco()
                urls[link] = self.expanded_url(theme)
                body += " " + link
            lang = self.x_lang(style, body)

        # Escape first: full_text is stored escaped and every index counts the escaped text.
        body = x_escape(body)
        text = prefix + body
        visible_end = len(text) if body else len(prefix)
        media_items: list[dict] = []
        if form == "media_only" or (form == "text" and rng.random() < MEDIA_P[theme]):
            link = self.tco()
            sep = "" if (not text or text.endswith(" ")) else " "
            media_items = self.media(tweet_id, dt, link, len(text) + len(sep))
            text = text + sep + link

        ents = self.entities(text, urls)
        if media_items:
            ents["media"] = [media_items[0]]
        fav, rts = self.engagement(kind, theme, dt)
        full_text = text

        tweet: dict = {
            "edit_info": {"initial": {
                "editTweetIds": [tweet_id],
                "editableUntil": fmt_iso(dt + timedelta(hours=1)),
                "editsRemaining": "5",
                "isEditEligible": dt >= datetime(2022, 10, 1, tzinfo=UTC),
            }},
            "retweeted": False,
            "source": self.source(dt, theme),
            "entities": ents,
            "display_text_range": [str(len(prefix) if form != "mentions_only" else len(text)),
                                   str(visible_end)],
            "favorite_count": str(fav),
        }
        if kind == "reply":
            if thread_parent:
                parent_id, parent_user_id, parent_handle = thread_parent, ACCOUNT_ID, USERNAME
            else:
                parent_id = self.snowflake(dt - timedelta(seconds=30 + int(rng.expovariate(1 / 10800))))
                parent_user_id, parent_handle = reply_users[0]["id_str"], reply_users[0]["screen_name"]
            tweet["in_reply_to_status_id_str"] = parent_id
        tweet["id_str"] = tweet_id
        if kind == "reply":
            tweet["in_reply_to_user_id"] = parent_user_id
        tweet["truncated"] = False
        tweet["retweet_count"] = str(rts)
        tweet["id"] = tweet_id
        if kind == "reply":
            tweet["in_reply_to_status_id"] = parent_id
        if urls or media_items:
            tweet["possibly_sensitive"] = False
        tweet["created_at"] = fmt_created(dt)
        tweet["favorited"] = False
        tweet["full_text"] = full_text
        tweet["lang"] = lang
        if kind == "reply":
            tweet["in_reply_to_screen_name"] = parent_handle
            tweet["in_reply_to_user_id_str"] = parent_user_id
        if media_items:
            tweet["extended_entities"] = {"media": media_items}
        meta = {"kind": kind, "theme": theme, "style": style if form == "text" else form,
                "created": dt, "thread": thread_parent is not None or thread_head}
        return tweet, meta

    def make_repost(self, dt: datetime, theme: str, style: str) -> tuple[dict, dict]:
        rng = self.rng
        tweet_id = self.snowflake(dt)
        author = self.pick_user(theme)
        urls: dict[str, str] = {}
        content = self.compose(theme, style, dt, long=rng.random() < 0.35)
        tags = self.hashtags_for(theme, style, dt)
        if tags:
            content += " " + " ".join(tags)
        if rng.random() < URL_P[theme] * 1.5:
            link = self.tco()
            urls[link] = self.expanded_url(theme)
            content += " " + link
        text = f"RT @{author['screen_name']}: {content}"
        limit = None
        cut = len(text) > 140  # the 140-character cut counts visible (unescaped) characters
        if cut:
            text = text[:139].rstrip() + "…"
        text = x_escape(text)
        if cut:
            limit = len(text) - 1
        # The original author is always the first mention, even if not in the pool lookup.
        ents = self.entities(text, urls, limit)
        first = {"name": author["name"], "screen_name": author["screen_name"],
                 "indices": ["3", str(4 + len(author["screen_name"]))],
                 "id_str": author["id_str"], "id": author["id_str"]}
        ents["user_mentions"] = [first] + [m for m in ents["user_mentions"] if m["indices"][0] != "3"]
        tweet = {
            "edit_info": {"initial": {
                "editTweetIds": [tweet_id],
                "editableUntil": fmt_iso(dt + timedelta(hours=1)),
                "editsRemaining": "5",
                "isEditEligible": False,
            }},
            "retweeted": False,
            "source": self.source(dt, theme),
            "entities": ents,
            "display_text_range": ["0", str(len(text))],
            "favorite_count": "0",
            "id_str": tweet_id,
            "truncated": False,
            "retweet_count": "0",
            "id": tweet_id,
        }
        if ents["urls"]:
            tweet["possibly_sensitive"] = False
        tweet["created_at"] = fmt_created(dt)
        tweet["favorited"] = False
        tweet["full_text"] = text
        tweet["lang"] = self.x_lang(style, content)
        meta = {"kind": "repost", "theme": theme, "style": style, "created": dt, "thread": False,
                "truncated_text": limit is not None}
        return tweet, meta

    def random_tweet(self, dt: datetime, kind: str | None = None) -> tuple[dict, dict]:
        """One tweet at time dt with a theme, language and kind drawn from the proportions."""
        rng = self.rng
        theme = weighted(rng, self.post_theme_weights(dt))
        style = weighted(rng, POST_LANG_WEIGHTS[theme])
        kind = kind or weighted(rng, KIND_WEIGHTS)
        if kind == "repost":
            return self.make_repost(dt, theme, style)
        form = "text"
        r = rng.random()
        if kind == "post":
            if r < 0.12:
                form = "media_only"
            elif r < 0.135:
                form = "link_only"
            elif r < 0.15:
                form = "tags_only"
        else:
            if r < 0.06:
                form = "media_only"
            elif r < 0.085:
                form = "mentions_only"
        return self.make_tweet(dt, kind, theme, style, form=form)

    # -- archive parts -------------------------------------------------------
    def tweets(self, n: int) -> tuple[list[dict], dict]:
        rng = self.rng
        times = sorted(self.sample_time() for _ in range(n))
        out, meta = [], {}
        i = 0
        while i < n:
            dt = times[i]
            theme = weighted(rng, self.post_theme_weights(dt))
            style = weighted(rng, POST_LANG_WEIGHTS[theme])
            heads = T.THREAD_HEADS.get(theme, {})
            thread_p = 0.16 if theme == "tech" and dt.year >= 2023 else 0.07
            if style in heads and rng.random() < thread_p and i + 1 < n:
                length = min(rng.choice([2, 3, 3, 4]), n - i)
                tweet, m = self.make_tweet(dt, "post", theme, style, thread_head=True)
                out.append(tweet)
                meta[tweet["id_str"]] = m
                parent = tweet["id_str"]
                t = dt
                for pos in range(2, length + 1):
                    t = t + timedelta(seconds=rng.randrange(40, 600))
                    tweet, m = self.make_tweet(t, "reply", theme, style, thread_parent=parent, thread_pos=pos)
                    out.append(tweet)
                    meta[tweet["id_str"]] = m
                    parent = tweet["id_str"]
                i += length
                continue
            tweet, m = self.random_tweet(dt)
            out.append(tweet)
            meta[tweet["id_str"]] = m
            i += 1
        # Newest first, with some local disorder like real archives (consumers must sort).
        out.sort(key=lambda t: int(t["id_str"]), reverse=True)
        for j in range(len(out)):
            if rng.random() < 0.06:
                k = min(len(out) - 1, j + rng.randrange(1, 12))
                out[j], out[k] = out[k], out[j]
        return out, meta

    def deleted(self, n: int) -> list[dict]:
        rng = self.rng
        out = []
        reposts = round(n * 0.75)
        kinds = ["repost"] * reposts + ["post", "reply"] * ((n - reposts) // 2) + ["post"] * ((n - reposts) % 2)
        rng.shuffle(kinds)
        for kind in kinds:
            dt = self.sample_time()
            tweet, _ = self.random_tweet(dt, kind=kind)
            lo = max(dt + timedelta(minutes=10), ARCHIVE_TIME - timedelta(days=30))
            hi = ARCHIVE_TIME - timedelta(hours=1)
            gone = lo + timedelta(seconds=rng.randrange(max(1, int((hi - lo).total_seconds()))))
            tweet["deleted_at"] = fmt_created(gone)
            out.append({"tweet": tweet})
        out.sort(key=lambda w: int(w["tweet"]["id_str"]), reverse=True)
        return out

    def likes(self, n: int) -> tuple[list[dict], dict]:
        rng = self.rng
        like_times = sorted((self.sample_time() for _ in range(n)), reverse=True)
        out, meta = [], {}
        for lt in like_times:
            if rng.random() < 0.9:
                tt = lt - timedelta(seconds=30 + int(rng.expovariate(1 / 21600)))
            else:
                tt = lt - timedelta(days=rng.randrange(1, 1100))
            tt = max(tt, datetime(2011, 1, 1, tzinfo=UTC))
            tweet_id = self.snowflake(tt)
            theme = weighted(rng, self.like_theme_weights(lt))
            style = weighted(rng, LIKE_LANG_WEIGHTS["tech" if theme == "tech" else "other"])
            r = rng.random()
            if r < 0.06:
                text = self.tco()  # media only
            else:
                if r < 0.25:
                    text = self.compose(theme, style, tt, pool=T.REPLIES[style], allow_multi=False)
                    text = "@" + self.pick_user(theme)["screen_name"] + " " + text
                else:
                    text = self.compose(theme, style, tt)
                tags = self.hashtags_for(theme, style, tt)
                if tags:
                    text += " " + " ".join(tags)
                if rng.random() < 0.12:
                    text += " " + self.tco()
                if rng.random() < 0.12:
                    text += " " + self.tco()
            like = {"tweetId": tweet_id}
            if rng.random() >= 0.02:
                like["fullText"] = x_escape(text)
            like["expandedUrl"] = f"https://twitter.com/i/web/status/{tweet_id}"
            out.append({"like": like})
            meta[tweet_id] = {"theme": theme, "style": style, "liked": lt}
        return out, meta


# ---------------------------------------------------------------------------
# Output
# ---------------------------------------------------------------------------
def dump(value, level: int = 0) -> str:
    """JSON in the archive's own style: 2-space indent, ' : ' separators, '[ ]' for empty."""
    pad = "  " * level
    if isinstance(value, dict):
        if not value:
            return "{ }"
        items = [f'{pad}  {json.dumps(k, ensure_ascii=False)} : {dump(v, level + 1)}' for k, v in value.items()]
        return "{\n" + ",\n".join(items) + "\n" + pad + "}"
    if isinstance(value, list):
        if not value:
            return "[ ]"
        items = [f"{pad}  {dump(v, level + 1)}" for v in value]
        return "[\n" + ",\n".join(items) + "\n" + pad + "]"
    return json.dumps(value, ensure_ascii=False)


def ytd(name: str, records: list) -> str:
    return f"window.YTD.{name}.part0 = " + dump(records)


def build_archive(size: str) -> tuple[dict[str, str], dict]:
    """Return ({relative path: file text}, meta). Meta is for tests only and is not written."""
    n = SIZES[size]
    gen = Generator(SEED + list(SIZES).index(size))
    tweets, tweet_meta = gen.tweets(n)
    deleted = gen.deleted(round(n * 0.07))
    likes, like_meta = gen.likes(n * 5)
    account = [{"account": {
        "email": "user@example.com",
        "createdVia": "web",
        "username": USERNAME,
        "accountId": ACCOUNT_ID,
        "createdAt": fmt_iso(ACCOUNT_CREATED),
        "accountDisplayName": DISPLAY_NAME,
    }}]
    files = {
        "data/tweets.js": ytd("tweets", [{"tweet": t} for t in tweets]),
        "data/like.js": ytd("like", likes),
        "data/account.js": ytd("account", account),
        "data/deleted-tweets.js": ytd("deleted_tweets", deleted),
    }
    return files, {"tweets": tweet_meta, "likes": like_meta}


def write_archives(out_dir: Path, sizes: list[str], verbose: bool = True) -> None:
    for size in sizes:
        files, _ = build_archive(size)
        for rel, text in files.items():
            path = out_dir / size / rel
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(text.encode("utf-8"))
        if verbose:
            print(f"wrote {out_dir / size}")


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT, help="output folder (default: fixtures/synthetic)")
    parser.add_argument("--sizes", nargs="+", choices=list(SIZES), default=DEFAULT_SIZES,
                        help="archives to write; `large` (60,000 posts, benchmarks) is never written by default")
    args = parser.parse_args(argv)
    write_archives(args.out, args.sizes)


if __name__ == "__main__":
    main()
