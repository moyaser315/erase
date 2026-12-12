from pathlib import Path

import numpy as np

from erase_proto.clients.embedding_client import OfflineEmbeddingClient
from erase_proto.config import Settings
from erase_proto.enums.health import HealthStatus
from erase_proto.repositories.embedding_cache_repository import EmbeddingCacheRepository
from erase_proto.schemas.archive import Archive
from erase_proto.schemas.settings import PathSettings
from erase_proto.schemas.text import Lexicon
from erase_proto.services.analysis_service import AnalysisService
from erase_proto.services.embedding_service import PASSAGE_PREFIX, EmbeddingService
from erase_proto.services.insights_service import InsightsService
from erase_proto.services.workspace_service import WorkspaceService


def test_embed_cache_reuses_and_fills_vectors(tmp_path: Path) -> None:
    client = OfflineEmbeddingClient(32)
    sentinel = np.zeros(32, dtype=np.float32)
    sentinel[0] = 1.0
    cache = EmbeddingCacheRepository(tmp_path, client.name)
    cache.put(PASSAGE_PREFIX + "مرحبا بالعالم", sentinel)
    cache.save()

    out = EmbeddingService.embed_passages(client, ["مرحبا بالعالم", "ana 3ayez akol", "hello world"], tmp_path)
    assert np.array_equal(out[0], sentinel)  # read from the cache, not recomputed
    assert np.allclose(out[1:], client.embed([PASSAGE_PREFIX + "ana 3ayez akol", PASSAGE_PREFIX + "hello world"]))
    reloaded = EmbeddingCacheRepository(tmp_path, client.name)
    stored = reloaded.get(PASSAGE_PREFIX + "hello world")
    assert stored is not None and np.allclose(stored, out[2])
    assert np.allclose(np.linalg.norm(out, axis=1), 1.0, atol=1e-6)
    assert np.allclose(EmbeddingService.embed_passages(client, ["hello world"], None), out[2:])
    assert client.health() == HealthStatus.OK


def test_cache_dir_and_workspace_paths(tmp_path: Path, settings: Settings) -> None:
    paths = PathSettings(resources_dir=settings.paths.resources_dir, workspace_dir=tmp_path)
    assert WorkspaceService.cache_dir(paths) == tmp_path / "cache"  # never next to the archive
    assert WorkspaceService.project_path(paths, "4242") == tmp_path / "accounts" / "4242" / "project.json"
    configured = PathSettings(resources_dir=settings.paths.resources_dir, cache_dir=tmp_path / "c")
    assert WorkspaceService.cache_dir(configured) == tmp_path / "c"


def test_end_to_end_offline(archive: Archive, tmp_path: Path, settings: Settings, lexicon: Lexicon) -> None:
    client = OfflineEmbeddingClient(settings.embedding.dim)
    top = settings.clustering.top_terms
    tau, delta = settings.scoring.tau, settings.scoring.delta
    a = AnalysisService.analyze(archive, client, tmp_path, settings.clustering)
    # media-only and emoji-only posts aren't embedded
    assert "1700000000000000005" not in a.embedded_ids and "1700000000000000006" not in a.embedded_ids
    assert a.n == 7 and a.embeddings.shape == (7, 384) and a.tree.shape == (6, 4)
    # Every language group here is under center_min_group (5), so all use the global mean.
    assert a.centering.fallback == ["arabic", "arabizi", "latin"]
    assert a.embeddings.dtype == np.float32 and a.centered.shape == (7, 384)
    assert np.allclose(np.linalg.norm(a.centered, axis=1), 1.0)
    assert not np.allclose(a.centered, a.embeddings)
    raw_view = AnalysisService.category_view(a, 3, lexicon, top, tau, delta, centered=False)
    assert raw_view.centered is False and len(raw_view.scores) == 7 and a.raw_tree is not None

    view = AnalysisService.category_view(a, 3, lexicon, top, tau, delta)
    assert view.group_ids == [0, 1, 2]
    assert sorted(view.sizes().values(), reverse=True) == list(view.sizes().values())
    primary = AnalysisService.primary_by_id(a, view)
    assert primary["1700000000000000005"] == -1
    assert all(len(s) >= 1 for s in view.scores)
    cats = AnalysisService.categories_by_id(a, view)
    assert cats["1700000000000000006"] == [-1] and cats["1700000000000000002"][0] == primary["1700000000000000002"]

    # Merge and reject: everything ends up in one group.
    merged = AnalysisService.category_view(a, 3, lexicon, top, tau, delta, merges={2: 1}, rejected=[0])
    assert merged.group_ids == [0, 1]
    assert set(merged.primary_rows) == {1}

    eras = InsightsService.eras(archive.posts, primary, min_posts=1)
    assert eras and all(e.category in view.group_ids for e in eras)

    brand = AnalysisService.brand_scores(a, client, "rust compilers and code")
    assert brand.alignment.shape == (7,) and brand.percentile.max() == 100.0
    q = client.embed(["query: rust compilers and code"])[0]
    assert np.allclose(brand.alignment, a.embeddings.astype(np.float64) @ q)  # brand alignment stays raw
    likes = AnalysisService.like_categories(a, client, view, lexicon)
    assert len(likes) == 2  # the like without fullText is skipped
    assert len(AnalysisService.like_categories(a, client, raw_view, lexicon)) == 2


def test_apply_merges_follows_chains_and_stops_on_cycles() -> None:
    rows = np.array([0, 1, 2, 3], dtype=np.int64)
    assert AnalysisService.apply_merges(rows, {3: 2, 2: 1}).tolist() == [0, 1, 1, 1]
    assert AnalysisService.apply_merges(rows, {0: 1, 1: 0}).tolist() == [0, 1, 2, 3]
