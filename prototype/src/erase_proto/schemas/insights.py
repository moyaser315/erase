from typing import Annotated

from pydantic import BaseModel, Field

from erase_proto.enums.post import LangClass


class Era(BaseModel):
    """Consecutive quarters with the same dominant category (contracts section 7)."""

    start: Annotated[str, Field(description="First quarter, like 2021Q1")]
    end: Annotated[str, Field(description="Last quarter")]
    category: Annotated[int, Field(description="Dominant category")]
    share: Annotated[float, Field(description="That category's share of the era's posts, 6 decimals")]


class LanguageMix(BaseModel):
    """Posts per language class in one quarter."""

    quarter: Annotated[str, Field(description="Quarter, like 2021Q1")]
    counts: Annotated[dict[LangClass, int], Field(description="Posts per language class")]


class Rhythm(BaseModel):
    """When the user posts, in UTC."""

    by_hour: Annotated[list[int], Field(description="Posts per hour 0-23")]
    by_weekday: Annotated[list[int], Field(description="Posts per weekday, Monday first")]
    longest_streak_days: Annotated[int, Field(description="Longest run of days with a post")]
    longest_streak_start: Annotated[str | None, Field(description="First day of that run")]


class DriftTerm(BaseModel):
    """Relative frequency of one term in the first and last year."""

    term: Annotated[str, Field(description="Label token")]
    first: Annotated[float, Field(description="Relative frequency in the first year")]
    last: Annotated[float, Field(description="Relative frequency in the last year")]
    change: Annotated[float, Field(description="last - first")]


class VocabularyDrift(BaseModel):
    """Terms rising and falling between the first and last year with posts."""

    first_year: Annotated[int | None, Field(description="First year with posts")]
    last_year: Annotated[int | None, Field(description="Last year with posts")]
    rising: Annotated[list[DriftTerm], Field(description="Biggest increases first")]
    falling: Annotated[list[DriftTerm], Field(description="Biggest decreases first")]


class CategoryShare(BaseModel):
    """Share of posts vs share of likes for one category."""

    category: Annotated[int, Field(description="Category id")]
    posts_share: Annotated[float, Field(description="Share of posts with this primary category")]
    likes_share: Annotated[float, Field(description="Share of likes nearest to this category")]
