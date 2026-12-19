from enum import Enum


class LensSource(str, Enum):
    """Where the categories shown on Browse, Eras and Insights come from."""

    AI = "ai"
    CLUSTERS = "clusters"


class PostSort(str, Enum):
    """Order of posts on the Browse screen."""

    NEWEST = "newest"
    OLDEST = "oldest"
    MOST_LIKED = "most liked"
