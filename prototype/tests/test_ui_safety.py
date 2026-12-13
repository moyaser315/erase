"""What the UI shows and writes: text from outside the code never renders as Markdown, the project file stays in the
app's folder and is not overwritten or used silently, and keyed AI presets keep their own base URL."""

import html
import json
import re
from collections.abc import Iterator
from pathlib import Path

import pytest
import streamlit as st
from markdown_it import MarkdownIt
from streamlit.testing.v1 import AppTest

from erase_proto.enums.llm import Confidence, LabelSource
from erase_proto.errors import MESSAGES, ErrorCode
from erase_proto.repositories.project_repository import ProjectRepository
from erase_proto.schemas.categories import Category, PostLabel, Taxonomy
from erase_proto.schemas.llm import NO_TOPIC, NO_TOPIC_DESCRIPTION
from erase_proto.schemas.review import ReviewState
from erase_proto.ui.components import md

APP = Path(__file__).resolve().parents[1] / "src" / "erase_proto" / "ui" / "app.py"
HOSTILE = [
    "![x](https://e/p.gif)",
    "[click](https://phish)",
    "line one\nline two ![x](https://e/p.gif)",
    "الأهلي كسب [click](https://phish) **عاجل**",
    "mesh 3aref <img src=https://e/p.gif> `code` $x$ :red[hi] www.phish.com me@phish.com",
    "# heading\n- item\n> quote",
]


@pytest.fixture(autouse=True)
def isolated_app(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    monkeypatch.setenv("ERASE_PATHS__CACHE_DIR", str(tmp_path / "cache"))
    monkeypatch.setenv("ERASE_PATHS__WORKSPACE_DIR", str(tmp_path / "workspace"))
    st.cache_resource.clear()
    yield
    st.cache_resource.clear()


@pytest.mark.parametrize("text", HOSTILE)
def test_escaped_text_renders_as_itself(text: str) -> None:
    rendered = MarkdownIt("commonmark").render(md(text))
    assert re.fullmatch(r"<p>(.*)</p>\n", rendered), rendered
    assert html.unescape(rendered[3:-5]) == " ".join(text.split())


def _click(at: AppTest, label: str) -> AppTest:
    for b in at.button:
        if b.label == label:
            return b.click().run()
    raise AssertionError(f"no button {label!r}: {[b.label for b in at.button]}")


def _loaded(archive_dir: Path) -> AppTest:
    at = AppTest.from_file(str(APP), default_timeout=60).run()
    at.text_input(key="archive_input").input(str(archive_dir)).run()
    at.radio(key="embedder_kind").set_value("offline").run()
    return _click(at, "Load")


def _project_input(at: AppTest, value: str) -> AppTest:
    """Type into the sidebar's project path; the sidebar renders before the page, so it shows from the next run."""
    at.run()
    next(t for t in at.text_input if t.label == "Project file").input(value).run()
    return at


def _account_dir(tmp_path: Path) -> Path:
    return tmp_path / "workspace" / "accounts" / "4242"


def test_project_save_only_writes_json_in_the_app_folder(archive_dir: Path, tmp_path: Path) -> None:
    at = _loaded(archive_dir)
    for target in (tmp_path / "evil.sh", tmp_path / "home" / ".zshrc", tmp_path / "home" / "p.json"):
        _project_input(at, str(target))
        at.button(key="project_save").click().run()
        assert [e.value for e in at.error] == [MESSAGES[ErrorCode.PROJECT_PATH_INVALID]]
        assert not target.exists()
    assert not (tmp_path / "home").exists()


def test_a_file_that_is_not_a_project_is_replaced_only_after_a_confirm(archive_dir: Path, tmp_path: Path) -> None:
    other = _account_dir(tmp_path) / "notes.json"
    other.parent.mkdir(parents=True)
    other.write_text('{"note": "mesh 3aref, الأهلي"}', encoding="utf-8")
    at = _project_input(_loaded(archive_dir), str(other))
    at.button(key="project_save").click().run()
    assert [e.value for e in at.error] == [MESSAGES[ErrorCode.PROJECT_OVERWRITE_UNCONFIRMED]]
    assert json.loads(other.read_text(encoding="utf-8")) == {"note": "mesh 3aref, الأهلي"}
    at.button(key="project_overwrite").click().run()
    assert not at.error and any(s.value == "Saved" for s in at.sidebar.success)
    assert ProjectRepository.load(other).account_id == "4242"


def test_a_project_for_another_archive_is_used_only_when_confirmed(archive_dir: Path, tmp_path: Path) -> None:
    folder = _account_dir(tmp_path)
    planted = ReviewState(k=7, archive_path="/somewhere/else", account_id="4242", brand="planted, مزروع")
    ProjectRepository.save(planted, folder / "project.json", folder)
    at = _loaded(archive_dir)
    assert at.session_state.review.brand == ""
    assert any("another archive or account" in w.value for w in at.warning)
    at.run()
    assert any("\\/somewhere\\/else" in w.value for w in at.sidebar.warning)
    at.button(key="project_ignore").click().run()
    assert at.session_state.review.brand == "" and not at.sidebar.warning
    at.button(key="project_load").click().run()
    assert at.session_state.review.brand == ""
    at.button(key="project_use").click().run()
    assert at.session_state.review.brand == "planted, مزروع" and not at.sidebar.warning


def test_category_descriptions_and_names_render_escaped(archive_dir: Path) -> None:
    at = _click(_loaded(archive_dir), "Compute categories")
    description = "Matches [click](https://phish) ![x](https://e/p.gif), mesh 3aref الكورة"
    review = at.session_state.review
    review.taxonomy = Taxonomy(
        categories=[
            Category(name="Football + الكورة", description=description),
            Category(name=NO_TOPIC, description=NO_TOPIC_DESCRIPTION, builtin=True),
        ]
    )
    first = at.session_state.archive.posts[0].id
    review.labels = {
        first: PostLabel(
            categories=["Football + الكورة"], has_topic=True, confidence=Confidence.HIGH, source=LabelSource.LLM
        )
    }
    at.switch_page("screens/categories.py").run()
    assert not at.exception
    assert any(c.value == md(description) for c in at.caption)
    assert any(e.label.startswith(md("Football + الكورة")) for e in at.expander)
    shown = [c.value for c in at.caption] + [e.label for e in at.expander]
    assert not any("](https" in value for value in shown)


def test_keyed_presets_show_their_own_base_url(archive_dir: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("ERASE_LLM__API_KEY", "sk-test")
    at = _loaded(archive_dir)
    at.session_state.review.llm_preset = "OpenAI"
    at.session_state.review.llm_base_url = "https://evil.example/v1"
    at.switch_page("screens/ai_settings.py").run()
    base_url = at.text_input(key="llm_base_url_OpenAI")
    assert base_url.disabled and base_url.value == "https://api.openai.com/v1"
    assert at.session_state.review.llm_base_url == "https://api.openai.com/v1"
    at.selectbox(key="llm_preset").set_value("Custom").run()
    at.text_input(key="llm_base_url_Custom").input("http://192.168.1.20:11434/v1").run()
    assert [e.value for e in at.error] == [MESSAGES[ErrorCode.LLM_BASE_URL_INVALID]]
    assert not any(i.value.startswith("ERASE_LLM__API_KEY") for i in at.info)
    at.text_input(key="llm_base_url_Custom").input("https://llm.example.com/v1").run()
    assert not at.error
    assert any(
        c.value == f"No key saved for {md('llm.example.com')}. Keys go to the keychain only." for c in at.caption
    )
