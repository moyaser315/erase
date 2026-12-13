import hashlib
import os
import re
from pathlib import Path

import numpy as np

from erase_proto.repositories.private_files import FILE_MODE, PrivateFiles
from erase_proto.schemas.analysis import Float32Matrix

_SLUG_RE = re.compile(r"[^A-Za-z0-9._-]+")


class EmbeddingCacheRepository:
    """One .npz file per model: {sha256(prefixed text): float32 vector}. Loaded once, saved when changed."""

    def __init__(self, cache_dir: Path, model_name: str) -> None:
        self.path = cache_dir / f"embeddings-{_SLUG_RE.sub('_', model_name)}.npz"
        self._data: dict[str, Float32Matrix] = {}
        if self.path.is_file():
            with np.load(self.path) as z:
                for key, vec in zip(z["keys"], z["vecs"], strict=True):
                    self._data[str(key)] = vec
        self._dirty = False

    def get(self, text: str) -> Float32Matrix | None:
        """The cached vector for a prefixed text."""
        return self._data.get(_text_hash(text))

    def put(self, text: str, vec: Float32Matrix) -> None:
        """Remember a vector; written on save()."""
        self._data[_text_hash(text)] = np.asarray(vec, dtype=np.float32)
        self._dirty = True

    def save(self) -> None:
        """Write the cache atomically as an owner-only file when something changed."""
        if not self._dirty:
            return
        folder = self.path.parent
        if not folder.exists():
            # Only a folder the cache creates is made owner-only; an existing one may be the user's own.
            PrivateFiles.ensure_dir(folder)
        keys = np.array(list(self._data.keys()))
        vecs = np.stack(list(self._data.values())) if self._data else np.zeros((0, 0))
        tmp = self.path.with_suffix(".tmp.npz")
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, FILE_MODE)
        with os.fdopen(fd, "wb") as f:
            np.savez(f, keys=keys, vecs=vecs)
        os.chmod(tmp, FILE_MODE)
        tmp.replace(self.path)
        self._dirty = False


def _text_hash(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()
