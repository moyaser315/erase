"""Files the UI writes or removes: export asks before replacing, an archive without account.js exports without a
selection file, and extracted uploads can be removed."""

import shutil
from collections.abc import Iterator
from pathlib import Path

import pytest
import streamlit as st
from streamlit.testing.v1 import AppTest

from erase_proto.errors import MESSAGES, ErrorCode

APP = Path(__file__).resolve().parents[1] / "src" / "erase_proto" / "ui" / "app.py"
EXPORTED = ["backup.json", "filtered-archive/data/tweets.js", "posts.csv", "selection.json", "threads.md", "tweets.js"]


@pytest.fixture(autouse=True)
def isolated_app(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    monkeypatch.setenv("ERASE_PATHS__CACHE_DIR", str(tmp_path / "cache"))
    monkeypatch.setenv("ERASE_PATHS__WORKSPACE_DIR", str(tmp_path / "workspace"))
    st.cache_resource.clear()
    yield
    st.cache_resource.clear()


def _click(at: AppTest, label: str) -> AppTest:
    for b in at.button:
        if b.label == label:
            return b.click().run()
    raise AssertionError(f"no button {label!r}: {[b.label for b in at.button]}")


def _ok(at: AppTest) -> None:
    assert not at.exception, at.exception
    assert not at.error, [e.value for e in at.error]


def _export_screen(archive: Path, out: Path) -> AppTest:
    at = AppTest.from_file(str(APP), default_timeout=60).run()
    at.text_input(key="archive_input").input(str(archive)).run()
    at.radio(key="embedder_kind").set_value("offline").run()
    at = _click(_click(at, "Load"), "Compute categories")
    at.switch_page("screens/export.py").run()
    _ok(at)
    next(t for t in at.text_input if t.label == "Or write them all to a folder").input(str(out)).run()
    return at


def _written(out: Path) -> list[str]:
    return sorted(str(p.relative_to(out)) for p in out.rglob("*") if p.is_file())


def test_export_asks_before_replacing_files(archive_dir: Path, tmp_path: Path) -> None:
    out = tmp_path / "out"
    at = _click(_export_screen(archive_dir, out), "Write files")
    _ok(at)
    assert _written(out) == EXPORTED
    assert any(s.value.startswith("Wrote 6 files to ") for s in at.success)
    (out / "posts.csv").write_text("old, قديم, 2adim", encoding="utf-8")
    at = _click(at, "Write files")
    _ok(at)
    assert any(w.value.startswith("6 of these files already exist") for w in at.warning)
    assert (out / "posts.csv").read_text(encoding="utf-8") == "old, قديم, 2adim"
    at.button(key="export_overwrite").click().run()
    _ok(at)
    assert (out / "posts.csv").read_text(encoding="utf-8") != "old, قديم, 2adim"
    assert any(s.value.startswith("Wrote 6 files to ") for s in at.success) and not at.warning


def test_an_archive_without_account_exports_without_a_selection(archive_dir: Path, tmp_path: Path) -> None:
    (archive_dir / "data" / "account.js").unlink()
    out = tmp_path / "out"
    at = _export_screen(archive_dir, out)
    assert [i.value for i in at.info] == [MESSAGES[ErrorCode.SELECTION_NO_ACCOUNT]]
    at = _click(at, "Write files")
    _ok(at)
    assert _written(out) == [name for name in EXPORTED if name != "selection.json"]


def test_extracted_uploads_can_be_removed(archive_zip: Path, tmp_path: Path) -> None:
    at = AppTest.from_file(str(APP), default_timeout=60).run()
    at.file_uploader(key="archive_upload").set_value(("archive.zip", archive_zip.read_bytes(), "application/zip"))
    at.run()
    _ok(at)
    uploads = tmp_path / "workspace" / "uploads"
    assert len(list(uploads.iterdir())) == 1
    assert next(b for b in at.button if b.label == "Remove extracted data").disabled
    at.checkbox(key="remove_uploads_0").check().run()
    at = _click(at, "Remove extracted data")
    _ok(at)
    assert [s.value for s in at.success] == ["Removed 1 extracted uploads."]
    assert list(uploads.iterdir()) == []
    # The next removal needs a fresh tick, and the upload still in the widget is not extracted again.
    at.run()
    assert at.checkbox(key="remove_uploads_1").value is False
    assert list(uploads.iterdir()) == []
    shutil.rmtree(uploads)
