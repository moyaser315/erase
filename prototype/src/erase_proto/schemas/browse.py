from typing import Annotated

from pydantic import BaseModel, Field

from erase_proto.enums.browse import LensSource, PostSort
from erase_proto.enums.llm import Relevance
from erase_proto.enums.post import LangClass, PostKind


class CategoryLens(BaseModel):
    """One way of putting every post in one category: the AI categories once posts are labeled, else the clusters."""

    source: Annotated[LensSource, Field(description="AI labels or embedding clusters")]
    primary: Annotated[dict[str, int], Field(description="Category id per post id")]
    names: Annotated[dict[int, str], Field(description="Display name per category id, in display order")]
    descriptions: Annotated[dict[int, str], Field(description="One line per category id, when known")] = {}
    builtin: Annotated[list[int], Field(description="Ids of categories with no real topic (No topic, No text)")] = []

    background: Annotated[list[int], Field(description="Ids of everyday-chatter topics: browsable, never an era")] = []

    def topic_ids(self) -> dict[str, int]:
        """Category per post, with built-in and background categories as -1 so eras and trends skip them."""
        skip = {*self.builtin, *self.background}
        return {pid: (-1 if cid in skip else cid) for pid, cid in self.primary.items()}


class PostFilter(BaseModel):
    """What the Browse screen shows."""

    category: Annotated[int | None, Field(description="Category id; None for every category")] = None
    relevance: Annotated[list[Relevance], Field(description="Relevance levels to show; empty for all")] = []
    kinds: Annotated[list[PostKind], Field(description="Post kinds to show; empty for all")] = []
    query: Annotated[str, Field(description="Words that must all appear, Arabic letters folded")] = ""
    sort: Annotated[PostSort, Field(description="Order of the posts")] = PostSort.NEWEST


class CategoryProfile(BaseModel):
    """One category's numbers for its tile and page."""

    id: Annotated[int, Field(description="Category id in the lens")]
    name: Annotated[str, Field(description="Display name")]
    description: Annotated[str, Field(description="One line, or empty")]
    builtin: Annotated[bool, Field(description="True for No topic or No text")]
    count: Annotated[int, Field(description="Posts with this primary category")]
    share: Annotated[float, Field(description="count over all posts, 0 to 1")]
    first: Annotated[str | None, Field(description="Date of the first post, YYYY-MM-DD")]
    last: Annotated[str | None, Field(description="Date of the latest post, YYYY-MM-DD")]
    per_year: Annotated[dict[int, int], Field(description="Posts per calendar year, oldest first")]
    peak_year: Annotated[int | None, Field(description="Year with the most posts, earliest on ties")]
    likes: Annotated[int, Field(description="Likes received on these posts")]
    relevance: Annotated[dict[Relevance, int], Field(description="Posts per relevance level (AI lens only)")]
    languages: Annotated[dict[LangClass, int], Field(description="Posts per language class")]


class TopicTrend(BaseModel):
    """A category's share early on vs lately."""

    category: Annotated[int, Field(description="Category id")]
    early: Annotated[float, Field(description="Share among topic posts in the oldest third, 0 to 1")]
    late: Annotated[float, Field(description="Share among topic posts in the newest third, 0 to 1")]


class EraSpan(BaseModel):
    """The longest era."""

    category: Annotated[int, Field(description="Category id")]
    start: Annotated[str, Field(description="First quarter, like 2021Q1")]
    end: Annotated[str, Field(description="Last quarter")]
    quarters: Annotated[int, Field(description="Quarters from start to end, inclusive")]


class StoryHighlights(BaseModel):
    """The headline numbers of the Insights screen."""

    posts: Annotated[int, Field(description="All posts in the archive")]
    originals: Annotated[int, Field(description="Posts that are not replies or reposts")]
    replies: Annotated[int, Field(description="Replies")]
    reposts: Annotated[int, Field(description="Reposts")]
    first_post: Annotated[str | None, Field(description="Date of the first post, YYYY-MM-DD")]
    last_post: Annotated[str | None, Field(description="Date of the latest post, YYYY-MM-DD")]
    years_active: Annotated[float, Field(description="Years from the first to the latest post, one decimal")]
    busiest_year: Annotated[int | None, Field(description="Calendar year with the most posts")]
    busiest_year_posts: Annotated[int, Field(description="Posts in that year")]
    top_category: Annotated[int | None, Field(description="Category with the most posts, built-ins excluded")]
    top_category_share: Annotated[float, Field(description="Its share among topic posts, 0 to 1")]
    longest_era: Annotated[EraSpan | None, Field(description="The era that lasted longest")]
    rising: Annotated[TopicTrend | None, Field(description="Category that grew the most")]
    faded: Annotated[TopicTrend | None, Field(description="Category that shrank the most")]
    night_share: Annotated[float, Field(description="Share of posts from midnight to 4:59, local time")]
    peak_hour: Annotated[int | None, Field(description="Local hour with the most posts")]
    arabic_first: Annotated[float, Field(description="Arabic and Arabizi share of posts with text, first year")]
    arabic_last: Annotated[float, Field(description="Same, latest year")]
    first_year: Annotated[int | None, Field(description="First year with posts")]
    last_year: Annotated[int | None, Field(description="Latest year with posts")]
    longest_streak_days: Annotated[int, Field(description="Longest run of days with a post, UTC")]
    most_liked: Annotated[list[str], Field(description="Ids of the most liked own posts, most liked first")]
