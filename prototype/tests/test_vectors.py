"""Centering, clustering, labels and scoring (contracts sections 3b to 6)."""

import math
from collections import Counter

import numpy as np
import pytest
from numpy.typing import NDArray
from scipy.cluster.hierarchy import fcluster

from erase_proto.config import Settings
from erase_proto.schemas.analysis import GLOBAL_MEAN
from erase_proto.schemas.text import Lexicon
from erase_proto.services.centering_service import CenteringService
from erase_proto.services.clustering_service import ClusteringService
from erase_proto.services.label_service import LabelService
from erase_proto.services.scoring_service import ScoringService

S = 0.7071067811865476


# --- centering -------------------------------------------------------------------------------


def test_means_per_group_and_small_group_fallback() -> None:
    x = np.array([[1, 0], [1, 0], [3, 0], [0, 1], [0, 3]], dtype=np.float32)
    langs = ["arabic", "arabic", "arabic", "latin", "latin"]
    c = CenteringService.language_means(x, langs, min_group=3)
    assert c.means["arabic"].tolist() == pytest.approx([5 / 3, 0])
    assert c.means[GLOBAL_MEAN].tolist() == pytest.approx([1.0, 0.8])
    assert c.means["latin"] is c.means[GLOBAL_MEAN]  # 2 posts < 3: falls back to the global mean
    assert c.fallback == ["latin"] and c.sizes == {"arabic": 3, "latin": 2}
    assert c.mean_for("arabizi") is c.means[GLOBAL_MEAN]  # absent group (e.g. a like) -> global
    j = CenteringService.summary(c).model_dump()
    assert list(j) == ["center_min_group", "group_sizes", "fallback_groups", "means"]
    assert list(j["means"]) == ["_global", "arabic", "latin"] and j["fallback_groups"] == ["latin"]
    assert all(isinstance(v, float) for v in j["means"]["arabic"])


def test_shared_min_group_setting(settings: Settings) -> None:
    x = np.eye(4, dtype=np.float32)
    min_group = settings.clustering.center_min_group  # 5 in defaults.json
    assert CenteringService.language_means(x, ["latin"] * 4, min_group).fallback == ["latin"]
    assert CenteringService.language_means(np.tile(x, (2, 1)), ["latin"] * 8, min_group).fallback == []


def test_center_subtracts_and_normalizes() -> None:
    x = (np.array([[1, 0], [0, 1], [1, 1]]) / np.array([[1], [1], [np.sqrt(2)]])).astype(np.float32)
    c = CenteringService.language_means(x, ["latin"] * 3, min_group=1)
    out = CenteringService.center_vectors(x, ["latin"] * 3, c)
    expected = x.astype(np.float64) - x.astype(np.float64).mean(axis=0)
    expected /= np.linalg.norm(expected, axis=1, keepdims=True)
    assert np.allclose(out, expected)
    assert out.dtype == np.float64


def test_near_zero_norm_keeps_raw_vector() -> None:
    v = np.array([0.6, 0.8], dtype=np.float32)
    x = np.stack([v] * 5 + [np.array([1, 0], dtype=np.float32)])
    langs = ["arabic"] * 5 + ["latin"]
    c = CenteringService.language_means(x, langs, min_group=5)
    out = CenteringService.center_vectors(x, langs, c)
    assert np.array_equal(out[:5], x[:5].astype(np.float64))  # identical to their mean: raw kept
    assert np.linalg.norm(out[5]) == pytest.approx(1.0)  # latin falls back to the global mean


def _two_topics_two_languages() -> tuple[NDArray[np.float32], list[str], list[str]]:
    """Language is the strongest direction, topic a weaker one: raw clustering splits by language, centering by topic."""
    rng = np.random.default_rng(7)
    e = np.eye(6)
    lang_dir = {"arabic": e[0], "latin": e[1]}
    topic_dir = {"tech": e[2], "football": e[3]}
    rows, langs, topics = [], [], []
    for lang in ("arabic", "latin"):
        for topic in ("tech", "football"):
            for _ in range(8):
                v = 3 * lang_dir[lang] + topic_dir[topic] + rng.normal(0, 0.05, 6)
                rows.append(v / np.linalg.norm(v))
                langs.append(lang)
                topics.append(topic)
    return np.array(rows, dtype=np.float32), langs, topics


def test_centering_separates_topics_that_raw_splits_by_language() -> None:
    x, langs, topics = _two_topics_two_languages()
    raw_cut = ClusteringService.cut(ClusteringService.build_linkage(x), len(x), 2)
    assert ClusteringService.adjusted_rand(raw_cut, langs) == 1.0
    assert ClusteringService.adjusted_rand(raw_cut, topics) == pytest.approx(0.0, abs=0.05)

    centered = CenteringService.center_vectors(x, langs, CenteringService.language_means(x, langs, 5))
    centered_cut = ClusteringService.cut(ClusteringService.build_linkage(centered), len(x), 2)
    assert ClusteringService.adjusted_rand(centered_cut, topics) == 1.0
    assert ClusteringService.adjusted_rand(centered_cut, langs) == pytest.approx(0.0, abs=0.05)

    # Multi-label scoring on centered vectors puts each post in its topic's category.
    scores = ScoringService.score_posts(centered, centered_cut, tau=0.2, delta=0.08)
    assert [s[0][0] for s in scores] == centered_cut.tolist()


# --- clustering ------------------------------------------------------------------------------


def test_renumber_by_size_then_smallest_index() -> None:
    assert ClusteringService.renumber([5, 5, 7, 7, 9]).tolist() == [0, 0, 1, 1, 2]
    assert ClusteringService.renumber([7, 7, 5, 5, 9]).tolist() == [0, 0, 1, 1, 2]
    assert ClusteringService.renumber([2, 1, 1, 2, 3, 3, 3]).tolist() == [1, 2, 2, 1, 0, 0, 0]


def _blobs() -> NDArray[np.float64]:
    rng = np.random.default_rng(0)
    centers = {"a": [1, 0, 0, 0], "b": [0, 1, 0, 0], "c": [0, 0, 1, 0]}
    order = ["b", "a", "a", "c", "a", "b", "c", "a"]
    x = np.array([np.array(centers[g]) + rng.normal(0, 0.05, 4) for g in order])
    out: NDArray[np.float64] = x / np.linalg.norm(x, axis=1, keepdims=True)
    return out


def test_cut_and_renumber() -> None:
    x = _blobs()
    tree = ClusteringService.build_linkage(x)
    assert tree.shape == (7, 4)
    rows = ClusteringService.cut(tree, len(x), 3)
    assert rows.tolist() == [1, 0, 0, 2, 0, 1, 2, 0]
    # Same partition as fcluster maxclust.
    assert ClusteringService.adjusted_rand(rows, fcluster(tree, 3, criterion="maxclust")) == 1.0
    assert ClusteringService.cut(tree, len(x), 1).tolist() == [0] * 8
    assert sorted(set(ClusteringService.cut(tree, len(x), 100).tolist())) == list(range(8))  # k clamped to n


def test_ward_heights_on_a_line() -> None:
    # 0, 1, 3, 10: {0,1} at 1; 3 joins (2 points, centroid 0.5) at sqrt(2*2*1/3) * 2.5;
    # 10 joins (3 points, centroid 4/3) at sqrt(2*3*1/4) * (10 - 4/3).
    tree = ClusteringService.build_linkage(np.array([[0.0], [1.0], [3.0], [10.0]]))
    assert tree[:, [0, 1, 3]].tolist() == [[0, 1, 2], [2, 4, 3], [3, 5, 4]]
    assert tree[:, 2].tolist() == pytest.approx([1.0, math.sqrt(4 / 3) * 2.5, math.sqrt(1.5) * (10 - 4 / 3)])


def _sse(x: NDArray[np.float64], members: list[int]) -> float:
    pts = x[members]
    return float(((pts - pts.mean(axis=0)) ** 2).sum())


def _greedy_ward(x: NDArray[np.float64]) -> tuple[list[float], list[list[int]]]:
    """Merge the pair that adds the least within-cluster sum of squares; height sqrt(2 * increase)."""
    clusters = [[i] for i in range(len(x))]
    heights, merged = [], []
    while len(clusters) > 1:
        pairs = [(i, j) for i in range(len(clusters)) for j in range(i + 1, len(clusters))]
        cost = [_sse(x, clusters[i] + clusters[j]) - _sse(x, clusters[i]) - _sse(x, clusters[j]) for i, j in pairs]
        i, j = pairs[int(np.argmin(cost))]
        heights.append(math.sqrt(2 * min(cost)))
        merged.append(sorted(clusters[i] + clusters[j]))
        clusters = [c for t, c in enumerate(clusters) if t not in (i, j)] + [merged[-1]]
    return heights, merged


def test_ward_matches_greedy_sum_of_squares() -> None:
    rng = np.random.default_rng(3)
    x = rng.normal(size=(20, 5))
    x /= np.linalg.norm(x, axis=1, keepdims=True)
    heights, merged = _greedy_ward(x)
    tree = ClusteringService.build_linkage(x)
    members: list[list[int]] = []
    for a, b, _, _ in tree.tolist():
        members.append(sorted(sum(([int(n)] if n < 20 else members[int(n) - 20] for n in (a, b)), [])))
    assert members == merged
    assert tree[:, 2].tolist() == pytest.approx(heights, abs=1e-9)


def test_small_inputs() -> None:
    assert ClusteringService.build_linkage(np.zeros((1, 4))).shape == (0, 4)
    assert ClusteringService.cut(np.zeros((0, 4)), 1, 5).tolist() == [0]
    assert ClusteringService.cut(np.zeros((0, 4)), 0, 5).tolist() == []


def test_linkage_rows_are_json_friendly() -> None:
    rows = ClusteringService.linkage_rows(ClusteringService.build_linkage(_blobs()))
    a, b, d, s = rows[-1]
    assert isinstance(a, int) and isinstance(s, int) and isinstance(d, float)
    assert s == 8


def test_assign_all_marks_unembedded_as_minus_one() -> None:
    out = ClusteringService.assign_all(["p1", "p2", "p3"], ["p1", "p3"], [4, 0])
    assert out == {"p1": 4, "p2": -1, "p3": 0}


def test_hdbscan_finds_blobs() -> None:
    rng = np.random.default_rng(1)
    x = np.vstack([rng.normal(c, 0.02, (10, 3)) for c in ([1, 0, 0], [0, 1, 0])])
    x /= np.linalg.norm(x, axis=1, keepdims=True)
    labels = ClusteringService.hdbscan_labels(x, min_cluster_size=5)
    assert set(labels.tolist()) - {-1} == {0, 1}
    assert ClusteringService.hdbscan_labels(x[:3], min_cluster_size=5).tolist() == [-1, -1, -1]


# --- labels ----------------------------------------------------------------------------------


def test_ctfidf_hand_computed(lexicon: Lexicon) -> None:
    texts = ["rust compiler rust", "football match compiler"]
    scores = LabelService.ctfidf_scores(LabelService.category_term_counts(texts, [0, 1], lexicon))
    a = 3.0  # average tokens per category
    assert scores[0]["rust"] == pytest.approx(2 / 3 * math.log(1 + a / 2))
    assert scores[0]["compiler"] == pytest.approx(1 / 3 * math.log(1 + a / 2))
    assert scores[1]["football"] == pytest.approx(1 / 3 * math.log(1 + a / 1))
    labels = LabelService.label_categories(texts, [0, 1], lexicon, n_terms=10)
    assert labels == {0: ["rust", "compiler"], 1: ["football", "match", "compiler"]}  # tie -> alphabetical


def test_top_terms_ties_alphabetical_and_limit() -> None:
    assert LabelService.top_terms({"b": 1.0, "a": 1.0, "c": 2.0, "d": 0.5}, 3) == ["c", "a", "b"]


def test_labels_group_arabic_spellings_arabizi_and_skip_no_text(lexicon: Lexicon) -> None:
    texts = ["أحمد في الجامعة", "احمد والجامعة", "كرة القدم", "ignored", "ana 3ayez akol koshary", "koshary w 3ayez"]
    labels = LabelService.label_categories(texts, [0, 0, 1, -1, 3, 3], lexicon, n_terms=2, all_categories=[0, 1, 2])
    assert labels[0][0] == "احمد"
    assert labels[1] == ["القدم", "كرة"]
    assert labels[2] == []  # no posts, still listed
    assert labels[3] == ["3ayez", "koshary"]
    assert -1 not in labels


def test_empty_category_counts_toward_average(lexicon: Lexicon) -> None:
    counts = LabelService.category_term_counts(["aa bb"], [0], lexicon)
    with_empty = LabelService.ctfidf_scores(counts | {1: Counter()})
    alone = LabelService.ctfidf_scores(counts)
    assert with_empty[0]["aa"] < alone[0]["aa"]


# --- scoring ---------------------------------------------------------------------------------


def _data() -> tuple[NDArray[np.float32], list[int]]:
    x = np.array([[1, 0], [1, 0], [0, 1], [S, S], [0.6, 0.8], [-1, 0]], dtype=np.float32)
    return x, [0, 0, 1, 2, 2, 1]


def test_centroids_normalized_and_rejected_skipped() -> None:
    x, groups = _data()
    ids, mat = ScoringService.centroids(x, groups)
    assert ids == [0, 1, 2]
    assert np.allclose(np.linalg.norm(mat, axis=1), 1.0)
    ids, _ = ScoringService.centroids(x, groups, rejected=[1])
    assert ids == [0, 2]


def test_multi_label_tau_delta_and_best_always_kept() -> None:
    ids = [0, 1, 2]
    mat = np.array([[1, 0], [0, 1], [S, S]], dtype=np.float64)
    x = np.array([[1, 0], [0.6, 0.8], [-1, 0]], dtype=np.float64)
    out = ScoringService.multi_label(x, ids, mat, tau=0.82, delta=0.03)
    assert out[0] == [(0, 1.0)]
    assert out[1] == [(2, round(0.6 * S + 0.8 * S, 6))]
    assert out[2] == [(1, 0.0)]  # best kept even far below tau
    out = ScoringService.multi_label(x, ids, mat, tau=0.5, delta=0.2)
    assert out[1] == [(2, 0.989949), (1, 0.8)]


def test_multi_label_rounds_to_six_decimals() -> None:
    out = ScoringService.multi_label(np.array([[0.123456789, 0.0]]), [0], np.array([[1.0, 0.0]]), tau=0, delta=1)
    assert out == [[(0, 0.123457)]]


def test_rejection_falls_back_to_next_best() -> None:
    x, groups = _data()
    before = ScoringService.score_posts(x, groups, tau=0.82, delta=0.03)
    assert ScoringService.primary(before)[0] == 0
    after = ScoringService.score_posts(x, groups, tau=0.82, delta=0.03, rejected=[0])
    assert ScoringService.primary(after)[0] == 2
    assert all(c != 0 for s in after for c, _ in s)
    assert ScoringService.score_posts(x, groups, 0.2, 0.08, rejected=[0, 1, 2]) == [[] for _ in range(len(x))]
    assert ScoringService.primary([[]]) == [-1]


def test_brand_alignment_and_percentile() -> None:
    x = np.array([[1, 0], [0, 1], [S, S]], dtype=np.float32)
    align = ScoringService.brand_alignment(x, np.array([1.0, 0.0]))
    assert align.tolist() == pytest.approx([1.0, 0.0, S])
    assert ScoringService.percentile_rank(align).tolist() == [100.0, 0.0, 50.0]
    assert ScoringService.percentile_rank([3.0]).tolist() == [100.0]


def test_nearest_centroid_ties_to_lower_id() -> None:
    mat = np.array([[1, 0], [0, 1]], dtype=np.float64)
    assert ScoringService.nearest_centroid(np.array([[S, S]]), [3, 1], mat) == [1]
    assert ScoringService.nearest_centroid(np.array([[S, S]]), [], np.zeros((0, 2))) == [-1]


# --- clustering above the cap -----------------------------------------------------------------


def test_sample_rows_are_everything_up_to_the_cap_then_evenly_spaced() -> None:
    assert ClusteringService.sample_rows(10, 10) is None
    assert ClusteringService.sample_rows(3, 10) is None
    sample = ClusteringService.sample_rows(10, 4)
    assert sample is not None and sample.tolist() == [0, 2, 5, 7]
    big = ClusteringService.sample_rows(54_985, 15_000)
    assert big is not None and len(big) == 15_000 and big[0] == 0 and big[-1] < 54_985
    assert bool(np.all(np.diff(big) > 0))


def test_join_by_centroid_keeps_the_sample_and_breaks_ties_to_the_lowest_id() -> None:
    x = np.array([[0.0], [1.0], [2.0], [3.0], [10.0], [11.0]])
    sample = np.array([0, 1, 4, 5])
    assert ClusteringService.join_by_centroid(x, sample, np.array([0, 0, 1, 1])).tolist() == [0, 0, 0, 0, 1, 1]
    # Row 1 sits exactly between the centroids 0 and 4.
    tie = np.array([[0.0], [2.0], [4.0]])
    assert ClusteringService.join_by_centroid(tie, np.array([0, 2]), np.array([0, 1])).tolist() == [0, 0, 1]
    assert ClusteringService.join_by_centroid(tie, np.array([0, 2]), np.array([1, 0])).tolist() == [1, 0, 0]
    # A sample row next to the other centroid still keeps the cluster Ward gave it.
    far = np.array([[0.0], [5.0], [9.0], [10.0], [11.0]])
    kept = ClusteringService.join_by_centroid(far, np.array([0, 1, 3, 4]), np.array([0, 0, 1, 1]))
    assert kept[1] == kept[0] and kept[2] == kept[3]
