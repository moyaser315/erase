import logging
import re
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, BinaryIO

from erase_proto.enums.post import LangClass, PostKind
from erase_proto.errors import AppError, ErrorCode
from erase_proto.repositories.archive_repository import ArchiveRepository
from erase_proto.schemas.archive import Archive, ArchiveCounts, DeletedPost, Post, RawArchive
from erase_proto.schemas.settings import UploadSettings
from erase_proto.schemas.text import Lexicon
from erase_proto.services.text_service import TextService

logger = logging.getLogger(__name__)

CREATED_AT_FORMAT = "%a %b %d %H:%M:%S %z %Y"
_RT_HANDLE_RE = re.compile(r"^RT @([A-Za-z0-9_]+):")


class ArchiveService:
    """Turns X archive files into normalized posts (contracts sections 1 and 2)."""

    @staticmethod
    def load(path: Path, lexicon: Lexicon, upload: UploadSettings) -> Archive:
        """Read an archive zip or folder within the upload byte caps and normalize it."""
        archive = ArchiveService.build(ArchiveRepository.read(path.expanduser(), upload), lexicon)
        logger.info(f"Loaded {len(archive.posts)} posts from an archive")
        return archive

    @staticmethod
    def build(raw: RawArchive, lexicon: Lexicon) -> Archive:
        """Normalize the raw files: posts sorted by time then id, wrappers kept in file order.

        A tweet with a malformed id, reply id, date or field type makes the whole archive ARCHIVE_INVALID.
        """
        try:
            posts = [ArchiveService.normalize_tweet(w["tweet"], lexicon) for w in raw.wrappers]
            deleted = [_deleted_post(w.get("tweet", {}), lexicon) for w in raw.deleted_wrappers]
        except (KeyError, TypeError, ValueError, AttributeError) as e:
            # The exception text can hold post text, so only its type is logged.
            logger.error(f"An archive tweet has an unexpected shape ({type(e).__name__})")
            raise AppError(ErrorCode.ARCHIVE_INVALID) from None
        posts.sort(key=ArchiveService.sort_key)
        deleted.sort(key=ArchiveService.sort_key)
        return Archive(
            source=raw.source,
            account=raw.account,
            posts=posts,
            wrappers=raw.wrappers,
            likes=raw.likes,
            deleted=deleted,
        )

    @staticmethod
    def import_upload(stream: BinaryIO, workspace_dir: Path, upload: UploadSettings) -> Path:
        """Save an uploaded zip to a temp file, extract its data files, delete the temp file. Returns the folder."""
        uploads_dir = _uploads_dir(workspace_dir)
        tmp = ArchiveRepository.save_upload(stream, uploads_dir)
        try:
            return ArchiveRepository.extract_zip(tmp, uploads_dir, upload)
        finally:
            ArchiveRepository.delete_file(tmp)

    @staticmethod
    def remove_uploads(workspace_dir: Path) -> int:
        """Delete the data extracted from every uploaded zip; returns how many extractions were removed."""
        removed = ArchiveRepository.remove_extracted(_uploads_dir(workspace_dir))
        logger.info(f"Removed {removed} extracted uploads")
        return removed

    @staticmethod
    def tweet_kind(tweet: dict[str, Any]) -> PostKind:
        """repost when the text starts with "RT @handle:", reply when it answers a post, else post."""
        if _RT_HANDLE_RE.match(tweet.get("full_text", "")):
            return PostKind.REPOST
        if tweet.get("in_reply_to_status_id_str"):
            return PostKind.REPLY
        return PostKind.POST

    @staticmethod
    def normalize_tweet(tweet: dict[str, Any], lexicon: Lexicon) -> Post:
        """One archive tweet as a normalized post."""
        return Post.model_validate(_post_fields(tweet, lexicon))

    @staticmethod
    def sort_key(post: Post) -> tuple[str, int]:
        return (post.created_at, int(post.id))

    @staticmethod
    def counts(archive: Archive) -> ArchiveCounts:
        """Posts per kind and language class, likes, deleted posts and the time range."""
        kinds = dict.fromkeys(PostKind, 0)
        langs = dict.fromkeys(LangClass, 0)
        for p in archive.posts:
            kinds[p.kind] += 1
            langs[p.lang_class] += 1
        return ArchiveCounts(
            posts=len(archive.posts),
            kinds=kinds,
            lang_class=langs,
            likes=len(archive.likes),
            likes_with_text=sum(1 for like in archive.likes if like.full_text),
            deleted=len(archive.deleted),
            first=archive.posts[0].created_at if archive.posts else None,
            last=archive.posts[-1].created_at if archive.posts else None,
        )


def _uploads_dir(workspace_dir: Path) -> Path:
    return workspace_dir / "uploads"


def _to_iso(created_at: str) -> str:
    dt = datetime.strptime(created_at, CREATED_AT_FORMAT).astimezone(UTC)
    return dt.strftime("%Y-%m-%dT%H:%M:%SZ")


def _to_int(value: Any) -> int:
    if value is None or value == "":
        return 0
    return int(value)


def _post_fields(tweet: dict[str, Any], lexicon: Lexicon) -> dict[str, Any]:
    text = tweet.get("full_text", "")
    kind = ArchiveService.tweet_kind(tweet)
    entities = tweet.get("entities") or {}
    mentions = [m.get("screen_name", "") for m in entities.get("user_mentions") or []]
    repost_of = None
    if kind == PostKind.REPOST:
        m = _RT_HANDLE_RE.match(text)
        repost_of = mentions[0] if mentions else (m.group(1) if m else None)
    clean = TextService.clean_text(text, kind)
    media = (tweet.get("extended_entities") or {}).get("media") or []
    return {
        "id": tweet["id_str"],
        "created_at": _to_iso(tweet["created_at"]),
        "kind": kind,
        "text": text,
        "clean_text": clean,
        "x_lang": tweet.get("lang", "und"),
        "lang_class": TextService.lang_class(clean, lexicon),
        "reply_to_id": tweet.get("in_reply_to_status_id_str") or None,
        "reply_to_handle": tweet.get("in_reply_to_screen_name") or None,
        "repost_of_handle": repost_of,
        "likes": _to_int(tweet.get("favorite_count")),
        "reposts": _to_int(tweet.get("retweet_count")),
        "urls": [u.get("expanded_url") or u.get("url", "") for u in entities.get("urls") or []],
        "mentions": mentions,
        "hashtags": [h.get("text", "") for h in entities.get("hashtags") or []],
        "has_media": len(media) > 0,
    }


def _deleted_post(tweet: dict[str, Any], lexicon: Lexicon) -> DeletedPost:
    return DeletedPost.model_validate({**_post_fields(tweet, lexicon), "deleted_at": tweet.get("deleted_at")})
