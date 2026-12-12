from typing import Annotated

from pydantic import BaseModel, Field

from erase_proto.enums.post import PostKind
from erase_proto.schemas.archive import TweetWrapper
from erase_proto.schemas.validation import XId


class SelectionItem(BaseModel):
    """One post to delete."""

    id: Annotated[XId, Field(description="Post id")]
    kind: Annotated[PostKind, Field(description="post, reply or repost")]
    repost_of_handle: Annotated[str | None, Field(description="Original author of a repost")]


class Selection(BaseModel):
    """Selection file for the deleter (contracts section 8)."""

    version: Annotated[int, Field(description="Format version")] = 1
    account_id: Annotated[XId, Field(description="Archive owner id")]
    username: Annotated[str, Field(description="Archive owner handle")]
    generated_at: Annotated[str, Field(description="UTC creation time")]
    items: Annotated[list[SelectionItem], Field(description="Posts in original file order")]


class BackupAccount(BaseModel):
    """The owner in a backup. Never the email."""

    account_id: Annotated[str, Field(description="X account id")]
    username: Annotated[str, Field(description="Handle")]
    display_name: Annotated[str | None, Field(description="Display name")]


class Backup(BaseModel):
    """Full JSON backup of posts before deletion."""

    version: Annotated[int, Field(description="Format version")] = 1
    generated_at: Annotated[str, Field(description="UTC creation time")]
    account: Annotated[BackupAccount | None, Field(description="The owner, when known")]
    tweets: Annotated[list[TweetWrapper], Field(description="Original tweet wrappers in file order")]
