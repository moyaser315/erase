"""Needs the real model download: run with ERASE_MODEL_TESTS=1."""

import numpy as np
import pytest

from erase_proto.clients.embedding_client import E5EmbeddingClient
from erase_proto.config import Settings
from erase_proto.enums.health import HealthStatus
from erase_proto.services.embedding_service import EmbeddingService

pytestmark = pytest.mark.model


@pytest.fixture(scope="module")
def e5() -> E5EmbeddingClient:
    return E5EmbeddingClient(Settings().embedding)


def test_e5_shape_and_norm(e5: E5EmbeddingClient) -> None:
    texts = ["Shipping a new Rust CLI today", "الحمد لله على كل حال", "ana msh 3aref leh keda"]
    x = EmbeddingService.embed_passages(e5, texts, None)
    assert x.shape == (3, 384) and x.dtype == np.float32
    assert np.allclose(np.linalg.norm(x, axis=1), 1.0, atol=1e-5)
    assert e5.health() == HealthStatus.OK


def test_e5_topic_beats_language(e5: E5EmbeddingClient) -> None:
    texts = ["I love programming in Rust", "أحب البرمجة بلغة رست", "The football match was amazing"]
    x = EmbeddingService.embed_passages(e5, texts, None)
    assert float(x[0] @ x[1]) > float(x[0] @ x[2])


def test_e5_query_prefix_differs(e5: E5EmbeddingClient) -> None:
    q = EmbeddingService.embed_query(e5, "tech and programming", None)
    p = EmbeddingService.embed_passages(e5, ["tech and programming"], None)[0]
    assert q.shape == (384,) and not np.allclose(q, p)
