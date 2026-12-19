import json
from pathlib import Path

import numpy as np
import pytest

from erase_proto.clients.embedding_client import OfflineEmbeddingClient
from erase_proto.config import Settings
from erase_proto.enums.health import HealthStatus
from erase_proto.repositories.embedding_cache_repository import EmbeddingCacheRepository
from erase_proto.repositories.resource_repository import ResourceRepository
from erase_proto.schemas.archive import Archive
from erase_proto.schemas.settings import PathSettings
from erase_proto.schemas.text import Lexicon
from erase_proto.services.analysis_service import AnalysisService
from erase_proto.services.archive_service import ArchiveService
from erase_proto.services.centering_service import CenteringService
from erase_proto.services.clustering_service import ClusteringService
from erase_proto.services.embedding_service import PASSAGE_PREFIX, EmbeddingService
from erase_proto.services.insights_service import InsightsService
from erase_proto.services.topic_naming_service import TopicNamingService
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
    topics = ResourceRepository.load_topics(settings.paths.resources_dir).topics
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

    eras = InsightsService.eras(
        archive.posts, primary, settings.insights.model_copy(update={"era_min_posts": 1, "era_min_quarters": 1})
    )
    assert eras and all(e.category in view.group_ids for e in eras)

    lines = TopicNamingService.line_vectors(client, topics, tmp_path)
    named = AnalysisService.category_view(
        a, 3, lexicon, top, tau, delta, topic_vectors=TopicNamingService.topic_vectors(lines, topics)
    )
    assert sorted(named.topics) == named.group_ids and all(0 <= t < len(topics) for t in named.topics.values())
    assert view.topics == {}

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


def test_analysis_above_a_lowered_cap_assigns_every_post(
    archive: Archive, tmp_path: Path, settings: Settings, lexicon: Lexicon
) -> None:
    client = OfflineEmbeddingClient(settings.embedding.dim)
    clustering = settings.clustering.model_copy(update={"sample_cap": 4})
    capped = AnalysisService.analyze(archive, client, tmp_path, clustering)
    full = AnalysisService.analyze(archive, client, tmp_path, settings.clustering)
    assert full.sample_rows is None and capped.sample_rows is not None and capped.sample_rows.tolist() == [0, 1, 3, 5]
    assert capped.tree.shape == (3, 4) and capped.n == 7  # Arabic, Arabizi and English posts, 7 embedded
    again = AnalysisService.analyze(archive, client, tmp_path, clustering)
    top, tau, delta = settings.clustering.top_terms, settings.scoring.tau, settings.scoring.delta
    view = AnalysisService.category_view(capped, 3, lexicon, top, tau, delta)
    assert len(view.cut_rows) == 7 and view.cut_rows.min() >= 0
    assert view.cut_rows.tolist() == AnalysisService.category_view(again, 3, lexicon, top, tau, delta).cut_rows.tolist()
    assert sum(view.sizes().values()) == 7
    raw_view = AnalysisService.category_view(capped, 3, lexicon, top, tau, delta, centered=False)
    assert capped.raw_tree is not None and capped.raw_tree.shape == (3, 4) and len(raw_view.cut_rows) == 7


def test_cap_golden_matches_a_fresh_assignment(settings: Settings, lexicon: Lexicon) -> None:
    root = settings.paths.resources_dir.parent
    folder = root / "fixtures" / "golden" / "cluster-cap"
    full = root / "fixtures" / "synthetic" / "full"
    if not (folder / "meta.json").exists() or not full.exists():
        pytest.skip("needs the cluster-cap golden files and fixtures/synthetic/full (make_golden.py --cluster-cap)")
    meta = json.loads((folder / "meta.json").read_text(encoding="utf-8"))
    ids = json.loads((folder / "embedding_ids.json").read_text(encoding="utf-8"))
    raw = np.fromfile(folder / "embeddings.f32", dtype="<f4").reshape(len(ids), -1)
    archive = ArchiveService.load(full, lexicon, settings.upload)
    langs = [p.lang_class.value for p in AnalysisService.embedded_posts(archive)]
    assert [p.id for p in AnalysisService.embedded_posts(archive)] == ids and len(ids) > meta["cap"]
    centering = CenteringService.language_means(raw, langs, settings.clustering.center_min_group)
    centered = CenteringService.center_vectors(raw, langs, centering)
    assert {"arabic", "arabizi", "latin"} <= set(langs)
    sample = ClusteringService.sample_rows(len(ids), meta["cap"])
    assert sample is not None
    tree = ClusteringService.build_linkage(centered[sample])
    for k in meta["ks"]:
        golden = json.loads((folder / f"categories-k{k}.json").read_text(encoding="utf-8"))
        rows = ClusteringService.cut_all(tree, centered, sample, k)
        assert rows.tolist() == [golden[pid] for pid in ids]
        assert min(rows.tolist()) == 0
