import hashlib
import json
import logging
import os
import re
import shutil
import stat
import tempfile
import zipfile
import zlib
from collections.abc import Iterable
from pathlib import Path, PurePosixPath
from typing import IO, Any, BinaryIO

from erase_proto.errors import AppError, ErrorCode
from erase_proto.repositories.private_files import FILE_MODE, PrivateFiles
from erase_proto.schemas.archive import Account, Like, RawArchive, TweetWrapper
from erase_proto.schemas.settings import UploadSettings

logger = logging.getLogger(__name__)

_TWEETS_FILE_RE = re.compile(r"^tweets?(?:-part(\d+))?\.js$")
# The only data files the app reads. Direct messages, IP audit, phone and email files are never read or extracted.
_READ_FILE_RE = re.compile(r"^(?:tweets?(?:-part\d+)?|like|account|deleted-tweets)\.js$")
# What extract_zip and save_upload leave in the uploads folder.
_UPLOAD_ENTRY_RE = re.compile(r"^(?:[0-9a-f]{64}(?:\.partial-\w+)?|upload-\w+\.zip)$")
_DRIVE_RE = re.compile(r"^[A-Za-z]:")
_COPY_CHUNK = 1024 * 1024
# Shapes a hand-edited or corrupt data file can produce while parsing.
_SHAPE_ERRORS = (KeyError, TypeError, ValueError, AttributeError)


class ArchiveRepository:
    """Reads X archive files from a zip or folder, and extracts uploaded zips safely."""

    @staticmethod
    def read(path: Path, upload: UploadSettings) -> RawArchive:
        """Every tweets file in order, plus account, likes and deleted tweets. A missing optional file is empty."""
        with _DataFiles(path, upload) as files:
            tweet_files = _tweet_files(files.names())
            if not tweet_files:
                raise AppError(ErrorCode.ARCHIVE_HAS_NO_TWEETS)
            try:
                wrappers: list[TweetWrapper] = []
                for name in tweet_files:
                    wrappers.extend(_parse_list(files.read(name)))
                return RawArchive(
                    source=path,
                    account=_parse_account(files.read("account.js")),
                    wrappers=wrappers,
                    likes=_parse_likes(files.read("like.js")),
                    deleted_wrappers=_parse_list(files.read("deleted-tweets.js")),
                )
            except _SHAPE_ERRORS as e:
                # The exception text can hold post text, so only its type is logged.
                logger.error(f"An archive data file has an unexpected shape ({type(e).__name__})")
                raise AppError(ErrorCode.ARCHIVE_INVALID) from None

    @staticmethod
    def read_tweet_files(path: Path, upload: UploadSettings) -> dict[str, bytes]:
        """The tweets files (tweets.js, tweets-part1.js, ...) byte for byte, by name."""
        with _DataFiles(path.expanduser(), upload) as files:
            return {name: files.read_bytes(name) for name in _tweet_files(files.names())}

    @staticmethod
    def parse_ytd(content: str) -> Any:
        """`window.YTD.x.partN = [...]`: everything after the first '=' is JSON."""
        _, sep, body = content.partition("=")
        if not sep:
            raise AppError(ErrorCode.ARCHIVE_INVALID)
        try:
            return json.loads(body)
        except ValueError:
            logger.exception("An archive file is not valid JSON after '='")
            raise AppError(ErrorCode.ARCHIVE_INVALID) from None

    @staticmethod
    def save_upload(stream: BinaryIO, folder: Path) -> Path:
        """Copy an uploaded file to a new owner-only temp file in `folder`, an app-owned folder made owner-only."""
        PrivateFiles.ensure_dir(folder)
        with tempfile.NamedTemporaryFile(dir=folder, prefix="upload-", suffix=".zip", delete=False) as tmp:
            shutil.copyfileobj(stream, tmp, _COPY_CHUNK)
        return Path(tmp.name)

    @staticmethod
    def delete_file(path: Path) -> None:
        """Remove a file if it exists."""
        path.unlink(missing_ok=True)

    @staticmethod
    def extract_zip(zip_path: Path, uploads_dir: Path, upload: UploadSettings) -> Path:
        """Extract only the data files the app reads into <uploads_dir>/<sha256 of the zip>/data/ and return that folder.

        An earlier extraction of the same zip is reused, minus any file the app does not read. The whole zip is
        refused when a member has an absolute path, a '..' part or is a symlink, when it has too many members, or
        when the data files are too large. Folders are owner-only, files 0600.
        """
        PrivateFiles.ensure_dir(uploads_dir)
        target = uploads_dir / _sha256(zip_path)
        if (target / "data").is_dir():
            _drop_unread_files(target / "data")
            return target
        if not zipfile.is_zipfile(zip_path):
            raise AppError(ErrorCode.UPLOAD_NOT_A_ZIP)
        with zipfile.ZipFile(zip_path) as zf:
            members = zf.infolist()
            _check_members(members, upload)
            selected = _data_members(members)
            if sum(m.file_size for m in selected) > upload.max_unpacked_bytes:
                raise AppError(ErrorCode.UPLOAD_TOO_LARGE)
            partial = Path(tempfile.mkdtemp(dir=uploads_dir, prefix=f"{target.name}.partial-"))
            try:
                _extract(zf, selected, partial / "data", upload.max_unpacked_bytes)
                partial.rename(target)
            finally:
                shutil.rmtree(partial, ignore_errors=True)
        return target

    @staticmethod
    def remove_extracted(uploads_dir: Path) -> int:
        """Delete every extracted upload and leftover upload temp file in `uploads_dir`; returns how many."""
        if not uploads_dir.is_dir():
            return 0
        removed = 0
        for entry in uploads_dir.iterdir():
            if not _UPLOAD_ENTRY_RE.match(entry.name):
                continue
            if entry.is_dir() and not entry.is_symlink():
                shutil.rmtree(entry)
            else:
                entry.unlink()
            removed += 1
        return removed


class _DataFiles:
    """Lists and reads the data files the app uses, from a zip or a folder, within the upload byte caps."""

    def __init__(self, path: Path, upload: UploadSettings) -> None:
        self._zip: zipfile.ZipFile | None = None
        self._files: dict[str, str] = {}  # basename -> member name or file path
        self._left = upload.max_unpacked_bytes
        if path.is_file() and zipfile.is_zipfile(path):
            self._zip = zipfile.ZipFile(path)
            declared = self._open_zip(self._zip, upload)
        elif path.is_dir():
            declared = self._open_folder(path.resolve())
        else:
            raise AppError(ErrorCode.ARCHIVE_NOT_FOUND)
        if declared > self._left:
            self.close()
            raise AppError(ErrorCode.ARCHIVE_TOO_LARGE)

    def _open_zip(self, zf: zipfile.ZipFile, upload: UploadSettings) -> int:
        members = zf.infolist()
        if len(members) > upload.max_members:
            self.close()
            raise AppError(ErrorCode.UPLOAD_TOO_MANY_MEMBERS)
        declared = 0
        for member in _data_members(members):
            name = PurePosixPath(member.filename).name
            if name not in self._files:
                self._files[name] = member.filename
                declared += member.file_size
        return declared

    def _open_folder(self, root: Path) -> int:
        data = root / "data"
        if data.is_symlink():
            raise AppError(ErrorCode.ARCHIVE_UNSAFE_FILE)
        folder = data if data.is_dir() else root
        declared = 0
        for f in sorted(folder.iterdir()):
            if not _READ_FILE_RE.match(f.name):
                continue
            st = f.lstat()
            # Symlinks, devices, pipes and folders are refused, so a read never leaves the folder or never ends.
            if not stat.S_ISREG(st.st_mode):
                raise AppError(ErrorCode.ARCHIVE_UNSAFE_FILE)
            self._files[f.name] = str(f)
            declared += st.st_size
        return declared

    def __enter__(self) -> "_DataFiles":
        return self

    def __exit__(self, *exc: object) -> None:
        self.close()

    def close(self) -> None:
        if self._zip is not None:
            self._zip.close()

    def names(self) -> list[str]:
        return list(self._files)

    def read_bytes(self, basename: str) -> bytes:
        target = self._files[basename]
        if self._zip is None:
            return self._read_file(target)
        try:
            with self._zip.open(target) as src:
                return self._take(src)
        except (zipfile.BadZipFile, zlib.error, EOFError):
            logger.exception(f"{basename} could not be read from the zip")
            raise AppError(ErrorCode.ARCHIVE_INVALID) from None

    def _read_file(self, target: str) -> bytes:
        try:
            fd = os.open(target, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        except OSError:
            logger.exception("An archive data file could not be opened")
            raise AppError(ErrorCode.ARCHIVE_UNSAFE_FILE) from None
        with os.fdopen(fd, "rb") as src:
            if not stat.S_ISREG(os.fstat(src.fileno()).st_mode):
                raise AppError(ErrorCode.ARCHIVE_UNSAFE_FILE)
            return self._take(src)

    def _take(self, src: IO[bytes]) -> bytes:
        """Read to the end, refusing as soon as the total read from this archive passes the cap."""
        out = bytearray()
        while chunk := src.read(min(_COPY_CHUNK, self._left - len(out) + 1)):
            out += chunk
            if len(out) > self._left:
                raise AppError(ErrorCode.ARCHIVE_TOO_LARGE)
        self._left -= len(out)
        return bytes(out)

    def read(self, basename: str) -> str | None:
        if basename not in self._files:
            return None
        raw = self.read_bytes(basename)
        try:
            return raw.decode("utf-8-sig")
        except UnicodeDecodeError:
            logger.exception(f"{basename} is not UTF-8")
            raise AppError(ErrorCode.ARCHIVE_INVALID) from None


def _data_members(members: Iterable[zipfile.ZipInfo]) -> list[zipfile.ZipInfo]:
    """Members named <anything>/data/<file the app reads>, in zip order."""
    out = []
    for m in members:
        p = PurePosixPath(m.filename)
        if len(p.parts) >= 2 and p.parts[-2] == "data" and _READ_FILE_RE.match(p.name) and not m.is_dir():
            out.append(m)
    return out


def _drop_unread_files(data_dir: Path) -> None:
    """Remove files an older extraction kept that the app never reads."""
    for f in data_dir.iterdir():
        if not _READ_FILE_RE.match(f.name) and not f.is_dir():
            f.unlink()


def _tweet_files(names: list[str]) -> list[str]:
    found = []
    for name in names:
        m = _TWEETS_FILE_RE.match(name)
        if m:
            found.append((int(m.group(1) or 0), name))
    return [name for _, name in sorted(found)]


def _parse_list(content: str | None) -> list[Any]:
    if content is None:
        return []
    items = ArchiveRepository.parse_ytd(content)
    if not isinstance(items, list):
        raise AppError(ErrorCode.ARCHIVE_INVALID)
    return items


def _parse_account(content: str | None) -> Account | None:
    items = _parse_list(content)
    if not items:
        return None
    acc = items[0].get("account", {})
    # The email field is deliberately never read.
    return Account(
        account_id=str(acc.get("accountId", "")),
        username=acc.get("username", ""),
        display_name=acc.get("accountDisplayName"),
        created_at=acc.get("createdAt"),
    )


def _parse_likes(content: str | None) -> list[Like]:
    likes = []
    for item in _parse_list(content):
        like = item.get("like", {})
        likes.append(
            Like(
                tweet_id=str(like.get("tweetId", "")),
                full_text=like.get("fullText"),
                expanded_url=like.get("expandedUrl"),
            )
        )
    return likes


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as f:
        while chunk := f.read(_COPY_CHUNK):
            digest.update(chunk)
    return digest.hexdigest()


def _check_members(members: list[zipfile.ZipInfo], upload: UploadSettings) -> None:
    if len(members) > upload.max_members:
        raise AppError(ErrorCode.UPLOAD_TOO_MANY_MEMBERS)
    for m in members:
        name = m.filename.replace("\\", "/")
        if name.startswith("/") or _DRIVE_RE.match(name) or ".." in PurePosixPath(name).parts:
            raise AppError(ErrorCode.UPLOAD_UNSAFE_PATH)
        if stat.S_ISLNK(m.external_attr >> 16):
            raise AppError(ErrorCode.UPLOAD_SYMLINK)


def _extract(zf: zipfile.ZipFile, members: list[zipfile.ZipInfo], data_dir: Path, max_bytes: int) -> None:
    """Write each member as data_dir/<basename>; the first of two same names wins, like reading the zip directly."""
    data_dir.mkdir(mode=0o700)
    written = 0
    for m in members:
        out = data_dir / PurePosixPath(m.filename).name
        if out.exists():
            continue
        fd = os.open(out, os.O_WRONLY | os.O_CREAT | os.O_EXCL, FILE_MODE)
        with zf.open(m) as src, os.fdopen(fd, "wb") as dst:
            # The declared sizes were checked; count real bytes too, since a zip can lie about them.
            while chunk := src.read(_COPY_CHUNK):
                written += len(chunk)
                if written > max_bytes:
                    raise AppError(ErrorCode.UPLOAD_TOO_LARGE)
                dst.write(chunk)
