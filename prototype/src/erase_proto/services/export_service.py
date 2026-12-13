import csv
import io
import json
import re
from collections.abc import Collection, Mapping
from datetime import UTC, datetime

from pydantic_core import to_jsonable_python

from erase_proto.enums.post import PostKind
from erase_proto.schemas.archive import Archive, Post
from erase_proto.schemas.export import Backup, BackupAccount, Selection, SelectionItem
from erase_proto.services.text_service import TextService

FILTERED_PREFIX = "window.YTD.tweets.part0 = "
CSV_COLUMNS = ("id", "created_at", "kind", "primary_category", "label", "text", "url", "delete")
# Spreadsheet apps run a cell as a formula when its first non-space character is one of these.
_CSV_FORMULA_RE = re.compile(r"^[^\S\t\r]*[=+\-@\t\r]")
# Markdown: characters escaped anywhere, and block markers escaped at the start of a line.
_MD_INLINE_RE = re.compile(r"([\\`*_\[\]<>|~&])")
_MD_LIST_NUMBER_RE = re.compile(r"^(\d+)([.)])")
_MD_BLOCK_START_RE = re.compile(r"^([#+=-])")


class ExportService:
    """Exports (contracts section 8): filtered archive, selection file, CSV, Markdown threads, backup."""

    @staticmethod
    def now_iso() -> str:
        """Current UTC time, ISO 8601 with Z."""
        return datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")

    @staticmethod
    def dumps(data: object) -> str:
        """Same bytes as JS `JSON.stringify(data, null, 2)`."""
        return json.dumps(to_jsonable_python(data), indent=2, ensure_ascii=False)

    @staticmethod
    def json_file(data: object) -> str:
        """dumps plus a final newline, for JSON files."""
        return ExportService.dumps(data) + "\n"

    @staticmethod
    def filtered_archive(archive: Archive, ids: Collection[str]) -> str:
        """`window.YTD.tweets.part0 = ` + the selected original wrappers, untouched, in file order. No final newline."""
        wanted = set(ids)
        selected = [w for w in archive.wrappers if w["tweet"]["id_str"] in wanted]
        return FILTERED_PREFIX + ExportService.dumps(selected)

    @staticmethod
    def selection(archive: Archive, ids: Collection[str], generated_at: str | None = None) -> Selection:
        """Selection file for the deleter, items in file order."""
        items = []
        for pid in _in_file_order(archive, ids):
            p = archive.by_id[pid]
            items.append(SelectionItem(id=pid, kind=p.kind, repost_of_handle=p.repost_of_handle))
        return Selection(
            account_id=archive.account_id,
            username=archive.username,
            generated_at=generated_at or ExportService.now_iso(),
            items=items,
        )

    @staticmethod
    def post_url(username: str, post_id: str) -> str:
        """Link to a post on X."""
        return f"https://x.com/{username}/status/{post_id}"

    @staticmethod
    def csv_bytes(
        archive: Archive, primary: Mapping[str, int], labels: Mapping[int, str], delete_ids: Collection[str]
    ) -> bytes:
        """All posts in normalized order. UTF-8 with BOM so Excel shows Arabic."""
        buf = io.StringIO()
        w = csv.writer(buf)
        w.writerow(CSV_COLUMNS)
        delete = set(delete_ids)
        for p in archive.posts:
            cat = primary.get(p.id, -1)
            w.writerow(
                [
                    p.id,
                    p.created_at,
                    p.kind.value,
                    cat,
                    _csv_text(labels.get(cat, "")),
                    _csv_text(p.text),
                    ExportService.post_url(archive.username, p.id) if archive.username else "",
                    "true" if p.id in delete else "false",
                ]
            )
        return ("﻿" + buf.getvalue()).encode("utf-8")

    @staticmethod
    def threads(archive: Archive) -> list[list[Post]]:
        """Self-reply chains (a root and replies to the account's own posts) with at least two posts, oldest first."""
        own = archive.by_id
        children: dict[str, list[str]] = {}
        for p in archive.posts:
            parent = p.reply_to_id
            if parent and parent in own and p.kind != PostKind.REPOST:
                children.setdefault(parent, []).append(p.id)
        out = []
        for p in archive.posts:
            parent = p.reply_to_id
            if parent and parent in own:
                continue  # not a root
            if p.id not in children:
                continue
            chain, stack = [], [p.id]
            while stack:
                pid = stack.pop(0)
                chain.append(own[pid])
                stack = children.get(pid, []) + stack
            out.append(chain)
        return out

    @staticmethod
    def markdown_threads(archive: Archive, keep_ids: Collection[str]) -> str:
        """Markdown of kept threads; deleted posts are left out and a thread under two kept posts is skipped.

        Post text and the username are escaped, so they show as written and never become links, images or HTML.
        """
        keep = set(keep_ids)
        lines = [f"# Threads by @{_md_text(archive.username)}" if archive.username else "# Threads", ""]
        count = 0
        for chain in ExportService.threads(archive):
            kept = [p for p in chain if p.id in keep]
            if len(kept) < 2:
                continue
            count += 1
            root = kept[0]
            lines += [f"## {root.created_at[:10]}", ""]
            if archive.username:
                lines += [f"[Open on X]({ExportService.post_url(archive.username, root.id)})", ""]
            for p in kept:
                lines += [_md_text(TextService.unescape_entities(p.text).strip()), ""]
            lines += ["---", ""]
        if count == 0:
            lines += ["No kept threads.", ""]
        return "\n".join(lines)

    @staticmethod
    def backup(archive: Archive, ids: Collection[str], generated_at: str | None = None) -> Backup:
        """The original tweet wrappers of the given posts plus the account (never the email)."""
        acc = archive.account
        account = (
            BackupAccount(account_id=acc.account_id, username=acc.username, display_name=acc.display_name)
            if acc
            else None
        )
        return Backup(
            generated_at=generated_at or ExportService.now_iso(),
            account=account,
            tweets=[archive.wrapper(pid) for pid in _in_file_order(archive, ids)],
        )


def _csv_text(value: str) -> str:
    """A leading ' keeps a spreadsheet from running the cell as a formula (reposts carry other people's text)."""
    return "'" + value if _CSV_FORMULA_RE.match(value) else value


def _md_text(text: str) -> str:
    """Text that Markdown shows literally: inline syntax and line-start block markers escaped, indentation dropped."""
    lines = []
    for line in _MD_INLINE_RE.sub(r"\\\1", text).split("\n"):
        line = _MD_LIST_NUMBER_RE.sub(r"\1\\\2", line.lstrip(" \t"))
        lines.append(_MD_BLOCK_START_RE.sub(r"\\\1", line))
    return "\n".join(lines)


def _in_file_order(archive: Archive, ids: Collection[str]) -> list[str]:
    wanted = set(ids)
    return [w["tweet"]["id_str"] for w in archive.wrappers if w["tweet"]["id_str"] in wanted]
