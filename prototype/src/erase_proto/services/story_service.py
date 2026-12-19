from collections import Counter
from collections.abc import Mapping, Sequence
from datetime import datetime, timedelta

from erase_proto.enums.post import LangClass, PostKind
from erase_proto.schemas.archive import Post
from erase_proto.schemas.browse import EraSpan, StoryHighlights, TopicTrend
from erase_proto.schemas.insights import Era
from erase_proto.services.insights_service import InsightsService

_TOP_LIKED = 3
_TREND_MIN_POSTS = 5


class StoryService:
    """The Insights screen's story: headline numbers, trends, local-time rhythm and the best post of each era."""

    @staticmethod
    def local_time(iso: str, offset_hours: float) -> datetime:
        """A post's time shifted from UTC by the user's offset."""
        return datetime.strptime(iso, "%Y-%m-%dT%H:%M:%SZ") + timedelta(hours=offset_hours)

    @staticmethod
    def hour_weekday(posts: Sequence[Post], offset_hours: float) -> list[list[int]]:
        """Posts per local weekday (Monday first) and hour: 7 rows of 24."""
        grid = [[0] * 24 for _ in range(7)]
        for p in posts:
            t = StoryService.local_time(p.created_at, offset_hours)
            grid[t.weekday()][t.hour] += 1
        return grid

    @staticmethod
    def trends(posts: Sequence[Post], topic_ids: Mapping[str, int]) -> tuple[TopicTrend | None, TopicTrend | None]:
        """The category that grew most and the one that shrank most between the oldest and newest third of topic
        posts. A category needs at least 5 posts in the larger third."""
        topical = [p for p in posts if topic_ids.get(p.id, -1) >= 0]
        n = len(topical) // 3
        if n == 0:
            return None, None
        early = Counter(topic_ids[p.id] for p in topical[:n])
        late = Counter(topic_ids[p.id] for p in topical[-n:])
        trends = [
            TopicTrend(category=c, early=round(early[c] / n, 6), late=round(late[c] / n, 6))
            for c in sorted(set(early) | set(late))
            if max(early[c], late[c]) >= _TREND_MIN_POSTS
        ]
        rising = max((t for t in trends if t.late > t.early), key=lambda t: t.late - t.early, default=None)
        faded = max((t for t in trends if t.early > t.late), key=lambda t: t.early - t.late, default=None)
        return rising, faded

    @staticmethod
    def era_top_post(posts: Sequence[Post], topic_ids: Mapping[str, int], era: Era) -> Post | None:
        """The most liked post of the era's category inside the era's quarters."""
        start, end = _qkey(era.start), _qkey(era.end)
        best: Post | None = None
        for p in posts:
            if topic_ids.get(p.id) != era.category or p.kind == PostKind.REPOST:
                continue
            if not start <= _qkey(InsightsService.quarter(p.created_at)) <= end:
                continue
            if best is None or p.likes > best.likes:
                best = p
        return best

    @staticmethod
    def highlights(
        posts: Sequence[Post], topic_ids: Mapping[str, int], eras: Sequence[Era], offset_hours: float
    ) -> StoryHighlights:
        """Headline numbers. topic_ids holds -1 for posts with no real topic."""
        kinds = Counter(p.kind for p in posts)
        years = Counter(p.created_at[:4] for p in posts)
        busiest = min(years, key=lambda y: (-years[y], y)) if years else None
        topic = Counter(c for c in topic_ids.values() if c >= 0)
        n_topic = sum(topic.values())
        top = min(topic, key=lambda c: (-topic[c], c)) if topic else None
        rising, faded = StoryService.trends(posts, topic_ids)
        hours = Counter(StoryService.local_time(p.created_at, offset_hours).hour for p in posts)
        first = posts[0].created_at[:10] if posts else None
        last = posts[-1].created_at[:10] if posts else None
        span_days = (_date(last) - _date(first)).days if first and last else 0
        first_year = int(first[:4]) if first else None
        last_year = int(last[:4]) if last else None
        own = [p for p in posts if p.kind != PostKind.REPOST]
        return StoryHighlights(
            posts=len(posts),
            originals=kinds[PostKind.POST],
            replies=kinds[PostKind.REPLY],
            reposts=kinds[PostKind.REPOST],
            first_post=first,
            last_post=last,
            years_active=round(span_days / 365.25, 1),
            busiest_year=int(busiest) if busiest else None,
            busiest_year_posts=years[busiest] if busiest else 0,
            top_category=top,
            top_category_share=round(topic[top] / n_topic, 6) if top is not None else 0.0,
            longest_era=_longest(eras),
            rising=rising,
            faded=faded,
            night_share=round(sum(hours[h] for h in range(5)) / len(posts), 6) if posts else 0.0,
            peak_hour=min(hours, key=lambda h: (-hours[h], h)) if hours else None,
            arabic_first=_arabic_share(posts, first_year),
            arabic_last=_arabic_share(posts, last_year),
            first_year=first_year,
            last_year=last_year,
            longest_streak_days=InsightsService.rhythm(posts).longest_streak_days,
            most_liked=[
                p.id
                for p in sorted(own, key=lambda p: (-p.likes, -p.reposts, p.created_at))[:_TOP_LIKED]
                if p.likes > 0
            ],
        )


def _qkey(q: str) -> tuple[int, int]:
    return int(q[:4]), int(q[5:])


def _date(day: str) -> datetime:
    return datetime.strptime(day, "%Y-%m-%d")


def _longest(eras: Sequence[Era]) -> EraSpan | None:
    def quarters(e: Era) -> int:
        (y1, q1), (y2, q2) = _qkey(e.start), _qkey(e.end)
        return (y2 - y1) * 4 + q2 - q1 + 1

    best = max(eras, key=quarters, default=None)
    if best is None:
        return None
    return EraSpan(category=best.category, start=best.start, end=best.end, quarters=quarters(best))


def _arabic_share(posts: Sequence[Post], year: int | None) -> float:
    if year is None:
        return 0.0
    langs = Counter(
        p.lang_class for p in posts if p.created_at.startswith(str(year)) and p.lang_class != LangClass.NONE
    )
    total = sum(langs.values())
    return round((langs[LangClass.ARABIC] + langs[LangClass.ARABIZI]) / total, 6) if total else 0.0
