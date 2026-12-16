"""Browse, Insights and the post cards: filters, lenses, highlights, and that cards stay safe and link only to X."""

from html.parser import HTMLParser

from erase_proto.enums.browse import LensSource, PostSort
from erase_proto.enums.llm import Confidence, LabelSource, Relevance
from erase_proto.enums.post import LangClass, PostKind
from erase_proto.schemas.archive import Post
from erase_proto.schemas.browse import PostFilter
from erase_proto.schemas.categories import Category, PostLabel, Taxonomy
from erase_proto.schemas.insights import Era
from erase_proto.schemas.review import ReviewState
from erase_proto.services.browse_service import UNLABELED, BrowseService
from erase_proto.services.story_service import StoryService
from erase_proto.ui.cards import CardInfo, Owner, StatTile, display_text, stat_tiles, tweet_card
from erase_proto.ui.theme import MUTED

OWNER = Owner(username="erase_test", display_name="Erase Test")


def post(
    pid: str,
    when: str,
    text: str,
    lang: LangClass = LangClass.LATIN,
    kind: PostKind = PostKind.POST,
    likes: int = 0,
    **extra: object,
) -> Post:
    fields: dict[str, object] = {
        "id": pid,
        "created_at": when,
        "kind": kind,
        "text": text,
        "clean_text": text,
        "x_lang": "und",
        "lang_class": lang,
        "reply_to_id": None,
        "reply_to_handle": None,
        "repost_of_handle": None,
        "likes": likes,
        "reposts": 0,
        "urls": [],
        "mentions": [],
        "hashtags": [],
        "has_media": False,
    }
    fields.update(extra)
    return Post.model_validate(fields)


def label(cat: str, relevance: Relevance | None = None) -> PostLabel:
    return PostLabel(
        categories=[cat],
        has_topic=cat != "No topic",
        relevance=relevance,
        confidence=Confidence.HIGH,
        source=LabelSource.LLM,
    )


POSTS = [
    post("1", "2019-01-05T22:30:00Z", "الأهلي كسب النهارده #الأهلي", LangClass.ARABIC, likes=40),
    post("2", "2019-02-10T10:00:00Z", "yalla ya 3arabi el match bokra", LangClass.ARABIZI, likes=3),
    post("3", "2019-03-01T01:00:00Z", "exams week, لازم أذاكر", LangClass.ARABIC, likes=1),
    post("4", "2024-06-01T09:00:00Z", "Shipping a Rust CLI today &amp; it works", likes=25),
    post("5", "2024-07-01T09:00:00Z", "Rust ownership finally clicked", likes=9),
    post(
        "6",
        "2024-08-01T09:00:00Z",
        "RT @techwriter: LLMs are changing tooling",
        kind=PostKind.REPOST,
        likes=99,
        repost_of_handle="techwriter",
    ),
    post("7", "2024-09-01T09:00:00Z", "😂😂", LangClass.NONE),
]


def state() -> ReviewState:
    taxonomy = Taxonomy(
        categories=[
            Category(name="Football", description="Matches and clubs"),
            Category(name="Programming", description="Code and tools"),
            Category(name="No topic", description="No real topic", builtin=True),
        ]
    )
    labels = {
        "1": label("Football", Relevance.OFF_TOPIC),
        "2": label("Football", Relevance.OFF_TOPIC),
        "3": label("Football", Relevance.BORDERLINE),
        "4": label("Programming", Relevance.KEEP),
        "5": label("Programming", Relevance.KEEP),
        "6": label("Programming", Relevance.KEEP),
        "7": label("No topic"),
    }
    return ReviewState(k=5, taxonomy=taxonomy, labels=labels)


# --- cards --------------------------------------------------------------------------------------------------------


class Tags(HTMLParser):
    """Every real tag and its attributes, as a browser would see them."""

    def __init__(self, html: str) -> None:
        super().__init__()
        self.tags: list[tuple[str, dict[str, str | None]]] = []
        self.feed(html)

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        self.tags.append((tag, dict(attrs)))


def test_card_escapes_html_and_links_only_to_the_post_on_x() -> None:
    evil = post(
        "1700000000000000001",
        "2024-01-15T10:00:00Z",
        '<img src=x onerror=alert(1)> <a href="javascript:alert(1)">x</a> <script>alert(1)</script> &amp; me@x.com',
    )
    html = tweet_card(evil, OWNER, CardInfo(category="<b>cat</b>", color="#1D9BF0"))
    tags = Tags(html).tags
    assert {t for t, _ in tags} <= {"a", "div", "span"}
    assert not any(k.startswith("on") for _, attrs in tags for k in attrs)
    links = [attrs for t, attrs in tags if t == "a"]
    assert links == [
        {
            "class": "ers-card",
            "href": "https://x.com/erase_test/status/1700000000000000001",
            "target": "_blank",
            "rel": "noopener noreferrer",
        }
    ]
    assert "&lt;img" in html and "&lt;b&gt;cat&lt;/b&gt;" in html and "&amp; me@x.com" in html


def test_card_has_no_link_without_a_valid_handle() -> None:
    p = post("1700000000000000001", "2024-01-15T10:00:00Z", "hello")
    for name in ["", "bad handle", "x/../evil"]:
        html = tweet_card(p, Owner(username=name), None)
        assert "href=" not in html and html.startswith('<div class="ers-card">')


def test_card_colors_only_come_from_the_palette() -> None:
    p = post("1", "2024-01-15T10:00:00Z", "hello")
    html = tweet_card(p, OWNER, CardInfo(category="x", color="red;background:url(https://evil/p.gif)"))
    assert "evil" not in html and f"background:{MUTED}" in html
    tiles = stat_tiles([StatTile(title="<t>", value="<script>1</script>", color="url(x)")])
    assert "<script>" not in tiles and "--c:" + MUTED in tiles


def test_card_text_direction_and_tags_for_arabic_arabizi_and_mixed() -> None:
    arabic = tweet_card(POSTS[0], OWNER)
    assert 'dir="rtl"' in arabic and '<span class="ers-tag">#الأهلي</span>' in arabic
    arabizi = tweet_card(POSTS[1], OWNER)
    assert 'class="ers-text" dir="auto"' in arabizi and "3arabi" in arabizi
    mixed = post("9", "2024-01-01T00:00:00Z", "@friend_1 مبروك يا Ahmed #win", LangClass.ARABIC)
    html = tweet_card(mixed, OWNER)
    assert '<span class="ers-tag">@friend_1</span>' in html and '<span class="ers-tag">#win</span>' in html


def test_display_text_drops_tco_links_and_the_repost_prefix() -> None:
    p = post("1", "2024-01-01T00:00:00Z", "new post &amp; more https://t.co/abc123")
    assert display_text(p) == "new post & more"
    rt = POSTS[5]
    assert display_text(rt) == "LLMs are changing tooling"
    html = tweet_card(rt, OWNER)
    assert "You reposted" in html and '<div class="ers-name" dir="auto">techwriter</div>' in html
    assert "@techwriter ·" in html and "status/6" in html  # shown as the original author, opened by its own id


def test_reply_card_shows_who_it_replies_to_only_for_a_valid_handle() -> None:
    ok = post(
        "1",
        "2024-01-01T00:00:00Z",
        "@friend_1 ana msh 3aref",
        LangClass.ARABIZI,
        PostKind.REPLY,
        reply_to_handle="friend_1",
    )
    assert "Replying to" in tweet_card(ok, OWNER)
    bad = ok.model_copy(update={"reply_to_handle": "<script>"})
    assert "Replying to" not in tweet_card(bad, OWNER) and "<script>" not in tweet_card(bad, OWNER)


# --- lens and browsing ----------------------------------------------------------------------------------------------


def test_ai_lens_puts_each_post_in_its_best_category_and_unlabeled_apart() -> None:
    s = state()
    del s.labels["5"]
    lz = BrowseService.ai_lens(POSTS, s)
    assert lz.source == LensSource.AI
    assert lz.primary["1"] == 0 and lz.primary["4"] == 1 and lz.primary["7"] == 2
    assert lz.primary["5"] == UNLABELED and lz.names[UNLABELED] == "Unlabeled"
    assert set(lz.builtin) == {2, UNLABELED}
    assert lz.topic_ids()["7"] == -1 and lz.topic_ids()["5"] == -1 and lz.topic_ids()["1"] == 0


def test_search_folds_arabic_letters_and_matches_arabizi_and_english() -> None:
    lz = BrowseService.ai_lens(POSTS, state())

    def ids(q: str) -> list[str]:
        return [p.id for p in BrowseService.posts(POSTS, lz, {}, PostFilter(query=q, sort=PostSort.OLDEST))]

    assert ids("الاهلي") == ["1"]  # أ folded to ا
    assert ids("#الأهلي") == ["1"]
    assert ids("3ARABI") == ["2"]
    assert ids("exams لازم") == ["3"]
    assert ids("rust") == ["4", "5"]
    assert ids("& it works") == ["4"]  # entities decoded before matching
    assert ids("@techwriter") == ["6"]


def test_filters_by_category_relevance_and_kind_and_sorts() -> None:
    s = state()
    lz = BrowseService.ai_lens(POSTS, s)
    prog = BrowseService.posts(POSTS, lz, s.labels, PostFilter(category=1, sort=PostSort.MOST_LIKED))
    assert [p.id for p in prog] == ["6", "4", "5"]
    newest = BrowseService.posts(POSTS, lz, s.labels, PostFilter(category=1))
    assert [p.id for p in newest] == ["6", "5", "4"]
    no_reposts = BrowseService.posts(POSTS, lz, s.labels, PostFilter(category=1, kinds=[PostKind.POST]))
    assert [p.id for p in no_reposts] == ["5", "4"]
    border = BrowseService.posts(POSTS, lz, s.labels, PostFilter(relevance=[Relevance.BORDERLINE]))
    assert [p.id for p in border] == ["3"]


def test_profiles_count_years_likes_relevance_and_put_builtins_last() -> None:
    s = state()
    lz = BrowseService.ai_lens(POSTS, s)
    prof = BrowseService.profiles(POSTS, lz, s.labels)
    assert [p.name for p in prof] == ["Football", "Programming", "No topic"]
    football = prof[0]
    assert football.count == 3 and football.per_year == {2019: 3} and football.peak_year == 2019
    assert football.likes == 44 and football.first == "2019-01-05" and football.last == "2019-03-01"
    assert football.relevance[Relevance.OFF_TOPIC] == 2 and football.relevance[Relevance.BORDERLINE] == 1
    assert football.languages[LangClass.ARABIC] == 2 and football.languages[LangClass.ARABIZI] == 1
    assert prof[2].builtin


def test_post_url_needs_a_valid_handle_and_id() -> None:
    p = POSTS[0]
    assert BrowseService.post_url("erase_test", p) == "https://x.com/erase_test/status/1"
    assert BrowseService.post_url("", p) is None
    assert BrowseService.post_url("a/b", p) is None


# --- story ---------------------------------------------------------------------------------------------------------


def test_hour_weekday_uses_the_local_offset() -> None:
    p = post("1", "2024-01-01T23:30:00Z", "late")  # a Monday in UTC
    utc = StoryService.hour_weekday([p], 0)
    cairo = StoryService.hour_weekday([p], 2)
    assert utc[0][23] == 1
    assert cairo[1][1] == 1 and sum(map(sum, cairo)) == 1


def test_trends_find_the_rising_and_the_faded_topic() -> None:
    posts = [post(str(i), f"2019-01-{i + 1:02d}T10:00:00Z", "x") for i in range(9)]
    posts += [post(str(100 + i), f"2024-01-{i + 1:02d}T10:00:00Z", "y") for i in range(9)]
    ids = {p.id: (0 if p.created_at.startswith("2019") else 1) for p in posts}
    rising, faded = StoryService.trends(posts, ids)
    assert rising is not None and rising.category == 1 and rising.early == 0 and rising.late == 1
    assert faded is not None and faded.category == 0


def test_highlights_on_arabic_arabizi_and_english_posts() -> None:
    s = state()
    lz = BrowseService.ai_lens(POSTS, s)
    eras = [
        Era(start="2019Q1", end="2019Q1", category=0, share=1.0),
        Era(start="2024Q2", end="2024Q3", category=1, share=1.0),
    ]
    h = StoryService.highlights(POSTS, lz.topic_ids(), eras, offset_hours=2)
    assert h.posts == 7 and h.reposts == 1 and h.originals == 6
    assert h.busiest_year == 2024 and h.busiest_year_posts == 4
    assert h.first_post == "2019-01-05" and h.last_post == "2024-09-01" and h.years_active == 5.7
    assert h.top_category == 0 and h.top_category_share == 0.5
    assert h.longest_era is not None and h.longest_era.category == 1 and h.longest_era.quarters == 2
    # 22:30 and 01:00 UTC are 00:30 and 03:00 in UTC+2.
    assert h.night_share == round(2 / 7, 6)
    assert h.arabic_first == 1.0 and h.arabic_last == 0.0
    assert h.most_liked == ["1", "4", "5"]  # the repost with 99 likes is not the user's own post


def test_era_top_post_is_the_most_liked_own_post_inside_the_era() -> None:
    s = state()
    ids = BrowseService.ai_lens(POSTS, s).topic_ids()
    era = Era(start="2024Q2", end="2024Q3", category=1, share=1.0)
    top = StoryService.era_top_post(POSTS, ids, era)
    assert top is not None and top.id == "4"
    assert StoryService.era_top_post(POSTS, ids, Era(start="2030Q1", end="2030Q1", category=1, share=1.0)) is None
