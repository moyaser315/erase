import re
from typing import Annotated, Any

from pydantic import BaseModel, Field, TypeAdapter, ValidationError, ValidationInfo, model_validator

from erase_proto.enums.llm import Relevance
from erase_proto.enums.review import Mark
from erase_proto.schemas.categories import PostLabel, Taxonomy
from erase_proto.schemas.validation import LabelName, XId

PROJECT_VERSION = 2
MAX_PROJECT_BYTES = 256 * 1024 * 1024

# Format limits shared with the TypeScript core (contracts, project file version 2).
_MAX_ID = 999_999_999
_MAX_POSTS = 1_000_000
_MAX_CATEGORIES = 200
_MAX_GROUPS = 200
_MAX_REJECTED = 10_000
_MAX_LABEL_CATEGORIES = 2
_MIN_NONZERO_THRESHOLD = 0.0001
_INT_KEY = re.compile(r"^(0|-?[1-9][0-9]{0,8})$")
_INT_KEYED = ("merges", "renames", "category_marks")
_LABEL_NAME: TypeAdapter[str] = TypeAdapter(LabelName)

_Line = r"^[^\x00-\x1f\x7f]*$"
_Count = Annotated[int, Field(strict=True, ge=0, le=100_000_000)]
_Threshold = Annotated[float | None, Field(strict=True, allow_inf_nan=False, ge=0, le=1)]


class ReviewState(BaseModel):
    """Review decisions saved in the project file (version 2). Field order is the file's key order."""

    version: Annotated[int, Field(strict=True, ge=1, le=PROJECT_VERSION, description="Project file format version")] = (
        PROJECT_VERSION
    )
    archive_path: Annotated[str, Field(max_length=4096, pattern=_Line, description="Archive the review belongs to")] = (
        ""
    )
    account_id: Annotated[
        str, Field(pattern=r"^([0-9]{1,20})?$", description="X account id of that archive, empty when unknown")
    ] = ""
    username: Annotated[
        str, Field(pattern=r"^([A-Za-z0-9_]{1,15})?$", description="X handle of that archive, empty when unknown")
    ] = ""
    fingerprint: Annotated[
        str, Field(pattern=r"^([0-9a-f]{16})?$", description="Hash of the archive's post ids, empty when unknown")
    ] = ""
    post_count: Annotated[_Count, Field(description="Posts in that archive, 0 when unknown")] = 0
    embedder: Annotated[
        str, Field(max_length=100, pattern=_Line, description="Embedding client name the categories were computed with")
    ] = ""
    k: Annotated[int, Field(strict=True, ge=1, le=10_000, description="Number of categories at the cut")]
    centered: Annotated[bool, Field(strict=True, description="Language centering on; off only for comparison")] = True
    tau: Annotated[_Threshold, Field(description="Override of scoring.tau")] = None
    delta: Annotated[_Threshold, Field(description="Override of scoring.delta")] = None
    merges: Annotated[
        dict[int, int],
        Field(
            max_length=_MAX_REJECTED,
            description="Category merges, source to target. Cleared when k or centering changes",
        ),
    ] = {}
    renames: Annotated[dict[int, LabelName], Field(max_length=_MAX_REJECTED, description="User names per category")] = (
        {}
    )
    rejected: Annotated[
        list[int], Field(max_length=_MAX_REJECTED, description="Rejected categories; their posts fall back")
    ] = []
    category_marks: Annotated[
        dict[int, Mark], Field(max_length=_MAX_REJECTED, description="Mark per category, -1 for no text")
    ] = {}
    post_marks: Annotated[
        dict[XId, Mark],
        Field(
            max_length=_MAX_POSTS,
            description="Mark per post. Wins over category marks and survives a change of k",
        ),
    ] = {}
    brand: Annotated[
        str, Field(max_length=2000, pattern=_Line, description="Description of the account the user wants")
    ] = ""
    llm_preset: Annotated[
        str, Field(max_length=100, pattern=_Line, description="AI provider preset name. The key is never saved here")
    ] = ""
    llm_base_url: Annotated[
        str,
        Field(
            max_length=2000,
            pattern=_Line,
            description="AI provider API root. Ignored for presets that need a key: they use their own",
        ),
    ] = ""
    llm_model: Annotated[str, Field(max_length=200, pattern=_Line, description="AI model name")] = ""
    llm_focus: Annotated[
        str, Field(max_length=2000, pattern=_Line, description="What the account should be about, for relevance")
    ] = ""
    taxonomy: Annotated[Taxonomy | None, Field(description="AI categories, after the user's edits")] = None
    labels: Annotated[dict[XId, PostLabel], Field(max_length=_MAX_POSTS, description="AI label per post id")] = {}
    llm_category_marks: Annotated[
        dict[LabelName, Mark], Field(max_length=_MAX_CATEGORIES, description="Mark per AI category name")
    ] = {}
    relevance_marks: Annotated[
        dict[Relevance, Mark], Field(description="Mark per relevance level; AI category marks win over these")
    ] = {}
    created_at: Annotated[
        str, Field(pattern=r"^([0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z)?$", description="UTC, or empty")
    ] = ""
    updated_at: Annotated[
        str, Field(pattern=r"^([0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z)?$", description="UTC, or empty")
    ] = ""

    @model_validator(mode="before")
    @classmethod
    def _upgrade(cls, data: Any, info: ValidationInfo) -> Any:
        """Read version 1 files, from the prototype and from the TypeScript core, as version 2. A file (validated
        with context {"file": True}) must name its version."""
        if not isinstance(data, dict):
            return data
        data = dict(data)
        if info.context and info.context.get("file") and "version" not in data:
            raise ValueError("a project file needs a version")
        if data.get("version") == 1:
            data = _from_core_v1(data) if "archive" in data else {**data, "version": PROJECT_VERSION}
        for name in _INT_KEYED:
            value = data.get(name)
            if isinstance(value, dict) and not all(not isinstance(k, str) or _INT_KEY.match(k) for k in value):
                raise ValueError(f"{name} has a key that is not a plain integer")
        return data

    @model_validator(mode="after")
    def _check(self) -> "ReviewState":
        ids = [*self.merges, *self.merges.values(), *self.renames, *self.category_marks, *self.rejected]
        if any(abs(i) > _MAX_ID for i in ids):
            raise ValueError("category id out of range")
        for threshold in (self.tau, self.delta):
            if threshold is not None and (round(threshold, 6) != threshold or 0 < threshold < _MIN_NONZERO_THRESHOLD):
                raise ValueError("threshold needs at most 6 decimals and no less than 0.0001")
        if self.taxonomy is not None:
            _check_taxonomy(self.taxonomy)
        for label in self.labels.values():
            if len(label.categories) > _MAX_LABEL_CATEGORIES:
                raise ValueError("a label has too many categories")
            label.categories = [_name(c) for c in label.categories]
            if label.error is not None and not label.error.value.startswith("llm_"):
                raise ValueError("a label error must be an AI provider error")
        return self

    def belongs_to(self, archive_path: str, account_id: str) -> bool:
        """True when the state was saved for this archive and account. A file without them does not match."""
        return self.archive_path == archive_path and self.account_id == account_id


def _name(value: str) -> str:
    try:
        return _LABEL_NAME.validate_python(value, strict=True)
    except ValidationError:
        raise ValueError("not a valid category name") from None


def _check_taxonomy(taxonomy: Taxonomy) -> None:
    if len(taxonomy.categories) > _MAX_CATEGORIES or len(taxonomy.groups) > _MAX_GROUPS:
        raise ValueError("taxonomy too large")
    if any(len(c.group_ids) > _MAX_GROUPS or any(abs(g) > _MAX_ID for g in c.group_ids) for c in taxonomy.categories):
        raise ValueError("category group ids out of range")
    if any(g.id < 0 or g.id > _MAX_ID or g.size < 0 or g.size > _MAX_POSTS for g in taxonomy.groups):
        raise ValueError("group out of range")
    if len(taxonomy.provider) > 200 or len(taxonomy.model) > 200:
        raise ValueError("taxonomy provider or model too long")


def _from_core_v1(data: dict[str, Any]) -> dict[str, Any]:
    """A version 1 file from the TypeScript core: archive block, merged groups, names and decisions."""
    archive, merged, brand = data["archive"], data.get("merged", []), data.get("brand")
    if not isinstance(archive, dict) or not isinstance(merged, list) or not all(isinstance(g, list) for g in merged):
        raise ValueError("not a version 1 project file")
    if not all(type(c) is int for g in merged for c in g):
        raise ValueError("not a version 1 project file")
    merges = {c: g[0] for g in merged for c in g[1:]}
    out: dict[str, Any] = {
        "account_id": archive.get("account_id") or "",
        "username": archive.get("username") or "",
        "fingerprint": archive.get("fingerprint", ""),
        "post_count": archive.get("post_count", 0),
        "merges": merges,
        "renames": data.get("names", {}),
        "category_marks": data.get("category_decisions", {}),
        "post_marks": data.get("post_decisions", {}),
        "brand": brand.get("description", "") if isinstance(brand, dict) else "",
    }
    for key in ("k", "tau", "delta", "rejected", "created_at", "updated_at"):
        if key in data:
            out[key] = data[key]
    return out
