import logging
from collections.abc import Iterable, Mapping
from pathlib import Path

import numpy as np

from erase_proto.clients.embedding_client import EmbeddingClient
from erase_proto.enums.post import LangClass, PostKind
from erase_proto.schemas.analysis import Analysis, BrandScores, CategoryView, FloatMatrix, IntVector, PostScores
from erase_proto.schemas.archive import Archive, Post
from erase_proto.schemas.settings import ClusteringSettings
from erase_proto.schemas.text import Lexicon
from erase_proto.services.centering_service import CenteringService
from erase_proto.services.clustering_service import NO_TEXT, ClusteringService
from erase_proto.services.embedding_service import EmbeddingService
from erase_proto.services.label_service import LabelService
from erase_proto.services.scoring_service import ScoringService
from erase_proto.services.text_service import TextService
from erase_proto.services.topic_naming_service import TopicNamingService

logger = logging.getLogger(__name__)


class AnalysisService:
    """Archive to embeddings, tree, categories, labels and scores."""

    @staticmethod
    def embedded_posts(archive: Archive) -> list[Post]:
        """Posts that get embedded and clustered: lang_class is not none, in normalized order."""
        return [p for p in archive.posts if p.lang_class != LangClass.NONE]

    @staticmethod
    def analyze(
        archive: Archive, client: EmbeddingClient, cache_dir: Path | None, clustering: ClusteringSettings
    ) -> Analysis:
        """Embed, center and build the tree."""
        posts = AnalysisService.embedded_posts(archive)
        raw = EmbeddingService.embed_passages(client, [p.clean_text for p in posts], cache_dir)
        langs = [p.lang_class.value for p in posts]
        centering = CenteringService.language_means(raw, langs, clustering.center_min_group)
        centered = CenteringService.center_vectors(raw, langs, centering)
        logger.info(f"Embedded {len(posts)} posts with {client.name}")
        sample = ClusteringService.sample_rows(len(posts), clustering.sample_cap)
        return Analysis(
            archive=archive,
            embedder_name=client.name,
            embedded_ids=[p.id for p in posts],
            embeddings=raw,
            centering=centering,
            centered=centered,
            tree=ClusteringService.build_linkage(centered if sample is None else centered[sample]),
            sample_rows=sample,
        )

    @staticmethod
    def tree_for(analysis: Analysis, centered: bool) -> FloatMatrix:
        """The centered tree, or the raw-vector tree (built once, for comparison)."""
        if centered:
            return analysis.tree
        if analysis.raw_tree is None:
            raw = analysis.embeddings
            analysis.raw_tree = ClusteringService.build_linkage(
                raw if analysis.sample_rows is None else raw[analysis.sample_rows]
            )
        return analysis.raw_tree

    @staticmethod
    def cut_rows(analysis: Analysis, k: int, centered: bool = True) -> IntVector:
        """Category per embedded row at k (rows outside the sample join the nearest centroid)."""
        tree = AnalysisService.tree_for(analysis, centered)
        return ClusteringService.cut_all(tree, analysis.vectors(centered), analysis.sample_rows, k)

    @staticmethod
    def apply_merges(rows: IntVector, merges: Mapping[int, int]) -> IntVector:
        """Map each category to the root of its merge chain (merges: source to target)."""

        def root(c: int) -> int:
            seen = set()
            while c in merges and c not in seen:
                seen.add(c)
                c = int(merges[c])
            return c

        return np.array([root(int(c)) for c in rows], dtype=np.int64)

    @staticmethod
    def category_view(
        analysis: Analysis,
        k: int,
        lexicon: Lexicon,
        top_terms: int,
        tau: float,
        delta: float,
        merges: Mapping[int, int] | None = None,
        rejected: Iterable[int] = (),
        centered: bool = True,
        topic_vectors: FloatMatrix | None = None,
    ) -> CategoryView:
        """Cut at k, apply merges, label each category, score every post and name each by its built-in topic."""
        rows = AnalysisService.cut_rows(analysis, k, centered)
        groups = AnalysisService.apply_merges(rows, merges or {})
        group_ids = sorted(set(groups.tolist()))
        texts = [p.clean_text for p in analysis.embedded_posts()]
        labels = LabelService.label_categories(texts, groups.tolist(), lexicon, top_terms, all_categories=group_ids)
        scores = ScoringService.score_posts(analysis.vectors(centered), groups, tau, delta, rejected)
        return CategoryView(
            k=k,
            centered=centered,
            cut_rows=rows,
            groups=groups,
            group_ids=group_ids,
            labels=labels,
            scores=scores,
            primary_rows=ScoringService.primary(scores),
            topics=(
                {}
                if topic_vectors is None
                else TopicNamingService.category_topics(analysis.embeddings, groups, topic_vectors)
            ),
        )

    @staticmethod
    def primary_by_id(analysis: Analysis, view: CategoryView) -> dict[str, int]:
        """Primary category for every post, -1 for posts without text."""
        by_row = dict(zip(analysis.embedded_ids, view.primary_rows, strict=True))
        return {p.id: by_row.get(p.id, NO_TEXT) for p in analysis.archive.posts}

    @staticmethod
    def scores_by_id(analysis: Analysis, view: CategoryView) -> dict[str, PostScores]:
        """Scores of each embedded post by id."""
        return dict(zip(analysis.embedded_ids, view.scores, strict=True))

    @staticmethod
    def categories_by_id(analysis: Analysis, view: CategoryView) -> dict[str, list[int]]:
        """Categories of every post, best first; [-1] for posts without text or categories."""
        scores = AnalysisService.scores_by_id(analysis, view)
        return {p.id: [c for c, _ in scores.get(p.id, [])] or [NO_TEXT] for p in analysis.archive.posts}

    @staticmethod
    def brand_scores(analysis: Analysis, client: EmbeddingClient, description: str) -> BrandScores:
        """Alignment of each post with the description, and its percentile."""
        # Raw vectors on both sides: a single query has no language group to center with.
        query = EmbeddingService.embed_query(client, description, None)
        alignment = ScoringService.brand_alignment(analysis.embeddings, query)
        return BrandScores(alignment=alignment, percentile=ScoringService.percentile_rank(alignment))

    @staticmethod
    def like_categories(
        analysis: Analysis,
        client: EmbeddingClient,
        view: CategoryView,
        lexicon: Lexicon,
        rejected: Iterable[int] = (),
    ) -> list[int]:
        """Nearest centroid of each like with text, cleaned like a post and centered with its own language mean."""
        texts, langs = [], []
        for like in analysis.archive.likes:
            if not like.full_text:
                continue
            clean = TextService.clean_text(like.full_text, PostKind.POST)
            lang = TextService.lang_class(clean, lexicon)
            if lang != LangClass.NONE:
                texts.append(clean)
                langs.append(lang.value)
        if not texts:
            return []
        x = EmbeddingService.embed_passages(client, texts, None)
        vectors = CenteringService.center_vectors(x, langs, analysis.centering) if view.centered else x
        ids, mat = ScoringService.centroids(analysis.vectors(view.centered), view.groups, rejected)
        return ScoringService.nearest_centroid(vectors, ids, mat)
