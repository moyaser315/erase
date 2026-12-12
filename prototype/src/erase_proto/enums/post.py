from enum import Enum


class PostKind(str, Enum):
    """What a post is on X."""

    POST = "post"
    REPLY = "reply"
    REPOST = "repost"


class LangClass(str, Enum):
    """Script class of a post's clean text (contracts section 2)."""

    ARABIC = "arabic"
    ARABIZI = "arabizi"
    LATIN = "latin"
    NONE = "none"
