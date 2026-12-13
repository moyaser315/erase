import json
import re
import stat
from pathlib import Path

import numpy as np
import pytest

from erase_proto.config import Settings
from erase_proto.repositories.embedding_cache_repository import EmbeddingCacheRepository

TEXTS = ["passage: الحمد لله على كل حال", "passage: ana msh 3aref leh keda", "passage: عندي meeting بكرة"]


def _fill(cache: EmbeddingCacheRepository) -> None:
    for i, text in enumerate(TEXTS):
        cache.put(text, np.full(4, i, dtype=np.float32))
    cache.save()


def test_cache_creates_an_owner_only_folder_and_file(tmp_path: Path) -> None:
    folder = tmp_path / ".erase" / "cache"
    cache = EmbeddingCacheRepository(folder, "intfloat/multilingual-e5-small")
    _fill(cache)
    assert stat.S_IMODE(folder.stat().st_mode) == 0o700
    assert stat.S_IMODE((tmp_path / ".erase").stat().st_mode) == 0o700
    assert stat.S_IMODE(cache.path.stat().st_mode) == 0o600
    reloaded = EmbeddingCacheRepository(folder, "intfloat/multilingual-e5-small")
    vec = reloaded.get(TEXTS[2])
    assert vec is not None and vec.tolist() == [2.0] * 4


def test_cache_leaves_an_existing_folder_alone(tmp_path: Path) -> None:
    folder = tmp_path / "picked"
    folder.mkdir(mode=0o755)
    folder.chmod(0o755)
    cache = EmbeddingCacheRepository(folder, "m")
    cache.path.write_bytes(b"")
    cache.path.chmod(0o644)
    _fill(cache)
    assert stat.S_IMODE(folder.stat().st_mode) == 0o755
    assert stat.S_IMODE(cache.path.stat().st_mode) == 0o600


def test_model_revision_is_pinned_from_defaults_json(settings: Settings, monkeypatch: pytest.MonkeyPatch) -> None:
    shared = json.loads((settings.paths.resources_dir / "defaults.json").read_text(encoding="utf-8"))
    assert settings.embedding.model == shared["model"]
    assert settings.embedding.revision == shared["model_revision"]
    assert re.fullmatch(r"[0-9a-f]{40}", settings.embedding.revision)
    monkeypatch.setenv("ERASE_EMBEDDING__REVISION", "0" * 40)
    assert Settings().embedding.revision == "0" * 40
