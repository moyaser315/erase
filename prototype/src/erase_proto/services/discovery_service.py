import logging

import numpy as np

from erase_proto.errors import AppError, ErrorCode
from erase_proto.schemas.analysis import Analysis
from erase_proto.schemas.categories import DiscoveryGroup, TopicRules
from erase_proto.schemas.settings import LlmSettings
from erase_proto.services.clustering_service import ClusteringService
from erase_proto.services.topic_rule_service import TopicRuleService

logger = logging.getLogger(__name__)


class DiscoveryService:
    """Finds candidate topics: Ward groups over the centered vectors of posts that have a topic."""

    @staticmethod
    def discover(analysis: Analysis, rules: TopicRules, llm: LlmSettings) -> list[DiscoveryGroup]:
        """Cut embedded posts that pass the no-topic rule into llm.discovery_groups Ward groups, each with its
        most central texts."""
        posts = analysis.embedded_posts()
        rows = [i for i, p in enumerate(posts) if TopicRuleService.has_topic(p, rules)]
        if len(rows) < 2:
            raise AppError(ErrorCode.DISCOVERY_TOO_FEW_POSTS)
        vectors = analysis.centered[rows]
        tree = ClusteringService.build_linkage(vectors)
        cut = ClusteringService.cut(tree, len(rows), llm.discovery_groups)
        groups = []
        for g in sorted(set(cut.tolist())):
            members = np.flatnonzero(cut == g)
            centroid = vectors[members].mean(axis=0)
            centroid /= max(float(np.linalg.norm(centroid)), 1e-12)
            nearest = members[np.argsort(-(vectors[members] @ centroid), kind="stable")][: llm.samples_per_group]
            groups.append(
                DiscoveryGroup(
                    id=int(g),
                    post_ids=[analysis.embedded_ids[rows[i]] for i in members],
                    samples=[posts[rows[i]].clean_text[: llm.sample_chars] for i in nearest],
                )
            )
        logger.info(f"Discovered {len(groups)} groups over {len(rows)} posts")
        return groups
