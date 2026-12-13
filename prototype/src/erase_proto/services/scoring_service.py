from collections.abc import Iterable, Sequence

import numpy as np

from erase_proto.schemas.analysis import AnyFloatMatrix, FloatMatrix, FloatVector, IntVector, PostScores


class ScoringService:
    """Multi-label scoring and brand alignment (contracts section 6). float64 arithmetic, like TypeScript."""

    @staticmethod
    def centroids(
        embeddings: AnyFloatMatrix, groups: Sequence[int] | IntVector, rejected: Iterable[int] = ()
    ) -> tuple[list[int], FloatMatrix]:
        """Normalized mean per group, negative and rejected groups skipped. Returns (ids ascending, matrix)."""
        x = np.asarray(embeddings, dtype=np.float64)
        group_arr = np.asarray(groups)
        skip = {int(r) for r in rejected}
        ids = sorted(int(g) for g in set(group_arr.tolist()) if g >= 0 and int(g) not in skip)
        if not ids:
            return [], np.zeros((0, x.shape[1] if x.ndim == 2 else 0))
        mat = np.stack([x[group_arr == g].mean(axis=0) for g in ids])
        norms = np.linalg.norm(mat, axis=1, keepdims=True)
        norms[norms == 0] = 1.0
        return ids, mat / norms

    @staticmethod
    def multi_label(
        embeddings: AnyFloatMatrix, centroid_ids: Sequence[int], centroid_mat: FloatMatrix, tau: float, delta: float
    ) -> list[PostScores]:
        """Per row: categories with sim >= tau and sim >= best - delta, best first (ties: lower id).

        The best category is always kept. Sims are compared unrounded and reported rounded to 6 decimals.
        """
        x = np.asarray(embeddings, dtype=np.float64)
        if len(centroid_ids) == 0:
            return [[] for _ in range(len(x))]
        sims = x @ np.asarray(centroid_mat, dtype=np.float64).T
        out: list[PostScores] = []
        for row in sims:
            order = sorted(range(len(centroid_ids)), key=lambda j: (-row[j], centroid_ids[j]))
            best = row[order[0]]
            kept = [order[0]] + [j for j in order[1:] if row[j] >= tau and row[j] >= best - delta]
            out.append([(int(centroid_ids[j]), round(float(row[j]), 6)) for j in kept])
        return out

    @staticmethod
    def score_posts(
        embeddings: AnyFloatMatrix,
        groups: Sequence[int] | IntVector,
        tau: float,
        delta: float,
        rejected: Iterable[int] = (),
    ) -> list[PostScores]:
        """Centroids from groups (minus rejected), then multi-label scores per row."""
        ids, mat = ScoringService.centroids(embeddings, groups, rejected)
        return ScoringService.multi_label(embeddings, ids, mat, tau, delta)

    @staticmethod
    def primary(scores: Sequence[PostScores]) -> list[int]:
        """Primary category per row (-1 when every category was rejected)."""
        return [int(s[0][0]) if s else -1 for s in scores]

    @staticmethod
    def brand_alignment(embeddings: AnyFloatMatrix, query_vec: AnyFloatMatrix) -> FloatVector:
        """Cosine of each raw post vector with the raw query vector."""
        return np.asarray(embeddings, dtype=np.float64) @ np.asarray(query_vec, dtype=np.float64)

    @staticmethod
    def percentile_rank(values: Sequence[float] | FloatVector) -> FloatVector:
        """0-100: share of the other posts with a strictly lower value (0 = lowest)."""
        v = np.asarray(values, dtype=np.float64)
        n = len(v)
        if n <= 1:
            return np.full(n, 100.0)
        below = np.searchsorted(np.sort(v), v, side="left")
        return 100.0 * below / (n - 1)

    @staticmethod
    def nearest_centroid(
        embeddings: AnyFloatMatrix, centroid_ids: Sequence[int], centroid_mat: FloatMatrix
    ) -> list[int]:
        """Best centroid per row; ties to the lower id. -1 for every row when there are no centroids."""
        if len(centroid_ids) == 0:
            return [-1] * len(embeddings)
        sims = np.asarray(embeddings, dtype=np.float64) @ np.asarray(centroid_mat, dtype=np.float64).T
        out = []
        for row in sims:
            best = max(range(len(centroid_ids)), key=lambda j: (row[j], -centroid_ids[j]))
            out.append(int(centroid_ids[best]))
        return out
