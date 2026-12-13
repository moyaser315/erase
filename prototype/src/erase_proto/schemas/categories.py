import hashlib
import json
import re
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field

from erase_proto.enums.llm import Confidence, LabelSource, Relevance
from erase_proto.enums.post import PostKind
from erase_proto.errors import ErrorCode
from erase_proto.schemas.validation import LabelDescription, LabelName


class TopicRules(BaseModel):
    """Compiled no-topic rules: laughter tokens and bare-share words."""

    model_config = ConfigDict(frozen=True, arbitrary_types_allowed=True)

    laughter: Annotated[re.Pattern[str], Field(description="Matches a whole token that is only laughter")]
    share_words: Annotated[frozenset[str], Field(description="Words that alone, with links, make a bare share")]


class DiscoveryGroup(BaseModel):
    """One Ward group of posts with a topic, with the texts sent for naming."""

    id: Annotated[int, Field(description="Group id, 0 is the largest")]
    post_ids: Annotated[list[str], Field(description="Every post in the group")]
    samples: Annotated[list[str], Field(description="Texts nearest the centroid, cut to sample_chars")]


class NamedGroup(BaseModel):
    """A discovery group with the model's name for it."""

    id: Annotated[int, Field(description="Group id")]
    size: Annotated[int, Field(description="Posts in the group")]
    name: Annotated[LabelName, Field(description="English topic name")]
    description: Annotated[LabelDescription, Field(description="One sentence")]
    coherent: Annotated[bool, Field(description="False when the model saw no shared topic")]


class Category(BaseModel):
    """One category of the taxonomy."""

    name: Annotated[LabelName, Field(description="Unique English name")]
    description: Annotated[LabelDescription, Field(description="One line on what belongs here")]
    group_ids: Annotated[list[int], Field(description="Discovery groups it came from")] = []
    builtin: Annotated[bool, Field(description="True for the app's own No topic category")] = False


class Taxonomy(BaseModel):
    """The category list posts are classified into, and where it came from."""

    categories: Annotated[list[Category], Field(description="Categories, the built-in No topic last")]
    groups: Annotated[list[NamedGroup], Field(description="The named discovery groups")] = []
    provider: Annotated[str, Field(description="Provider id that built it (kind@host)")] = ""
    model: Annotated[str, Field(description="Model that built it")] = ""

    def names(self) -> list[str]:
        return [c.name for c in self.categories]

    def fingerprint(self) -> str:
        """Hash of the names and descriptions: a change means earlier labels used other categories."""
        payload = json.dumps([[c.name, c.description] for c in self.categories], ensure_ascii=False)
        return hashlib.sha256(payload.encode("utf-8")).hexdigest()[:16]

    def get(self, name: str) -> Category | None:
        return next((c for c in self.categories if c.name == name), None)


class PostItem(BaseModel):
    """A post as a classification request sends it: one element of the batch's JSON array, without its number."""

    model_config = ConfigDict(frozen=True)

    kind: Annotated[PostKind, Field(description="post, reply or repost")]
    text: Annotated[str, Field(description="Clean text on one line, cut to llm.post_chars")]
    context: Annotated[
        str | None, Field(description="The user's own earlier post a self-reply answers, cut to llm.context_chars")
    ] = None


class PostLabel(BaseModel):
    """A post's categories and flags, from a rule or the model."""

    categories: Annotated[list[str], Field(description="1 or 2 category names, best first; empty when unclassified")]
    has_topic: Annotated[bool, Field(description="False for posts without a real topic")]
    relevance: Annotated[Relevance | None, Field(description="Fit with the focus, when a focus was set")] = None
    confidence: Annotated[Confidence | None, Field(description="Model confidence; None for rule labels")] = None
    source: Annotated[LabelSource, Field(description="rule, llm or unclassified")]
    error: Annotated[ErrorCode | None, Field(description="Why a post is unclassified")] = None

    @property
    def primary(self) -> str | None:
        return self.categories[0] if self.categories else None


class CachedLabel(BaseModel):
    """One line of the classification cache."""

    key: Annotated[str, Field(description="Hash of provider, model, prompt version, taxonomy, focus and post text")]
    label: Annotated[PostLabel, Field(description="The model's label")]


class BatchOutcome(BaseModel):
    """What one classification request returned."""

    labels: Annotated[dict[str, PostLabel], Field(description="Labels by request key; texts left out are missing")]
    error: Annotated[ErrorCode | None, Field(description="Why the whole batch failed, when it did")] = None


class ClassificationRun(BaseModel):
    """Labels from one classification run and what it cost in requests."""

    labels: Annotated[dict[str, PostLabel], Field(description="Label per post id")]
    rule: Annotated[int, Field(description="Posts the no-topic rule labeled")] = 0
    cached: Annotated[int, Field(description="Posts answered from the cache")] = 0
    sent: Annotated[int, Field(description="Posts the model labeled or was asked to; a shared text is sent once")] = 0
    requests: Annotated[int, Field(description="Classification requests made")] = 0
    unclassified: Annotated[int, Field(description="Posts left without a label")] = 0
    seconds: Annotated[float, Field(description="Wall time")] = 0.0


class LlmPrices(BaseModel):
    """Optional prices the user enters for a cost estimate."""

    model_config = ConfigDict(extra="forbid")

    input_usd_per_mtok: Annotated[float | None, Field(ge=0, description="USD per million input tokens")] = None
    output_usd_per_mtok: Annotated[float | None, Field(ge=0, description="USD per million output tokens")] = None


class LlmEstimate(BaseModel):
    """What a run will send and roughly cost, shown before it starts."""

    host: Annotated[str, Field(description="Where the text goes")]
    local: Annotated[bool, Field(description="True when the provider runs on this machine")]
    requests: Annotated[int, Field(description="Requests, before retries")]
    posts: Annotated[int, Field(description="Posts whose text is sent")]
    characters: Annotated[int, Field(description="Characters of post text sent")]
    input_tokens: Annotated[int, Field(description="Estimated input tokens, prompts included")]
    output_tokens: Annotated[int, Field(description="Estimated output tokens")]
    cost_usd: Annotated[float | None, Field(description="Estimated cost, when both prices are given")] = None


class CategorySummary(BaseModel):
    """One category's numbers for the review screen."""

    name: Annotated[str, Field(description="Category name")]
    description: Annotated[str, Field(description="One line")]
    builtin: Annotated[bool, Field(description="True for No topic")]
    count: Annotated[int, Field(description="Posts with this primary category")]
    share: Annotated[float, Field(description="count over all labeled posts, 0 to 1")]
    relevance: Annotated[dict[Relevance, int], Field(description="Posts per relevance level")]
    low_confidence: Annotated[int, Field(description="Posts the model was unsure about")]
    sample_ids: Annotated[list[str], Field(description="Post ids to show, confident ones first")]
