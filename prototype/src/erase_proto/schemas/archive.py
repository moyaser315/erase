import re
from functools import cached_property
from pathlib import Path
from typing import Annotated, Any

from pydantic import AfterValidator, BaseModel, Field

from erase_proto.enums.post import LangClass, PostKind
from erase_proto.schemas.validation import XHandle, XId

# The original `{"tweet": {...}}` object from the archive, kept untouched for exports.
TweetWrapper = dict[str, Any]

_WEB_URL_RE = re.compile(r"^https?://", re.IGNORECASE)


def _web_url(url: str | None) -> str | None:
    """The URL when it is http or https, else None, so a javascript: or file: link never reaches a page or export."""
    return url if url is not None and _WEB_URL_RE.match(url) else None


def _web_urls(urls: list[str]) -> list[str]:
    return [u for u in urls if _web_url(u) is not None]


class Account(BaseModel):
    """The archive owner. The email in account.js is never read."""

    account_id: Annotated[XId, Field(description="X account id")]
    username: Annotated[XHandle, Field(description="Handle without @")]
    display_name: Annotated[str | None, Field(description="Display name")] = None
    created_at: Annotated[str | None, Field(description="Account creation time as X wrote it")] = None


class Like(BaseModel):
    """A liked post from like.js."""

    tweet_id: Annotated[str, Field(description="Id of the liked post")]
    full_text: Annotated[str | None, Field(description="Text of the liked post; sometimes missing")]
    expanded_url: Annotated[
        str | None, AfterValidator(_web_url), Field(description="Link to the liked post; only http or https")
    ]


class Post(BaseModel):
    """Normalized post (contracts section 2). Field order is the golden posts.json key order."""

    id: Annotated[XId, Field(description="id_str of the tweet")]
    created_at: Annotated[str, Field(description="UTC time, ISO 8601 with Z")]
    kind: Annotated[PostKind, Field(description="post, reply or repost")]
    text: Annotated[str, Field(description="Raw full_text")]
    clean_text: Annotated[str, Field(description="Text used for embeddings and labels")]
    x_lang: Annotated[str, Field(description="X's language code")]
    lang_class: Annotated[LangClass, Field(description="Script class of clean_text")]
    reply_to_id: Annotated[XId | None, Field(description="Parent post id of a reply")]
    reply_to_handle: Annotated[str | None, Field(description="Parent author of a reply")]
    repost_of_handle: Annotated[str | None, Field(description="Original author of a repost")]
    likes: Annotated[int, Field(description="favorite_count")]
    reposts: Annotated[int, Field(description="retweet_count")]
    urls: Annotated[list[str], AfterValidator(_web_urls), Field(description="Expanded URLs; only http or https")]
    mentions: Annotated[list[str], Field(description="Mentioned handles")]
    hashtags: Annotated[list[str], Field(description="Hashtags without #")]
    has_media: Annotated[bool, Field(description="True when the post has media")]


class DeletedPost(Post):
    """A post from deleted-tweets.js: already gone from X."""

    deleted_at: Annotated[str | None, Field(description="Deletion time as X wrote it")]


class RawArchive(BaseModel):
    """The archive files as read from disk, before normalization."""

    source: Annotated[Path, Field(description="Zip or folder the archive was read from")]
    account: Annotated[Account | None, Field(description="The owner, when account.js exists")]
    wrappers: Annotated[list[TweetWrapper], Field(description="Tweet wrappers in file order (tweets.js, part1, ...)")]
    likes: Annotated[list[Like], Field(description="Likes from like.js")]
    deleted_wrappers: Annotated[list[TweetWrapper], Field(description="Tweet wrappers from deleted-tweets.js")]


class Archive(BaseModel):
    """A loaded archive: normalized posts plus the untouched originals."""

    source: Annotated[Path, Field(description="Zip or folder the archive was read from")]
    account: Annotated[Account | None, Field(description="The owner, when account.js exists")]
    posts: Annotated[list[Post], Field(description="Normalized posts sorted by created_at, then numeric id")]
    wrappers: Annotated[list[TweetWrapper], Field(description="Original tweet wrappers in file order")]
    likes: Annotated[list[Like], Field(description="Likes from like.js")] = []
    deleted: Annotated[list[DeletedPost], Field(description="Already deleted posts, sorted like posts")] = []

    @cached_property
    def file_order(self) -> dict[str, int]:
        return {w["tweet"]["id_str"]: i for i, w in enumerate(self.wrappers)}

    @cached_property
    def by_id(self) -> dict[str, Post]:
        return {p.id: p for p in self.posts}

    @property
    def username(self) -> str:
        return self.account.username if self.account else ""

    @property
    def account_id(self) -> str:
        return self.account.account_id if self.account else ""

    def wrapper(self, post_id: str) -> TweetWrapper:
        return self.wrappers[self.file_order[post_id]]


class ArchiveCounts(BaseModel):
    """Summary numbers shown after loading."""

    posts: Annotated[int, Field(description="Number of posts")]
    kinds: Annotated[dict[PostKind, int], Field(description="Posts per kind")]
    lang_class: Annotated[dict[LangClass, int], Field(description="Posts per language class")]
    likes: Annotated[int, Field(description="Number of likes")]
    likes_with_text: Annotated[int, Field(description="Likes that carry the liked text")]
    deleted: Annotated[int, Field(description="Posts already deleted")]
    first: Annotated[str | None, Field(description="Oldest post time")]
    last: Annotated[str | None, Field(description="Newest post time")]
