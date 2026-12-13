import io
import os
import stat
import struct
import tracemalloc
import zipfile
from pathlib import Path

import pytest

from erase_proto.errors import AppError, ErrorCode
from erase_proto.repositories.archive_repository import ArchiveRepository
from erase_proto.schemas.settings import UploadSettings
from erase_proto.schemas.text import Lexicon
from erase_proto.services.archive_service import ArchiveService

FIXTURES = Path(__file__).parent / "fixtures" / "archive_basic"
LIMITS = UploadSettings(max_upload_mb=10, max_members=50, max_unpacked_bytes=1_000_000)


def _zip(path: Path, members: dict[str, bytes], symlinks: dict[str, str] | None = None) -> Path:
    with zipfile.ZipFile(path, "w") as z:
        for name, data in members.items():
            z.writestr(name, data)
        for name, target in (symlinks or {}).items():
            info = zipfile.ZipInfo(name)
            info.external_attr = (stat.S_IFLNK | 0o777) << 16
            z.writestr(info, target)
    return path


# Files an X archive has that the app never reads.
PRIVATE_FILES = (
    "direct-messages.js",
    "direct-message-headers.js",
    "ip-audit.js",
    "phone-number.js",
    "email-address-change.js",
)


def _archive_members(prefix: str) -> dict[str, bytes]:
    members = {f"{prefix}data/{f.name}": f.read_bytes() for f in FIXTURES.glob("*.js")}
    for name in PRIVATE_FILES:
        members[f"{prefix}data/{name}"] = b'window.YTD.private.part0 = ["secret"]'
    members[f"{prefix}data/note-tweet.js"] = b"window.YTD.note_tweet.part0 = []"
    members[f"{prefix}data/tweets_media/1700000000000000005-a.jpg"] = b"\xff\xd8 not a real image"
    members[f"{prefix}data/tweets_media/notes.js"] = b"window.YTD.x.part0 = []"
    members[f"{prefix}Your archive.html"] = b"<html></html>"
    return members


def _code(exc: pytest.ExceptionInfo[AppError]) -> ErrorCode:
    return exc.value.code


def test_extracts_only_the_files_the_app_reads(tmp_path: Path, lexicon: Lexicon) -> None:
    zip_path = _zip(tmp_path / "x.zip", _archive_members(""))
    folder = ArchiveRepository.extract_zip(zip_path, tmp_path / "uploads", LIMITS)
    assert folder.parent == tmp_path / "uploads" and len(folder.name) == 64
    # Fixture files only: no direct messages, IP audit, phone, email or note-tweet files.
    assert sorted(p.name for p in (folder / "data").iterdir()) == sorted(f.name for f in FIXTURES.glob("*.js"))
    assert [p.name for p in folder.iterdir()] == ["data"]  # media and html never extracted
    archive = ArchiveService.load(folder, lexicon, LIMITS)
    assert len(archive.posts) == 9
    assert archive.by_id["1700000000000000002"].text.startswith("الحمد لله")


def test_nested_top_folder(tmp_path: Path, lexicon: Lexicon) -> None:
    zip_path = _zip(tmp_path / "x.zip", _archive_members("twitter-2026-12-01-abc/"))
    folder = ArchiveRepository.extract_zip(zip_path, tmp_path / "uploads", LIMITS)
    assert (
        ArchiveService.load(folder, lexicon, LIMITS).by_id["1700000000000000003"].clean_text == "ana msh 3aref leh keda"
    )


def test_same_zip_reuses_extraction_minus_unread_files(tmp_path: Path) -> None:
    zip_path = _zip(tmp_path / "x.zip", _archive_members(""))
    first = ArchiveRepository.extract_zip(zip_path, tmp_path / "uploads", LIMITS)
    tweets = first / "data" / "tweets.js"
    tweets.write_text("window.YTD.tweets.part0 = [] // kept")
    # An extraction made before only the read files were kept.
    (first / "data" / "direct-messages.js").write_text("window.YTD.direct_messages.part0 = []")
    assert ArchiveRepository.extract_zip(zip_path, tmp_path / "uploads", LIMITS) == first
    assert tweets.read_text().endswith("// kept")
    assert not (first / "data" / "direct-messages.js").exists()
    assert [p.name for p in (tmp_path / "uploads").iterdir()] == [first.name]


def test_extracted_uploads_are_owner_only(tmp_path: Path) -> None:
    folder = ArchiveService.import_upload(
        io.BytesIO(_zip(tmp_path / "x.zip", _archive_members("")).read_bytes()), tmp_path / "ws", LIMITS
    )
    for d in (tmp_path / "ws" / "uploads", folder, folder / "data"):
        assert stat.S_IMODE(d.stat().st_mode) == 0o700
    for f in (folder / "data").iterdir():
        assert stat.S_IMODE(f.stat().st_mode) == 0o600


@pytest.mark.parametrize("name", ["../evil.js", "data/../../evil.js", "/abs/data/tweets.js", "C:/data/tweets.js"])
def test_zip_slip_and_absolute_paths_are_refused(tmp_path: Path, name: str) -> None:
    members = _archive_members("") | {name: b"window.YTD.tweets.part0 = []"}
    zip_path = _zip(tmp_path / "x.zip", members)
    with pytest.raises(AppError) as e:
        ArchiveRepository.extract_zip(zip_path, tmp_path / "uploads", LIMITS)
    assert _code(e) == ErrorCode.UPLOAD_UNSAFE_PATH
    assert not (tmp_path / "evil.js").exists()
    assert not any((tmp_path / "uploads").glob("*/data"))


def test_symlink_member_is_refused(tmp_path: Path) -> None:
    zip_path = _zip(tmp_path / "x.zip", _archive_members(""), symlinks={"data/link.js": "/etc/passwd"})
    with pytest.raises(AppError) as e:
        ArchiveRepository.extract_zip(zip_path, tmp_path / "uploads", LIMITS)
    assert _code(e) == ErrorCode.UPLOAD_SYMLINK


def test_too_many_members(tmp_path: Path) -> None:
    members = _archive_members("") | {f"data/tweets_media/{i}.jpg": b"x" for i in range(60)}
    with pytest.raises(AppError) as e:
        ArchiveRepository.extract_zip(_zip(tmp_path / "x.zip", members), tmp_path / "uploads", LIMITS)
    assert _code(e) == ErrorCode.UPLOAD_TOO_MANY_MEMBERS


def test_size_cap_counts_only_extracted_files(tmp_path: Path) -> None:
    big_media = _archive_members("") | {"data/tweets_media/big.mp4": b"\0" * 2_000_000}
    folder = ArchiveRepository.extract_zip(_zip(tmp_path / "a.zip", big_media), tmp_path / "uploads", LIMITS)
    assert (folder / "data" / "tweets.js").is_file()

    big_data = _archive_members("") | {"data/tweets-part2.js": b"window.YTD.tweets.part2 = []" + b" " * 2_000_000}
    with pytest.raises(AppError) as e:
        ArchiveRepository.extract_zip(_zip(tmp_path / "b.zip", big_data), tmp_path / "uploads", LIMITS)
    assert _code(e) == ErrorCode.UPLOAD_TOO_LARGE
    assert len(list((tmp_path / "uploads").iterdir())) == 1  # no partial folder left behind


def test_not_a_zip(tmp_path: Path) -> None:
    path = tmp_path / "x.zip"
    path.write_bytes(b"not a zip")
    with pytest.raises(AppError) as e:
        ArchiveRepository.extract_zip(path, tmp_path / "uploads", LIMITS)
    assert _code(e) == ErrorCode.UPLOAD_NOT_A_ZIP


def test_import_upload_deletes_the_temp_file(tmp_path: Path, lexicon: Lexicon) -> None:
    data = _zip(tmp_path / "x.zip", _archive_members("archive/")).read_bytes()
    folder = ArchiveService.import_upload(io.BytesIO(data), tmp_path / "ws", LIMITS)
    assert folder.parent == tmp_path / "ws" / "uploads"
    assert [p.name for p in (tmp_path / "ws" / "uploads").iterdir()] == [folder.name]
    assert ArchiveService.load(folder, lexicon, LIMITS).username == "erase_test"

    with pytest.raises(AppError):
        ArchiveService.import_upload(io.BytesIO(b"garbage"), tmp_path / "ws", LIMITS)
    assert [p.name for p in (tmp_path / "ws" / "uploads").iterdir()] == [folder.name]


def test_remove_uploads_deletes_every_extraction_and_nothing_else(tmp_path: Path, lexicon: Lexicon) -> None:
    ws = tmp_path / "ws"
    first = ArchiveService.import_upload(
        io.BytesIO(_zip(tmp_path / "a.zip", _archive_members("")).read_bytes()), ws, LIMITS
    )
    second = ArchiveService.import_upload(
        io.BytesIO(_zip(tmp_path / "b.zip", _archive_members("x/")).read_bytes()), ws, LIMITS
    )
    leftover = ws / "uploads" / "upload-abc123.zip"
    leftover.write_bytes(b"partial upload")
    keep = ws / "uploads" / "notes.txt"
    keep.write_text("not ours")
    assert ArchiveService.remove_uploads(ws) == 3
    assert not first.exists() and not second.exists() and not leftover.exists()
    assert [p.name for p in (ws / "uploads").iterdir()] == ["notes.txt"]
    assert ArchiveService.remove_uploads(ws) == 0
    assert ArchiveService.remove_uploads(tmp_path / "never-used") == 0


def _bomb(path: Path, size: int) -> Path:
    """A small zip whose tweets.js expands to `size` bytes of spaces."""
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        with z.open("x/data/tweets.js", "w", force_zip64=True) as f:
            f.write(b"window.YTD.tweets.part0 = [")
            chunk = b" " * (1 << 20)
            for _ in range(size >> 20):
                f.write(chunk)
            f.write(b"]")
    return path


def test_zip_bomb_by_path_is_refused_without_reading_it(tmp_path: Path, lexicon: Lexicon) -> None:
    bomb = _bomb(tmp_path / "bomb.zip", 64 << 20)
    assert bomb.stat().st_size < 1 << 20
    tracemalloc.start()
    try:
        with pytest.raises(AppError) as e:
            ArchiveService.load(bomb, lexicon, LIMITS)
        _, peak = tracemalloc.get_traced_memory()
    finally:
        tracemalloc.stop()
    assert _code(e) == ErrorCode.ARCHIVE_TOO_LARGE
    assert peak < 4 * LIMITS.max_unpacked_bytes


def test_zip_that_lies_about_its_sizes_is_invalid_not_a_traceback(tmp_path: Path, lexicon: Lexicon) -> None:
    path = _zip(tmp_path / "x.zip", {"data/tweets.js": b"window.YTD.tweets.part0 = [" + b" " * 500_000 + b"]"})
    raw = bytearray(path.read_bytes())
    central = raw.rindex(b"PK\x01\x02")
    struct.pack_into("<I", raw, central + 24, 100)  # declared uncompressed size: 100 bytes
    path.write_bytes(bytes(raw))
    with pytest.raises(AppError) as e:
        ArchiveService.load(path, lexicon, LIMITS)
    assert _code(e) == ErrorCode.ARCHIVE_INVALID


def test_zip_by_path_with_too_many_members(tmp_path: Path, lexicon: Lexicon) -> None:
    members = _archive_members("") | {f"data/tweets_media/{i}.jpg": b"x" for i in range(60)}
    with pytest.raises(AppError) as e:
        ArchiveService.load(_zip(tmp_path / "x.zip", members), lexicon, LIMITS)
    assert _code(e) == ErrorCode.UPLOAD_TOO_MANY_MEMBERS


def test_zip_by_path_reads_only_the_files_the_app_uses(tmp_path: Path, lexicon: Lexicon) -> None:
    # The private files are far over the cap, but they are never read.
    members = _archive_members("") | {"data/direct-messages.js": b"window.YTD.dm.part0 = [" + b" " * 2_000_000 + b"]"}
    archive = ArchiveService.load(_zip(tmp_path / "x.zip", members), lexicon, LIMITS)
    assert archive.by_id["1700000000000000002"].text.startswith("الحمد لله")


@pytest.fixture
def folder_archive(tmp_path: Path) -> Path:
    root = tmp_path / "archive"
    (root / "data").mkdir(parents=True)
    for f in FIXTURES.glob("*.js"):
        (root / "data" / f.name).write_bytes(f.read_bytes())
    return root


def test_folder_symlink_to_dev_zero_is_refused(folder_archive: Path, lexicon: Lexicon) -> None:
    (folder_archive / "data" / "like.js").unlink()
    (folder_archive / "data" / "like.js").symlink_to("/dev/zero")
    with pytest.raises(AppError) as e:
        ArchiveService.load(folder_archive, lexicon, LIMITS)
    assert _code(e) == ErrorCode.ARCHIVE_UNSAFE_FILE


def test_folder_symlink_outside_the_folder_is_refused(folder_archive: Path, tmp_path: Path, lexicon: Lexicon) -> None:
    outside = tmp_path / "elsewhere.js"
    outside.write_bytes((folder_archive / "data" / "tweets.js").read_bytes())
    (folder_archive / "data" / "tweets.js").unlink()
    (folder_archive / "data" / "tweets.js").symlink_to(outside)
    with pytest.raises(AppError) as e:
        ArchiveService.load(folder_archive, lexicon, LIMITS)
    assert _code(e) == ErrorCode.ARCHIVE_UNSAFE_FILE


def test_folder_data_dir_symlink_is_refused(folder_archive: Path, tmp_path: Path, lexicon: Lexicon) -> None:
    linked = tmp_path / "linked"
    linked.mkdir()
    (linked / "data").symlink_to(folder_archive / "data")
    with pytest.raises(AppError) as e:
        ArchiveService.load(linked, lexicon, LIMITS)
    assert _code(e) == ErrorCode.ARCHIVE_UNSAFE_FILE


def test_folder_pipe_is_refused_without_blocking(folder_archive: Path, lexicon: Lexicon) -> None:
    (folder_archive / "data" / "deleted-tweets.js").unlink()
    os.mkfifo(folder_archive / "data" / "deleted-tweets.js")
    with pytest.raises(AppError) as e:
        ArchiveService.load(folder_archive, lexicon, LIMITS)
    assert _code(e) == ErrorCode.ARCHIVE_UNSAFE_FILE


def test_folder_file_over_the_cap_is_refused(folder_archive: Path, lexicon: Lexicon) -> None:
    big = b"window.YTD.tweets.part2 = [" + b" " * 2_000_000 + b"]"
    (folder_archive / "data" / "tweets-part2.js").write_bytes(big)
    with pytest.raises(AppError) as e:
        ArchiveService.load(folder_archive, lexicon, LIMITS)
    assert _code(e) == ErrorCode.ARCHIVE_TOO_LARGE


def test_folder_ignores_files_the_app_does_not_read(folder_archive: Path, lexicon: Lexicon) -> None:
    (folder_archive / "data" / "direct-messages.js").symlink_to("/dev/zero")
    (folder_archive / "data" / "ip-audit.js").write_bytes(b" " * 2_000_000)
    archive = ArchiveService.load(folder_archive, lexicon, LIMITS)
    assert archive.username == "erase_test" and len(archive.posts) == 9
