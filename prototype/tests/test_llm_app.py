"""AI settings and the AI categories tab, driven through Streamlit against a local keyword model."""

import json
import shutil
from collections.abc import Iterator
from pathlib import Path

import pytest
import streamlit as st
from llm_server import KeywordModel, serve
from streamlit.testing.v1 import AppTest

from erase_proto.enums.llm import LabelSource
from erase_proto.enums.review import Mark
from erase_proto.schemas.llm import NO_TOPIC

APP = Path(__file__).resolve().parents[1] / "src" / "erase_proto" / "ui" / "app.py"
SYNTHETIC_SMALL = Path(__file__).resolve().parents[2] / "fixtures" / "synthetic" / "small"


@pytest.fixture(autouse=True)
def isolated_app(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    monkeypatch.setenv("ERASE_PATHS__CACHE_DIR", str(tmp_path / "cache"))
    monkeypatch.setenv("ERASE_PATHS__WORKSPACE_DIR", str(tmp_path / "workspace"))
    monkeypatch.setenv("ERASE_LLM__TAXONOMY_MIN", "2")
    monkeypatch.setenv("ERASE_LLM__DISCOVERY_GROUPS", "10")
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


def test_ai_categories_flow(tmp_path: Path) -> None:
    archive = tmp_path / "archive"
    shutil.copytree(SYNTHETIC_SMALL, archive)
    with serve(KeywordModel()) as server:
        at = AppTest.from_file(str(APP), default_timeout=60).run()
        at.text_input(key="archive_input").input(str(archive)).run()
        at.radio(key="embedder_kind").set_value("offline").run()
        at = _click(at, "Load")
        at = _click(at, "Compute categories")
        _ok(at)

        at.switch_page("screens/ai_settings.py").run()
        _ok(at)
        assert any("runs on this machine" in s.value for s in at.success)
        at.text_input(key="llm_base_url_Ollama").input(server.url).run()
        at.text_area[0].input("AI, software engineering and tech careers").run()
        at = _click(at, "Test connection")
        _ok(at)
        assert any(s.value == "Connected. qwen3\\:14b is available." for s in at.success)

        at.switch_page("screens/categories.py").run()
        _ok(at)
        assert any("Runs on this machine" in c.value for c in at.caption)
        at = _click(at, "Discover categories")
        _ok(at)
        review = at.session_state.review
        assert review.taxonomy is not None and review.taxonomy.names()[-1] == NO_TOPIC
        label_button = next(b for b in at.button if b.label.startswith("Label ") and b.label.endswith(" posts"))
        assert label_button.label == "Label 200 posts"
        label_button.click().run()
        _ok(at)
        review = at.session_state.review
        assert len(review.labels) == 200
        assert all(label.source != LabelSource.UNCLASSIFIED for label in review.labels.values())
        assert any(label.relevance is not None for label in review.labels.values())
        assert any("Labeled 200 posts" in s.value for s in at.success)
        assert any(d.value["category"].tolist()[-1] == NO_TOPIC for d in at.dataframe)
        # Labeling again with the same categories and focus comes from the cache.
        requests = len(server.requests)
        at = _click(at, "Label every post again")
        assert any(b.label == "Label 200 posts" for b in at.button)
        next(b for b in at.button if b.label == "Label 200 posts").click().run()
        _ok(at)
        assert len(server.requests) == requests
        assert any("200 from the cache" in s.value or "from the cache, 0 by" in s.value for s in at.success)

        at.radio(key="llm_mk_Football").set_value("delete").run()
        _ok(at)
        football = [pid for pid, label in at.session_state.review.labels.items() if label.primary == "Football"]
        assert football
        at.run()  # the sidebar renders before the page, so it shows a mark from the next run on
        metric = next(m for m in at.sidebar.metric if m.label == "Marked for deletion")
        assert metric.value.startswith(f"{len(football)} / ")

        at.text_input(key="llm_rn_Football").input("Football and الكورة").run()
        at.button(key="llm_rnb_Football").click().run()
        _ok(at)
        review = at.session_state.review
        assert review.llm_category_marks == {"Football and الكورة": Mark.DELETE}
        assert all(review.labels[pid].primary == "Football and الكورة" for pid in football)

        at.button(key="project_save").click().run()
        saved = json.loads(
            (tmp_path / "workspace" / "accounts" / "841716226211205197" / "project.json").read_text(encoding="utf-8")
        )
        assert saved["llm_preset"] == "Ollama" and saved["llm_base_url"] == server.url
        assert saved["taxonomy"]["categories"][-1]["name"] == NO_TOPIC and len(saved["labels"]) == 200
        assert "api_key" not in json.dumps(saved)
        at.button(key="project_load").click().run()
        _ok(at)
        assert at.session_state.review.llm_category_marks == {"Football and الكورة": Mark.DELETE}


def test_cloud_run_needs_consent(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("ERASE_LLM__API_KEY", "sk-test")
    archive = tmp_path / "archive"
    shutil.copytree(SYNTHETIC_SMALL, archive)
    at = AppTest.from_file(str(APP), default_timeout=60).run()
    at.text_input(key="archive_input").input(str(archive)).run()
    at.radio(key="embedder_kind").set_value("offline").run()
    at = _click(at, "Load")
    at = _click(at, "Compute categories")
    at.switch_page("screens/ai_settings.py").run()
    at.selectbox(key="llm_preset").set_value("OpenRouter").run()
    at.text_input(key="llm_model_OpenRouter").input("some/model").run()
    _ok(at)
    assert any("cloud service" in w.value for w in at.warning)
    assert any("ERASE_LLM__API_KEY is set" in i.value for i in at.info)
    at.switch_page("screens/categories.py").run()
    _ok(at)
    assert any("Sends to openrouter\\.ai" in w.value for w in at.warning)
    discover = next(b for b in at.button if b.label == "Discover categories")
    assert discover.disabled
    at.checkbox(key="consent_discover_0").check().run()
    assert not next(b for b in at.button if b.label == "Discover categories").disabled
