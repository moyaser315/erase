from collections.abc import Sequence
from pathlib import Path

import numpy as np

from erase_proto.clients.embedding_client import EmbeddingClient
from erase_proto.repositories.embedding_cache_repository import EmbeddingCacheRepository
from erase_proto.schemas.analysis import Float32Matrix

PASSAGE_PREFIX = "passage: "
QUERY_PREFIX = "query: "


class EmbeddingService:
    """Embeddings (contracts section 3), cached on disk by model name and text hash."""

    @staticmethod
    def embed_cached(client: EmbeddingClient, texts: Sequence[str], cache_dir: Path | None) -> Float32Matrix:
        """Embed prefixed texts, reusing and filling the disk cache. No cache when cache_dir is None."""
        if cache_dir is None:
            return client.embed(texts)
        cache = EmbeddingCacheRepository(cache_dir, client.name)
        result = np.zeros((len(texts), client.dim), dtype=np.float32)
        missing: list[int] = []
        for i, t in enumerate(texts):
            vec = cache.get(t)
            if vec is None or vec.shape != (client.dim,):
                missing.append(i)
            else:
                result[i] = vec
        if missing:
            vecs = client.embed([texts[i] for i in missing])
            for i, vec in zip(missing, vecs, strict=True):
                result[i] = vec
                cache.put(texts[i], vec)
            cache.save()
        return result

    @staticmethod
    def embed_passages(client: EmbeddingClient, clean_texts: Sequence[str], cache_dir: Path | None) -> Float32Matrix:
        """Post texts with the "passage: " prefix."""
        return EmbeddingService.embed_cached(client, [PASSAGE_PREFIX + t for t in clean_texts], cache_dir)

    @staticmethod
    def embed_query(client: EmbeddingClient, text: str, cache_dir: Path | None) -> Float32Matrix:
        """One description with the "query: " prefix, as a vector."""
        vectors = EmbeddingService.embed_cached(client, [QUERY_PREFIX + text], cache_dir)
        query: Float32Matrix = vectors[0]
        return query
