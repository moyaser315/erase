from pathlib import Path

import numpy as np

from erase_proto.clients.embedding_client import OfflineEmbeddingClient
from erase_proto.config import Settings
from erase_proto.enums.browse import LensSource
from erase_proto.repositories.resource_repository import ResourceRepository
from erase_proto.schemas.browse import CategoryLens
from erase_proto.schemas.resources import BuiltinTopic
from erase_proto.services.embedding_service import PASSAGE_PREFIX
from erase_proto.services.topic_naming_service import TopicNamingService

FOOTBALL = BuiltinTopic(
    id="football", name="Football", en=["the match tonight"], ar=["الماتش النهارده"], arabizi=["el match"]
)
TECH = BuiltinTopic(id="tech", name="Tech", everyday=True, en=["rust code"], ar=["برمجة"], arabizi=[])
TOPICS = [FOOTBALL, TECH]


def test_lines_follow_topic_then_language_order() -> None:
    assert TopicNamingService.lines(TOPICS) == [
        "the match tonight",
        "الماتش النهارده",
        "el match",
        "rust code",
        "برمجة",
    ]


def test_line_vectors_are_raw_passages_in_line_order(tmp_path: Path) -> None:
    client = OfflineEmbeddingClient(16)
    vectors = TopicNamingService.line_vectors(client, TOPICS, tmp_path)
    assert vectors.shape == (5, 16)
    expected = client.embed([PASSAGE_PREFIX + line for line in TopicNamingService.lines(TOPICS)])
    assert np.allclose(vectors, expected)


def test_topic_vectors_sum_their_lines_and_normalize() -> None:
    lines = np.array([[1, 0, 0], [0, 1, 0], [0, 0, 0], [0, 0, 2], [0, 0, 1]], dtype=np.float32)
    vectors = TopicNamingService.topic_vectors(lines, TOPICS)
    assert np.allclose(vectors[0], [1 / np.sqrt(2), 1 / np.sqrt(2), 0])  # zero line adds nothing
    assert np.allclose(vectors[1], [0, 0, 1])
    assert np.allclose(np.linalg.norm(vectors, axis=1), 1.0)


def test_category_topic_is_the_largest_sum_of_relative_scores() -> None:
    topic_vectors = np.eye(3)
    raw = np.array(
        [
            [0.9, 0.1, 0.0],  # relative to its mean: topic 0 wins clearly
            [0.8, 0.2, 0.0],
            [0.1, 0.9, 0.0],  # category 1: topic 1
            [0.2, 0.3, 0.9],  # category 1: topic 2 is strongest here
            [0.0, 0.0, 0.0],  # category 2: all equal -> tie goes to topic 0
        ]
    )
    assert TopicNamingService.category_topics(raw, [0, 0, 1, 1, 2], topic_vectors) == {0: 0, 1: 1, 2: 0}


def test_category_topic_sums_scores_instead_of_voting() -> None:
    topic_vectors = np.eye(2)
    # Two posts lean slightly to topic 0, one leans strongly to topic 1: the sum picks topic 1.
    raw = np.array([[0.55, 0.45], [0.55, 0.45], [0.0, 1.0]])
    assert TopicNamingService.category_topics(raw, [0, 0, 0], topic_vectors) == {0: 1}


def test_negative_groups_are_not_named() -> None:
    raw = np.array([[1.0, 0.0], [0.0, 1.0]])
    assert TopicNamingService.category_topics(raw, [-1, 3], np.eye(2)) == {3: 1}


def test_arabic_arabizi_and_mixed_posts_name_through_their_example_lines(tmp_path: Path) -> None:
    client = OfflineEmbeddingClient(256)
    topic_vectors = TopicNamingService.topic_vectors(TopicNamingService.line_vectors(client, TOPICS, tmp_path), TOPICS)
    posts = ["الماتش النهارده", "el match", "match النهارده", "rust code", "برمجة rust"]
    raw = client.embed([PASSAGE_PREFIX + p for p in posts])
    named = TopicNamingService.category_topics(raw, [0, 0, 0, 1, 1], topic_vectors)
    assert named == {0: 0, 1: 1}


def test_shipped_topics_load_with_unique_ids_and_everyday_flags(settings: Settings) -> None:
    topics = ResourceRepository.load_topics(settings.paths.resources_dir).topics
    ids = [t.id for t in topics]
    assert len(ids) == len(set(ids)) and len(topics) >= 5
    assert any(t.everyday for t in topics) and any(not t.everyday for t in topics)
    assert all(t.en and t.ar and t.arabizi or t.en for t in topics)


def test_background_categories_are_skipped_like_built_in_ones() -> None:
    lens = CategoryLens(
        source=LensSource.CLUSTERS, primary={"1": 0, "2": 1, "3": 2, "4": -1}, names={}, builtin=[-1], background=[1]
    )
    assert lens.topic_ids() == {"1": 0, "2": -1, "3": 2, "4": -1}
    assert CategoryLens(source=LensSource.CLUSTERS, primary={"1": 1}, names={}).background == []
