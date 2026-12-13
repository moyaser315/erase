from typing import Annotated

from pydantic import BaseModel, Field

from erase_proto.enums.llm import Relevance
from erase_proto.enums.review import Mark
from erase_proto.schemas.categories import PostLabel, Taxonomy

PROJECT_VERSION = 1


class ReviewState(BaseModel):
    """Review decisions saved in the project file. Field order is the file's key order."""

    archive_path: Annotated[str, Field(description="Archive the review belongs to")] = ""
    account_id: Annotated[str, Field(description="X account id of that archive")] = ""
    embedder: Annotated[str, Field(description="Embedding client name the categories were computed with")] = ""
    k: Annotated[int, Field(description="Number of categories at the cut")]
    centered: Annotated[bool, Field(description="Language centering on; off only for comparison")] = True
    tau: Annotated[float | None, Field(description="Override of scoring.tau")] = None
    delta: Annotated[float | None, Field(description="Override of scoring.delta")] = None
    merges: Annotated[
        dict[int, int], Field(description="Category merges, source to target. Cleared when k or centering changes")
    ] = {}
    renames: Annotated[dict[int, str], Field(description="User names per category")] = {}
    rejected: Annotated[list[int], Field(description="Rejected categories; their posts fall back")] = []
    category_marks: Annotated[dict[int, Mark], Field(description="Mark per category, -1 for no text")] = {}
    post_marks: Annotated[
        dict[str, Mark], Field(description="Mark per post. Wins over category marks and survives a change of k")
    ] = {}
    brand: Annotated[str, Field(description="Description of the account the user wants")] = ""
    llm_preset: Annotated[str, Field(description="AI provider preset name. The key is never saved here")] = ""
    llm_base_url: Annotated[
        str, Field(description="AI provider API root. Ignored for presets that need a key: they use their own")
    ] = ""
    llm_model: Annotated[str, Field(description="AI model name")] = ""
    llm_focus: Annotated[str, Field(description="What the account should be about, for relevance")] = ""
    taxonomy: Annotated[Taxonomy | None, Field(description="AI categories, after the user's edits")] = None
    labels: Annotated[dict[str, PostLabel], Field(description="AI label per post id")] = {}
    llm_category_marks: Annotated[dict[str, Mark], Field(description="Mark per AI category name")] = {}
    relevance_marks: Annotated[
        dict[Relevance, Mark], Field(description="Mark per relevance level; AI category marks win over these")
    ] = {}
    version: Annotated[int, Field(description="Project file format version")] = PROJECT_VERSION

    def belongs_to(self, archive_path: str, account_id: str) -> bool:
        """True when the state was saved for this archive and account. A file without them does not match."""
        return self.archive_path == archive_path and self.account_id == account_id
