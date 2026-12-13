from enum import Enum


class ProviderKind(str, Enum):
    """The wire protocol an LLM provider speaks."""

    OLLAMA = "ollama"
    OPENAI_COMPATIBLE = "openai_compatible"
    ANTHROPIC = "anthropic"


class ChatRole(str, Enum):
    """Who wrote a chat message. The system prompt is passed separately."""

    USER = "user"
    ASSISTANT = "assistant"


class Relevance(str, Enum):
    """How a post relates to the user's focus."""

    KEEP = "keep"
    BORDERLINE = "borderline"
    OFF_TOPIC = "off_topic"


class Confidence(str, Enum):
    """How sure the model is about a post's categories."""

    HIGH = "high"
    MEDIUM = "medium"
    LOW = "low"


class LabelSource(str, Enum):
    """Where a post's label came from."""

    RULE = "rule"
    LLM = "llm"
    UNCLASSIFIED = "unclassified"
