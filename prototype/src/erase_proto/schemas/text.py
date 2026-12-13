from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field


class Lexicon(BaseModel):
    """Word sets the text rules use, normalized the same way as tokens."""

    model_config = ConfigDict(frozen=True)

    arabizi_words: Annotated[frozenset[str], Field(description="Lowercased Arabizi words")]
    stopwords: Annotated[frozenset[str], Field(description="English and Arabic stopwords, lowercased and normalized")]
