import re

from erase_proto.enums.llm import LabelSource
from erase_proto.schemas.archive import Post
from erase_proto.schemas.categories import PostLabel, TopicRules
from erase_proto.schemas.llm import NO_TOPIC
from erase_proto.schemas.resources import NoTopicWords
from erase_proto.services.text_service import TextService

_MENTION_RE = re.compile(r"@[A-Za-z0-9_]+")
_HASHTAG_RE = re.compile(r"#[^\s#]+")


class TopicRuleService:
    """The rule-based no-topic check that runs before the model. It only says false when it is sure."""

    @staticmethod
    def rules(words: NoTopicWords) -> TopicRules:
        """Compile the laughter patterns into one whole-token regex."""
        laughter = re.compile("|".join(f"(?:{p})" for p in words.laughter))
        share = frozenset(TextService.normalize_arabic(w.lower()) for w in words.share_words)
        return TopicRules(laughter=laughter, share_words=share)

    @staticmethod
    def has_topic(post: Post, rules: TopicRules) -> bool:
        """False when the post is only links, mentions, hashtags, emoji, punctuation, digits, laughter or a bare
        share. Everything else may have a topic and goes to the model."""
        return TopicRuleService.text_has_topic(post.clean_text, rules)

    @staticmethod
    def text_has_topic(clean_text: str, rules: TopicRules) -> bool:
        """has_topic for an already cleaned text (URLs, an RT prefix and a reply's leading mentions removed)."""
        text = _HASHTAG_RE.sub(" ", _MENTION_RE.sub(" ", clean_text))
        normalized = TextService.normalize_arabic(text.lower())
        words = [t for t in TextService.raw_tokens(normalized) if any(ch.isalpha() for ch in t)]
        return any(not rules.laughter.fullmatch(w) and w not in rules.share_words for w in words)

    @staticmethod
    def no_topic_label() -> PostLabel:
        """The label a post gets when the rule says it has no topic."""
        return PostLabel(categories=[NO_TOPIC], has_topic=False, source=LabelSource.RULE)
