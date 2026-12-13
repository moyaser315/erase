"""The rule-based no-topic check, on Arabic, Arabizi, mixed and English text."""

from pathlib import Path

import pytest

from erase_proto.config import Settings
from erase_proto.enums.post import PostKind
from erase_proto.repositories.resource_repository import ResourceRepository
from erase_proto.schemas.categories import TopicRules
from erase_proto.schemas.text import Lexicon
from erase_proto.services.archive_service import ArchiveService
from erase_proto.services.text_service import TextService
from erase_proto.services.topic_rule_service import TopicRuleService

SYNTHETIC_SMALL = Path(__file__).resolve().parents[2] / "fixtures" / "synthetic" / "small"


@pytest.fixture(scope="module")
def rules() -> TopicRules:
    return TopicRuleService.rules(ResourceRepository.load_no_topic_words(Settings().paths.resources_dir))


@pytest.mark.parametrize(
    "text",
    [
        "ههههههههه",
        "هههههه 😂😂😂",
        "هههـــههه",
        "خخخخخخ",
        "لووول",
        "hhhhhhh",
        "hahahaha",
        "LOOOL",
        "lmaooo",
        "xD",
        "ههههه lol 😂",
        "@ahmed_dev @sara",
        "#LLM #الذكاء_الاصطناعي",
        "via @YouTube",
        "عبر @YouTube",
        "🔥🔥🔥",
        "!!! ؟؟",
        "2-2",
        "",
    ],
)
def test_no_topic(rules: TopicRules, text: str) -> None:
    assert TopicRuleService.text_has_topic(text, rules) is False


@pytest.mark.parametrize(
    "text",
    [
        "الأهلي كسب الماتش النهارده",
        "mesh mosade2 en WebAssembly sahl keda",
        "Small models + good retrieval beat big models",
        "هههههه الماتش ده كان تحفة",
        "lol this bug took me all day",
        "Great talk on RAG via @YouTube",
        "ok",
        "شغال على فيتشر جديدة في RAG pipeline",
    ],
)
def test_may_have_topic(rules: TopicRules, text: str) -> None:
    assert TopicRuleService.text_has_topic(text, rules) is True


def test_reply_mentions_and_repost_prefix_are_cleaned_first(rules: TopicRules, lexicon: Lexicon) -> None:
    reply = TextService.clean_text("@sherif_eg @omar هههههههه", PostKind.REPLY)
    repost = TextService.clean_text("RT @youssef_fc874: الدوري ده هيتحسم في آخر ماتش", PostKind.REPOST)
    assert TopicRuleService.text_has_topic(reply, rules) is False
    assert TopicRuleService.text_has_topic(repost, rules) is True


def test_synthetic_archive_has_rule_no_topic_posts(rules: TopicRules, lexicon: Lexicon, settings: Settings) -> None:
    archive = ArchiveService.load(SYNTHETIC_SMALL, lexicon, settings.upload)
    no_topic = [p for p in archive.posts if not TopicRuleService.has_topic(p, rules)]
    assert 0 < len(no_topic) < len(archive.posts) // 2
    assert TopicRuleService.no_topic_label().categories == ["No topic"]
