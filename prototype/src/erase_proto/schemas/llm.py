from typing import Annotated, Any
from urllib.parse import urlsplit

from pydantic import BaseModel, ConfigDict, Field, SecretStr, model_validator

from erase_proto.enums.health import HealthStatus
from erase_proto.enums.llm import ChatRole, Confidence, ProviderKind, Relevance
from erase_proto.errors import ErrorCode
from erase_proto.schemas.validation import LabelDescription, LabelName

# The built-in category for posts without a real topic. Added by code, never by the model.
NO_TOPIC = "No topic"
NO_TOPIC_DESCRIPTION = (
    "Reactions, laughter, greetings, vague feelings, replies that need the missing conversation, bare link shares"
)


class LlmConnection(BaseModel):
    """Everything a client needs to talk to one provider. The key never leaves memory."""

    model_config = ConfigDict(frozen=True)

    preset: Annotated[str, Field(description="Preset name the connection came from")]
    kind: Annotated[ProviderKind, Field(description="Wire protocol")]
    base_url: Annotated[str, Field(min_length=1, description="API root")]
    model: Annotated[str, Field(min_length=1, description="Model name")]
    api_key: Annotated[SecretStr | None, Field(description="API key, when the provider needs one")] = None
    local: Annotated[bool, Field(description="True when the base URL points at this machine")]
    concurrency: Annotated[int, Field(ge=1, description="Parallel requests allowed")]

    @property
    def host(self) -> str:
        """Host and port, without any user name or password the URL carries."""
        return urlsplit(self.base_url).netloc.rpartition("@")[2] or self.base_url

    @property
    def provider_id(self) -> str:
        """Provider identity for cache keys and the project file: kind and host, no key."""
        return f"{self.kind.value}@{self.host}"


class LlmCheck(BaseModel):
    """Result of testing a connection."""

    status: Annotated[HealthStatus, Field(description="ok when the provider serves the model")]
    error: Annotated[ErrorCode | None, Field(description="Why not, when it does not")] = None
    models: Annotated[list[str], Field(description="Models the provider lists, when the configured one is missing")] = (
        []
    )


class ChatMessage(BaseModel):
    """One turn sent to a chat model."""

    role: Annotated[ChatRole, Field(description="user or assistant")]
    content: Annotated[str, Field(description="Message text")]


class ProviderResponse(BaseModel):
    """Base of provider responses: unknown keys are expected and ignored."""

    model_config = ConfigDict(extra="ignore")


class OllamaMessage(ProviderResponse):
    content: Annotated[str, Field(description="Answer text")] = ""


class OllamaChatResponse(ProviderResponse):
    """POST /api/chat with stream false."""

    message: Annotated[OllamaMessage, Field(description="The answer")]


class OllamaModel(ProviderResponse):
    name: Annotated[str, Field(description="Model name with tag")]


class OllamaTags(ProviderResponse):
    """GET /api/tags."""

    models: Annotated[list[OllamaModel], Field(description="Installed models")] = []


class OpenAiMessage(ProviderResponse):
    content: Annotated[str | None, Field(description="Answer text")] = None


class OpenAiChoice(ProviderResponse):
    message: Annotated[OpenAiMessage, Field(description="The answer")]


class OpenAiChatResponse(ProviderResponse):
    """POST /chat/completions."""

    choices: Annotated[list[OpenAiChoice], Field(min_length=1, description="Answers; the first is used")]


class ModelEntry(ProviderResponse):
    id: Annotated[str, Field(description="Model id")]


class ModelList(ProviderResponse):
    """GET /models (OpenAI-compatible) and GET /v1/models (Anthropic)."""

    data: Annotated[list[ModelEntry], Field(description="Available models")] = []


class AnthropicBlock(ProviderResponse):
    type: Annotated[str, Field(description="Block type such as text or tool_use")]
    input: Annotated[dict[str, Any] | None, Field(description="Tool input, for tool_use blocks")] = None


class AnthropicMessageResponse(ProviderResponse):
    """POST /v1/messages."""

    content: Annotated[list[AnthropicBlock], Field(description="Answer blocks")]


class GroupNameReply(ProviderResponse):
    """The model's name for one discovery group."""

    name: Annotated[
        LabelName,
        Field(
            description="Specific 2 to 5 word English name of the shared topic, plain text. Never a language or platform"
        ),
    ]
    description: Annotated[
        LabelDescription, Field(description="One short English sentence on what the posts are about, plain text")
    ]
    coherent: Annotated[bool, Field(description="true when most of the posts share this one topic")]


class TaxonomyCategoryReply(ProviderResponse):
    """One category the model proposes."""

    name: Annotated[LabelName, Field(description="Plain, short English topic name, 1 to 4 words")]
    description: Annotated[LabelDescription, Field(description="One plain-text line on what belongs here")]
    group_ids: Annotated[list[int], Field(description="Ids of the groups that belong in this category")]


class TaxonomyReply(ProviderResponse):
    """The model's category list. Names must be unique and must not be the built-in one."""

    categories: Annotated[list[TaxonomyCategoryReply], Field(description="The categories")]

    @model_validator(mode="after")
    def _names(self) -> "TaxonomyReply":
        seen: set[str] = set()
        for c in self.categories:
            key = c.name.casefold()
            if key == NO_TOPIC.casefold():
                raise ValueError(f"'{NO_TOPIC}' is added by the app; do not return it")
            if key in seen:
                raise ValueError(f"category name '{c.name}' is used twice")
            seen.add(key)
        return self


class PostLabelReply(ProviderResponse):
    """The model's label for one post. Names and ids are checked by the service, leniently."""

    id: Annotated[int, Field(description="The post's n in the batch")]
    has_topic: Annotated[bool, Field(description="true when the post is about something identifiable")]
    categories: Annotated[list[str], Field(description="1 or 2 category names, best first")]
    relevance: Annotated[Relevance | None, Field(description="Fit with the account's focus")] = None
    confidence: Annotated[Confidence, Field(description="How sure the categories are right")]


class LabelBatchReply(ProviderResponse):
    """The model's labels for one batch."""

    items: Annotated[list[PostLabelReply], Field(description="One item per post")]
