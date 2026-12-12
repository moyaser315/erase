import hashlib
import logging
from collections.abc import Sequence
from typing import TYPE_CHECKING, Protocol

import numpy as np

from erase_proto.enums.health import HealthStatus
from erase_proto.errors import AppError, ErrorCode
from erase_proto.schemas.analysis import Float32Matrix
from erase_proto.schemas.settings import EmbeddingSettings

if TYPE_CHECKING:
    from sentence_transformers import SentenceTransformer

logger = logging.getLogger(__name__)


class EmbeddingClient(Protocol):
    """Embeds already-prefixed texts into float32 rows with unit L2 norm."""

    name: str
    dim: int

    def embed(self, texts: Sequence[str]) -> Float32Matrix: ...

    def health(self) -> HealthStatus: ...


class E5EmbeddingClient:
    """sentence-transformers e5: mean pooling, L2-normalized. Downloads the pinned revision from Hugging Face once."""

    def __init__(self, settings: EmbeddingSettings) -> None:
        self.name = settings.model
        self.dim = settings.dim
        self._settings = settings
        self._model: SentenceTransformer | None = None

    def embed(self, texts: Sequence[str]) -> Float32Matrix:
        """Embed texts in batches."""
        if not texts:
            return np.zeros((0, self.dim), dtype=np.float32)
        vecs = self._load().encode(
            list(texts),
            batch_size=self._settings.batch_size,
            normalize_embeddings=True,
            convert_to_numpy=True,
            show_progress_bar=False,
        )
        return np.asarray(vecs, dtype=np.float32)

    def health(self) -> HealthStatus:
        """ok when the model loads (downloading it if needed)."""
        try:
            self._load()
        except AppError:
            return HealthStatus.UNAVAILABLE
        return HealthStatus.OK

    def _load(self) -> "SentenceTransformer":
        if self._model is None:
            from sentence_transformers import SentenceTransformer

            try:
                model = SentenceTransformer(self.name, revision=self._settings.revision, device=self._settings.device)
            except (OSError, ValueError):
                logger.exception(f"Could not load embedding model {self.name}")
                raise AppError(ErrorCode.EMBEDDING_FAILED) from None
            model.max_seq_length = self._settings.max_tokens
            self._model = model
        return self._model


class OfflineEmbeddingClient:
    """Offline stand-in: hashed character 2-4-grams of the text after the prefix, L2-normalized. Not comparable to e5."""

    def __init__(self, dim: int) -> None:
        self.name = f"offline-char-ngram-{dim}"
        self.dim = dim

    def embed(self, texts: Sequence[str]) -> Float32Matrix:
        """Deterministic n-gram vectors; no download."""
        out = np.zeros((len(texts), self.dim), dtype=np.float64)
        for i, text in enumerate(texts):
            body = text.split(": ", 1)[1] if ": " in text[:10] else text
            s = f" {body.lower()} "
            for n in (2, 3, 4):
                for j in range(len(s) - n + 1):
                    h = int.from_bytes(hashlib.md5(s[j : j + n].encode()).digest()[:4], "little")
                    out[i, h % self.dim] += 1.0
        norms = np.linalg.norm(out, axis=1, keepdims=True)
        norms[norms == 0] = 1.0
        return (out / norms).astype(np.float32)

    def health(self) -> HealthStatus:
        """Always ok: nothing to load."""
        return HealthStatus.OK
