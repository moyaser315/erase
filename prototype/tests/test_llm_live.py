"""Live classification with local Ollama on 40 synthetic posts. Opt in with ERASE_LLM_TESTS=1."""

import os
import time
from pathlib import Path

import pytest

from erase_proto.clients.llm.factory import build_llm_client
from erase_proto.config import Settings
from erase_proto.enums.health import HealthStatus
from erase_proto.enums.llm import LabelSource
from erase_proto.enums.post import LangClass
from erase_proto.repositories.resource_repository import ResourceRepository
from erase_proto.schemas.archive import Post
from erase_proto.schemas.categories import Category, Taxonomy
from erase_proto.schemas.llm import NO_TOPIC, NO_TOPIC_DESCRIPTION
from erase_proto.schemas.text import Lexicon
from erase_proto.services.archive_service import ArchiveService
from erase_proto.services.classification_service import ClassificationService
from erase_proto.services.llm_config_service import LlmConfigService
from erase_proto.services.topic_rule_service import TopicRuleService

SYNTHETIC_SMALL = Path(__file__).resolve().parents[2] / "fixtures" / "synthetic" / "small"

pytestmark = pytest.mark.skipif(
    os.environ.get("ERASE_LLM_TESTS") != "1", reason="calls the local Ollama model; set ERASE_LLM_TESTS=1"
)


def test_live_ollama_labels_40_synthetic_posts(settings: Settings, lexicon: Lexicon, tmp_path: Path) -> None:
    archive = ArchiveService.load(SYNTHETIC_SMALL, lexicon, settings.upload)
    rules = TopicRuleService.rules(ResourceRepository.load_no_topic_words(settings.paths.resources_dir))
    # Arabic, English, Arabizi and textless posts in turn, so the rule and the model both get work.
    pools = {lc: [p for p in archive.posts if p.lang_class == lc] for lc in LangClass}
    posts: list[Post] = []
    while len(posts) < 40 and any(pools.values()):
        for lc in (LangClass.ARABIC, LangClass.LATIN, LangClass.ARABIZI, LangClass.NONE):
            if pools[lc] and len(posts) < 40:
                posts.append(pools[lc].pop(0))
    taxonomy = Taxonomy(
        categories=[
            Category(name="AI and coding", description="LLMs, machine learning, programming, bugs and dev tools"),
            Category(name="Football", description="Matches, clubs, players and leagues"),
            Category(name="Faith", description="Prayers, religious reminders and Ramadan"),
            Category(name="University life", description="Exams, lectures, projects and student life"),
            Category(name="Daily life and humor", description="Food, family, jokes, weather and everyday moments"),
            Category(name=NO_TOPIC, description=NO_TOPIC_DESCRIPTION, builtin=True),
        ]
    )
    connection = LlmConfigService.connection("Ollama", "", "", settings.llm, settings.secrets)
    client = build_llm_client(connection, settings.llm)
    assert client.health() == HealthStatus.OK, "start Ollama and pull the preset model"
    started = time.monotonic()
    run = ClassificationService.classify(
        archive, [p.id for p in posts], taxonomy, "AI and software engineering", rules, client, settings.llm, tmp_path
    )
    print(f"\nlive: {run.sent} posts sent in {run.requests} requests, {time.monotonic() - started:.0f}s")
    assert len(run.labels) == 40 and run.unclassified == 0
    names = set(taxonomy.names())
    llm_labels = [label for label in run.labels.values() if label.source == LabelSource.LLM]
    assert llm_labels and all(set(label.categories) <= names for label in llm_labels)
    assert all(label.relevance is not None and label.confidence is not None for label in llm_labels)
    football = [p.id for p in posts if "الماتش" in p.clean_text or "match" in p.clean_text.lower()]
    tech = [p.id for p in posts if any(w in p.clean_text for w in ("LLM", "RAG", "Rust", "tests", "الكود"))]
    hits = [run.labels[pid].primary == "Football" for pid in football] + [
        run.labels[pid].primary == "AI and coding" for pid in tech
    ]
    assert hits and sum(hits) >= 0.7 * len(hits)
