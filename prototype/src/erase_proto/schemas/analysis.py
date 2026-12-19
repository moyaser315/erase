from typing import Annotated, Any

import numpy as np
from numpy.typing import NDArray
from pydantic import BaseModel, ConfigDict, Field

from erase_proto.schemas.archive import Archive, Post

FloatMatrix = NDArray[np.float64]
Float32Matrix = NDArray[np.float32]
AnyFloatMatrix = NDArray[np.floating[Any]]
FloatVector = NDArray[np.float64]
IntVector = NDArray[np.int64]
# [category id, similarity] pairs for one post, best first.
PostScores = list[tuple[int, float]]

GLOBAL_MEAN = "_global"


class Centering(BaseModel):
    """Per-language mean vectors used for centering (contracts section 3b)."""

    model_config = ConfigDict(arbitrary_types_allowed=True)

    means: Annotated[
        dict[str, FloatVector],
        Field(description="Mean per lang_class present, plus _global. A small group holds the global mean"),
    ]
    fallback: Annotated[list[str], Field(description="Groups too small for their own mean")] = []
    sizes: Annotated[dict[str, int], Field(description="Embedded posts per lang_class")] = {}
    min_group: Annotated[int, Field(description="center_min_group used")]

    def mean_for(self, lang_class: str) -> FloatVector:
        return self.means.get(lang_class, self.means[GLOBAL_MEAN])


class CenteringSummary(BaseModel):
    """Centering as written to the golden centering.json."""

    center_min_group: Annotated[int, Field(description="center_min_group used")]
    group_sizes: Annotated[dict[str, int], Field(description="Embedded posts per lang_class, sorted by name")]
    fallback_groups: Annotated[list[str], Field(description="Groups that use the global mean, sorted")]
    means: Annotated[dict[str, list[float]], Field(description="Mean vectors, sorted by name")]


class Analysis(BaseModel):
    """Embeddings, centering and the cluster tree for one archive."""

    model_config = ConfigDict(arbitrary_types_allowed=True)

    archive: Annotated[Archive, Field(description="The analyzed archive")]
    embedder_name: Annotated[str, Field(description="Name of the embedding client used")]
    embedded_ids: Annotated[list[str], Field(description="Ids of embedded posts, in row order")]
    embeddings: Annotated[Float32Matrix, Field(description="Raw model output, one row per embedded post")]
    centering: Annotated[Centering, Field(description="Per-language means")]
    centered: Annotated[FloatMatrix, Field(description="Language-centered, normalized vectors")]
    tree: Annotated[FloatMatrix, Field(description="scipy linkage over the centered vectors of the sample rows")]
    raw_tree: Annotated[
        FloatMatrix | None, Field(description="Linkage over raw vectors, built on first use for comparison")
    ] = None
    sample_rows: Annotated[
        IntVector | None,
        Field(description="Embedded rows the tree was built on, ascending; None when it covers every row"),
    ] = None

    @property
    def n(self) -> int:
        return len(self.embedded_ids)

    def embedded_posts(self) -> list[Post]:
        return [self.archive.by_id[pid] for pid in self.embedded_ids]

    def vectors(self, centered: bool) -> AnyFloatMatrix:
        """Vectors for clustering and scoring. Raw vectors are only for comparison."""
        return self.centered if centered else self.embeddings


class CategoryView(BaseModel):
    """Categories at one cut, after merges, with labels and multi-label scores."""

    model_config = ConfigDict(arbitrary_types_allowed=True)

    k: Annotated[int, Field(description="Number of categories asked for")]
    centered: Annotated[bool, Field(description="True when cut from centered vectors")]
    cut_rows: Annotated[IntVector, Field(description="Category per embedded row, straight from the cut")]
    groups: Annotated[IntVector, Field(description="Category per embedded row after merges")]
    group_ids: Annotated[list[int], Field(description="Categories after merges, ascending")]
    labels: Annotated[dict[int, list[str]], Field(description="Top terms per category")]
    scores: Annotated[list[PostScores], Field(description="Scores per embedded row, after rejections")]
    primary_rows: Annotated[list[int], Field(description="Primary category per embedded row, -1 when none")]
    topics: Annotated[
        dict[int, int], Field(description="Built-in topic index per category after merges; empty without topics")
    ] = {}

    def sizes(self) -> dict[int, int]:
        out = dict.fromkeys(self.group_ids, 0)
        for g in self.groups.tolist():
            out[int(g)] += 1
        return out


class BrandScores(BaseModel):
    """Alignment of every embedded post with the user's description."""

    model_config = ConfigDict(arbitrary_types_allowed=True)

    alignment: Annotated[FloatVector, Field(description="Cosine with the description, per embedded row")]
    percentile: Annotated[FloatVector, Field(description="Percentile rank 0-100 per embedded row")]
