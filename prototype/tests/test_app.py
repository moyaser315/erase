"""Every screen renders without an exception (offline embedder, no download)."""

from collections.abc import Iterator
from pathlib import Path

import pytest
import streamlit as st
from streamlit.testing.v1 import AppTest

APP = Path(__file__).resolve().parents[1] / "src" / "erase_proto" / "ui" / "app.py"
FIXTURES = Path(__file__).parent / "fixtures" / "archive_basic"
SCREENS = ["categories", "swipe", "brand", "recruiter", "eras", "export", "delete"]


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


def _screen(at: AppTest, name: str) -> AppTest:
    at.switch_page(f"screens/{name}.py").run()
    assert not at.exception, (name, at.exception)
    return at


def _loaded(at: AppTest) -> AppTest:
    at.radio(key="embedder_kind").set_value("offline").run()
    at = _click(at, "Load")
    assert not at.exception and not at.error, [e.value for e in at.error]
    at = _click(at, "Compute categories")
    assert not at.exception and not at.error, [e.value for e in at.error]
    return at


def test_all_screens_render(archive_dir: Path) -> None:
    at = AppTest.from_file(str(APP), default_timeout=60).run()
    assert not at.exception
    at.text_input(key="archive_input").input(str(archive_dir)).run()
    at = _loaded(at)
    for name in SCREENS:
        _screen(at, name)

    # Mark the biggest category for deletion, then check the other screens react.
    _screen(at, "categories")
    assert len(at.dataframe) >= 1
    mark_radios = [r for r in at.radio if r.key and r.key.startswith("mk_") and not r.key.endswith("none")]
    mark_radios[0].set_value("delete").run()
    assert not at.exception
    # Centering on by default; turning it off (raw vectors) and running HDBSCAN both render.
    centering = [t for t in at.toggle if t.label == "Language centering" and t.key != "hdb_centered"][0]
    assert centering.value is True
    centering.set_value(False).run()
    assert not at.exception
    at = _click(at, "Run HDBSCAN")
    assert not at.exception
    at.toggle(key="hdb_centered").set_value(True).run()
    assert not at.exception
    [t for t in at.toggle if t.label == "Language centering" and t.key != "hdb_centered"][0].set_value(True).run()
    assert not at.exception
    _screen(at, "brand")
    at.text_area[0].input("rust, compilers, programming, برمجة").run()
    assert not at.exception
    # Switching centering cleared the category marks; mark the biggest category again.
    _screen(at, "categories")
    [r for r in at.radio if r.key and r.key.startswith("mk_") and not r.key.endswith("none")][0].set_value(
        "delete"
    ).run()
    _screen(at, "swipe")
    at.radio[0].set_value("Everything marked delete").run()
    at = _click(at, "Undo last")  # nothing decided yet: a no-op
    at = _click(at, "Keep")
    assert not at.exception
    assert len(at.session_state.review.post_marks) == 1
    at.button(key="project_save").click().run()
    project = archive_dir.parent / "workspace" / "accounts" / "4242" / "project.json"
    assert '"category_marks"' in project.read_text(encoding="utf-8")
    at.button(key="project_load").click().run()
    assert not at.exception and not at.error
    _screen(at, "eras")
    at = _click(at, "Compare with my likes (embeds liked posts)")
    assert not at.exception
    _screen(at, "export")
    assert any("deletion" in m.value for m in at.markdown)
    _screen(at, "delete")
    assert any("To delete:" in m.value for m in at.markdown)
    # The archive folder itself was never written to by rendering.
    assert sorted(p.name for p in (archive_dir / "data").iterdir()) == sorted(p.name for p in FIXTURES.iterdir())


def test_zip_upload_loads_the_archive(archive_zip: Path, tmp_path: Path) -> None:
    at = AppTest.from_file(str(APP), default_timeout=60).run()
    at.file_uploader(key="archive_upload").set_value(("archive.zip", archive_zip.read_bytes(), "application/zip"))
    at.run()
    assert not at.exception and not at.error, [e.value for e in at.error]
    value = at.text_input(key="archive_input").value
    assert value is not None
    folder = Path(value)
    assert folder.parent == tmp_path / "workspace" / "uploads"
    assert sorted(p.name for p in (folder / "data").iterdir()) == sorted(p.name for p in FIXTURES.iterdir())
    at = _loaded(at)
    # Archive text is shown Markdown-escaped.
    assert any(m.value == "@erase\\_test" for m in at.subheader)


def test_bad_upload_shows_the_code_message(tmp_path: Path) -> None:
    at = AppTest.from_file(str(APP), default_timeout=60).run()
    at.file_uploader(key="archive_upload").set_value(("archive.zip", b"not a zip", "application/zip"))
    at.run()
    assert [e.value for e in at.error] == ["The uploaded file is not a zip."]
