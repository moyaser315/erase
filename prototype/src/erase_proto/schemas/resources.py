from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field


class SharedDefaults(BaseModel):
    """resources/defaults.json: algorithm defaults shared with TypeScript. Keys starting with _ are notes."""

    model_config = ConfigDict(extra="forbid", frozen=True, protected_namespaces=())

    model: Annotated[str, Field(description="Embedding model for Python")]
    model_revision: Annotated[str, Field(description="Hugging Face commit of the Python model")]
    model_js: Annotated[str, Field(description="Embedding model for transformers.js")]
    model_js_revision: Annotated[str, Field(description="Hugging Face commit of the transformers.js model")]
    embedding_dim: Annotated[int, Field(description="Embedding dimension")]
    k_default: Annotated[int, Field(description="Number of categories on first load")]
    k_min: Annotated[int, Field(description="Smallest number of categories")]
    k_max: Annotated[int, Field(description="Largest number of categories")]
    tau: Annotated[float, Field(description="Multi-label minimum similarity")]
    delta: Annotated[float, Field(description="Multi-label distance from the best")]
    top_terms: Annotated[int, Field(description="c-TF-IDF terms per category")]
    era_min_posts: Annotated[int, Field(description="Minimum posts in a quarter for eras")]
    center_min_group: Annotated[int, Field(description="Smallest language group with its own mean")]
    cluster_sample_cap: Annotated[
        int, Field(description="Most posts Ward clustering runs on; the rest join by centroid")
    ]


class WordLists(BaseModel):
    """The raw word lists in resources/."""

    model_config = ConfigDict(frozen=True)

    arabizi: Annotated[list[str], Field(description="Common Arabizi words (arabizi.json)")]
    stopwords_en: Annotated[list[str], Field(description="English stopwords (stopwords-en.json)")]
    stopwords_ar: Annotated[list[str], Field(description="Arabic stopwords (stopwords-ar.json)")]


class NoTopicWords(BaseModel):
    """resources/no-topic.json: what the no-topic rule treats as laughter or a bare share."""

    model_config = ConfigDict(frozen=True)

    laughter: Annotated[list[str], Field(description="Regexes matched against one whole token")]
    share_words: Annotated[list[str], Field(description="Words that alone make a bare share")]
