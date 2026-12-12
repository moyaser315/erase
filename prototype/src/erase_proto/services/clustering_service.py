from collections.abc import Sequence
from typing import Any

import numpy as np
from numpy.typing import NDArray
from scipy.cluster.hierarchy import fcluster, linkage

from erase_proto.schemas.analysis import AnyFloatMatrix, FloatMatrix, IntVector

# Any integer labels: lists, or numpy arrays of any int width (scipy returns int32).
Labels = Sequence[Any] | NDArray[Any]

NO_TEXT = -1


class ClusteringService:
    """Ward agglomerative clustering (contracts section 4), plus HDBSCAN for comparison."""

    @staticmethod
    def build_linkage(embeddings: AnyFloatMatrix) -> FloatMatrix:
        """Ward tree over Euclidean distance. Rows: [a, b, height, size]."""
        if len(embeddings) < 2:
            return np.zeros((0, 4))
        return linkage(np.asarray(embeddings, dtype=np.float64), method="ward")

    @staticmethod
    def renumber(labels: Labels) -> IntVector:
        """Relabel to 0..k-1 by size descending; ties go to the cluster with the smallest row index."""
        values = np.asarray(labels).tolist()
        groups: dict[int, list[int]] = {}
        for i, lab in enumerate(values):
            groups.setdefault(lab, []).append(i)
        order = sorted(groups, key=lambda lab: (-len(groups[lab]), groups[lab][0]))
        mapping = {lab: new for new, lab in enumerate(order)}
        return np.array([mapping[lab] for lab in values], dtype=np.int64)

    @staticmethod
    def cut(tree: FloatMatrix, n: int, k: int) -> IntVector:
        """Category per embedded row: fcluster(Z, k, "maxclust"), then renumbered."""
        if n == 0:
            return np.zeros(0, dtype=np.int64)
        if n == 1:
            return np.zeros(1, dtype=np.int64)
        k = max(1, min(int(k), n))
        return ClusteringService.renumber(fcluster(tree, k, criterion="maxclust"))

    @staticmethod
    def assign_all(post_ids: Sequence[str], embedded_ids: Sequence[str], rows: Sequence[int]) -> dict[str, int]:
        """{post_id: category} for every post; posts that weren't embedded get -1."""
        by_id = dict(zip(embedded_ids, (int(r) for r in rows), strict=True))
        return {pid: by_id.get(pid, NO_TEXT) for pid in post_ids}

    @staticmethod
    def linkage_rows(tree: FloatMatrix) -> list[list[Any]]:
        """The tree as JSON rows [a, b, height, size] (ints where scipy stores floats)."""
        return [[int(a), int(b), float(d), int(s)] for a, b, d, s in np.asarray(tree).tolist()]

    @staticmethod
    def hdbscan_labels(embeddings: AnyFloatMatrix, min_cluster_size: int) -> IntVector:
        """HDBSCAN on unit vectors (euclidean is monotonic in cosine there). Noise is -1, clusters renumbered."""
        from sklearn.cluster import HDBSCAN

        n = len(embeddings)
        if n < max(2, min_cluster_size):
            return np.full(n, -1, dtype=np.int64)
        labels = HDBSCAN(min_cluster_size=min_cluster_size).fit_predict(np.asarray(embeddings, dtype=np.float64))
        out = np.full(n, -1, dtype=np.int64)
        mask = labels >= 0
        if mask.any():
            out[mask] = ClusteringService.renumber(labels[mask])
        return out

    @staticmethod
    def adjusted_rand(a: Labels, b: Labels) -> float:
        """Adjusted Rand index between two labelings."""
        from sklearn.metrics import adjusted_rand_score

        return float(adjusted_rand_score(a, b))
