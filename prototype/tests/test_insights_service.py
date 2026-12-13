from erase_proto.enums.post import LangClass, PostKind
from erase_proto.schemas.archive import Post
from erase_proto.schemas.insights import CategoryShare, Era
from erase_proto.schemas.text import Lexicon
from erase_proto.services.insights_service import InsightsService


def _post(pid: str, created_at: str, clean_text: str = "", lang_class: LangClass = LangClass.LATIN) -> Post:
    return Post(
        id=pid,
        created_at=created_at,
        kind=PostKind.POST,
        text=clean_text,
        clean_text=clean_text,
        x_lang="und",
        lang_class=lang_class,
        reply_to_id=None,
        reply_to_handle=None,
        repost_of_handle=None,
        likes=0,
        reposts=0,
        urls=[],
        mentions=[],
        hashtags=[],
        has_media=False,
    )


def _posts(spec: list[tuple[str, int]]) -> tuple[list[Post], dict[str, int]]:
    """spec: (date, category) per post. Returns the posts and the primary map."""
    posts, primary = [], {}
    for i, (day, cat) in enumerate(spec):
        posts.append(_post(str(i), f"{day}T12:00:00Z"))
        primary[str(i)] = cat
    return posts, primary


def test_quarter() -> None:
    assert InsightsService.quarter("2021-03-31T23:59:59Z") == "2021Q1"
    assert InsightsService.quarter("2021-04-01T00:00:00Z") == "2021Q2"
    assert InsightsService.quarter("2021-12-01T00:00:00Z") == "2021Q4"


def test_eras_merge_skip_and_ties() -> None:
    spec = (
        [("2020-01-10", 0)] * 5
        + [("2020-04-10", 1)] * 3  # skipped: fewer than 5 posts
        + [("2020-07-10", 0)] * 3
        + [("2020-08-10", 1)] * 3  # tie 3-3 -> lower id (0)
        + [("2020-10-10", 2)] * 5
        + [("2021-01-10", 2)] * 4
        + [("2021-02-10", 0)] * 1
        + [("2021-02-11", -1)] * 9  # no-text posts never count
    )
    posts, primary = _posts(spec)
    assert InsightsService.eras(posts, primary, min_posts=5) == [
        Era(start="2020Q1", end="2020Q3", category=0, share=round(8 / 11, 6)),
        Era(start="2020Q4", end="2021Q1", category=2, share=0.9),
    ]


def test_eras_sort_quarters_chronologically() -> None:
    posts, primary = _posts([("2019-11-01", 1)] * 5 + [("2020-02-01", 1)] * 5 + [("2010-01-01", 0)] * 5)
    out = InsightsService.eras(posts, primary, min_posts=5)
    assert [(e.start, e.end, e.category) for e in out] == [("2010Q1", "2010Q1", 0), ("2019Q4", "2020Q1", 1)]


def test_language_mix() -> None:
    posts = [
        _post("1", "2020-01-01T00:00:00Z", lang_class=LangClass.ARABIC),
        _post("2", "2020-02-01T00:00:00Z", lang_class=LangClass.ARABIZI),
        _post("3", "2020-05-01T00:00:00Z", lang_class=LangClass.NONE),
    ]
    mix = InsightsService.language_mix(posts)
    assert [m.quarter for m in mix] == ["2020Q1", "2020Q2"]
    assert {k.value: v for k, v in mix[0].counts.items()} == {"arabic": 1, "arabizi": 1, "latin": 0, "none": 0}
    assert {k.value: v for k, v in mix[1].counts.items()} == {"arabic": 0, "arabizi": 0, "latin": 0, "none": 1}


def test_rhythm() -> None:
    posts, _ = _posts([("2024-01-01", 0), ("2024-01-02", 0), ("2024-01-03", 0), ("2024-01-05", 0), ("2024-01-01", 0)])
    r = InsightsService.rhythm(posts)
    assert r.by_hour[12] == 5 and sum(r.by_hour) == 5
    assert r.by_weekday[0] == 2  # 2024-01-01 is a Monday
    assert r.longest_streak_days == 3 and r.longest_streak_start == "2024-01-01"


def test_vocabulary_drift_with_arabic_arabizi_and_mixed(lexicon: Lexicon) -> None:
    posts = [
        _post("1", "2020-01-01T00:00:00Z", "rust rust football الجامعة الجامعة الجامعة"),
        _post("2", "2021-01-01T00:00:00Z", "unrelated words"),
        _post("3", "2022-01-01T00:00:00Z", "rust football football football"),
    ]
    d = InsightsService.vocabulary_drift(posts, lexicon, top_n=20, min_count=3)
    assert (d.first_year, d.last_year) == (2020, 2022)
    assert [c.term for c in d.rising] == ["football"]
    assert [c.term for c in d.falling] == ["الجامعة", "rust"]
    assert d.rising[0].change == round(0.75 - 1 / 6, 6)

    arabizi = [
        _post("1", "2020-01-01T00:00:00Z", "ana 3ayez koshary"),
        _post("2", "2021-01-01T00:00:00Z", "3ayez 3ayez 3ayez"),
    ]
    d = InsightsService.vocabulary_drift(arabizi, lexicon, top_n=1, min_count=3)
    assert [c.term for c in d.rising] == ["3ayez"] and d.falling == []
    single_year = InsightsService.vocabulary_drift(posts[:1], lexicon, top_n=20, min_count=3)
    assert (single_year.first_year, single_year.last_year, single_year.rising) == (2020, 2020, [])


def test_likes_vs_posts() -> None:
    out = InsightsService.likes_vs_posts([0, 0, 1, -1], [1, 1, 1, 0], [0, 1])
    assert out == [
        CategoryShare(category=0, posts_share=round(2 / 3, 6), likes_share=0.25),
        CategoryShare(category=1, posts_share=round(1 / 3, 6), likes_share=0.75),
    ]
