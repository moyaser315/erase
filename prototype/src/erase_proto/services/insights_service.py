from collections import Counter
from collections.abc import Mapping, Sequence
from datetime import date, datetime, timedelta

from erase_proto.enums.post import LangClass
from erase_proto.schemas.archive import Post
from erase_proto.schemas.insights import CategoryShare, DriftTerm, Era, LanguageMix, Rhythm, VocabularyDrift
from erase_proto.schemas.settings import InsightsSettings
from erase_proto.schemas.text import Lexicon
from erase_proto.services.text_service import TextService


class InsightsService:
    """Eras, language mix, rhythm, vocabulary drift and likes vs posts (contracts section 7). Times are UTC."""

    @staticmethod
    def quarter(iso: str) -> str:
        """Calendar quarter like 2021Q1."""
        dt = _dt(iso)
        return f"{dt.year}Q{(dt.month - 1) // 3 + 1}"

    @staticmethod
    def eras(posts: Sequence[Post], primary: Mapping[str, int], settings: InsightsSettings) -> list[Era]:
        """Runs of quarters led clearly by one category (contracts section 7).

        A quarter qualifies with enough posts and a lead above the share; a run bridges a few other quarters and
        must span a few calendar quarters. Categories below 0 are not counted.
        """
        by_q: dict[int, Counter[int]] = {}
        for p in posts:
            cat = primary.get(p.id, -1)
            if cat >= 0:
                by_q.setdefault(_quarter_index(InsightsService.quarter(p.created_at)), Counter())[cat] += 1
        if not by_q:
            return []
        runs: list[tuple[int, int, int]] = []
        run: tuple[int, int, int] | None = None
        gap = 0
        for q in range(min(by_q), max(by_q) + 1):
            counts = by_q.get(q, Counter())
            total = sum(counts.values())
            lead = min(counts, key=lambda c: (-counts[c], c)) if counts else -1
            if total >= settings.era_min_posts and counts[lead] / total >= settings.era_min_share:
                if run is not None and run[2] != lead:
                    runs.append(run)
                    run = None
                run = (q, q, lead) if run is None else (run[0], q, lead)
                gap = 0
            elif run is not None:
                gap += 1
                if gap > settings.era_max_gap:
                    runs.append(run)
                    run = None
        if run is not None:
            runs.append(run)
        return [
            Era(
                start=_quarter_label(start),
                end=_quarter_label(end),
                category=cat,
                share=_era_share(by_q, start, end, cat),
            )
            for start, end, cat in runs
            if end - start + 1 >= settings.era_min_quarters
        ]

    @staticmethod
    def language_mix(posts: Sequence[Post]) -> list[LanguageMix]:
        """Posts per language class per quarter, oldest quarter first."""
        out: dict[str, dict[LangClass, int]] = {}
        for p in posts:
            q = InsightsService.quarter(p.created_at)
            out.setdefault(q, dict.fromkeys(LangClass, 0))[p.lang_class] += 1
        return [LanguageMix(quarter=q, counts=out[q]) for q in sorted(out, key=_quarter_key)]

    @staticmethod
    def rhythm(posts: Sequence[Post]) -> Rhythm:
        """Posts by hour and weekday, and the longest run of days with a post."""
        hours = [0] * 24
        weekdays = [0] * 7
        days: set[date] = set()
        for p in posts:
            dt = _dt(p.created_at)
            hours[dt.hour] += 1
            weekdays[dt.weekday()] += 1
            days.add(dt.date())
        longest = 0
        start = None
        for d in sorted(days):
            if d - timedelta(days=1) in days:
                continue
            length = 1
            while d + timedelta(days=length) in days:
                length += 1
            if length > longest:
                longest, start = length, d
        return Rhythm(
            by_hour=hours,
            by_weekday=weekdays,
            longest_streak_days=longest,
            longest_streak_start=start.isoformat() if start else None,
        )

    @staticmethod
    def vocabulary_drift(posts: Sequence[Post], lexicon: Lexicon, top_n: int, min_count: int) -> VocabularyDrift:
        """Relative term frequency in the first vs the last calendar year with posts."""
        by_year: dict[int, Counter[str]] = {}
        overall: Counter[str] = Counter()
        for p in posts:
            toks = TextService.label_tokens(p.clean_text, lexicon)
            by_year.setdefault(_dt(p.created_at).year, Counter()).update(toks)
            overall.update(toks)
        if len(by_year) < 2:
            return VocabularyDrift(
                first_year=min(by_year, default=None), last_year=max(by_year, default=None), rising=[], falling=[]
            )
        first, last = min(by_year), max(by_year)
        a, b = by_year[first], by_year[last]
        ta, tb = sum(a.values()) or 1, sum(b.values()) or 1
        changes = []
        for term, n in overall.items():
            if n < min_count:
                continue
            fa, fb = a[term] / ta, b[term] / tb
            changes.append(DriftTerm(term=term, first=round(fa, 6), last=round(fb, 6), change=round(fb - fa, 6)))
        rising = sorted((c for c in changes if c.change > 0), key=lambda c: (-c.change, c.term))
        falling = sorted((c for c in changes if c.change < 0), key=lambda c: (c.change, c.term))
        return VocabularyDrift(first_year=first, last_year=last, rising=rising[:top_n], falling=falling[:top_n])

    @staticmethod
    def likes_vs_posts(
        post_primary: Sequence[int], like_categories: Sequence[int], categories: Sequence[int]
    ) -> list[CategoryShare]:
        """Share of posts (by primary category) vs share of likes (nearest centroid) per category."""
        pc = Counter(c for c in post_primary if c >= 0)
        lc = Counter(c for c in like_categories if c >= 0)
        n_posts, n_likes = sum(pc.values()) or 1, sum(lc.values()) or 1
        return [
            CategoryShare(category=c, posts_share=round(pc[c] / n_posts, 6), likes_share=round(lc[c] / n_likes, 6))
            for c in categories
        ]


def _dt(iso: str) -> datetime:
    return datetime.strptime(iso, "%Y-%m-%dT%H:%M:%SZ")


def _quarter_key(q: str) -> tuple[int, int]:
    return int(q[:4]), int(q[5:])


def _quarter_index(q: str) -> int:
    year, number = _quarter_key(q)
    return year * 4 + number - 1


def _quarter_label(index: int) -> str:
    return f"{index // 4}Q{index % 4 + 1}"


def _era_share(by_q: Mapping[int, Counter[int]], start: int, end: int, cat: int) -> float:
    within = [by_q[q] for q in range(start, end + 1) if q in by_q]
    return round(sum(c[cat] for c in within) / sum(sum(c.values()) for c in within), 6)
