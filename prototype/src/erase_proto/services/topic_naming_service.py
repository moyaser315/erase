from collections.abc import Sequence
from pathlib import Path

import numpy as np

from erase_proto.clients.embedding_client import EmbeddingClient
from erase_proto.schemas.analysis import AnyFloatMatrix, FloatMatrix, IntVector
from erase_proto.schemas.resources import BuiltinTopic
from erase_proto.services.embedding_service import EmbeddingService


class TopicNamingService:
    """Names each embedding category after the built-in topic its posts lean to (contracts: built-in topic names)."""

    @staticmethod
    def lines(topics: Sequence[BuiltinTopic]) -> list[str]:
        """Every example line, topic by topic in file order."""
        return [line for t in topics for line in t.lines()]

    @staticmethod
    def line_vectors(client: EmbeddingClient, topics: Sequence[BuiltinTopic], cache_dir: Path | None) -> AnyFloatMatrix:
        """Raw "passage: " vectors of every line, in line order."""
        return EmbeddingService.embed_passages(client, TopicNamingService.lines(topics), cache_dir)

    @staticmethod
    def topic_vectors(line_vectors: AnyFloatMatrix, topics: Sequence[BuiltinTopic]) -> FloatMatrix:
        """Per topic: its line vectors summed in line order (float64), then L2-normalized."""
        x = np.asarray(line_vectors, dtype=np.float64)
        out = np.zeros((len(topics), x.shape[1]))
        row = 0
        for i, t in enumerate(topics):
            for _ in t.lines():
                out[i] += x[row]
                row += 1
        norms = np.linalg.norm(out, axis=1, keepdims=True)
        norms[norms == 0] = 1.0
        return out / norms

    @staticmethod
    def category_topics(
        raw: AnyFloatMatrix, groups: Sequence[int] | IntVector, topic_vectors: FloatMatrix
    ) -> dict[int, int]:
        """Topic index per category: the topic with the largest sum of its posts' scores minus their mean score.

        Raw (uncentered) post vectors. Ties go to the lower topic index. Negative groups are skipped.
        """
        sims = np.asarray(raw, dtype=np.float64) @ topic_vectors.T
        relative = sims - sims.mean(axis=1, keepdims=True)
        group_arr = np.asarray(groups)
        out: dict[int, int] = {}
        for g in sorted(int(g) for g in set(group_arr.tolist()) if g >= 0):
            out[g] = int(np.argmax(relative[group_arr == g].sum(axis=0)))
        return out
