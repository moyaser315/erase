"""Writes the golden files (contracts section 9) from fixtures/synthetic/small.

    uv run python scripts/make_golden.py [--archive PATH] [--out PATH]

Needs the embedding model (downloaded from Hugging Face on first run).
"""

import argparse
import json
import platform
import sys
from collections.abc import Callable
from importlib.metadata import version
from pathlib import Path

import numpy as np

from erase_proto.clients.embedding_client import E5EmbeddingClient, EmbeddingClient, OfflineEmbeddingClient
from erase_proto.config import Settings
from erase_proto.enums.browse import PostSort
from erase_proto.enums.llm import Confidence, LabelSource, Relevance
from erase_proto.enums.post import PostKind
from erase_proto.enums.review import Mark
from erase_proto.errors import ErrorCode
from erase_proto.repositories.export_repository import ExportRepository
from erase_proto.repositories.project_repository import ProjectRepository
from erase_proto.repositories.resource_repository import ResourceRepository
from erase_proto.schemas.analysis import AnyFloatMatrix, IntVector
from erase_proto.schemas.archive import Archive
from erase_proto.schemas.browse import PostFilter
from erase_proto.schemas.categories import Category, NamedGroup, PostLabel, Taxonomy
from erase_proto.schemas.review import ReviewState
from erase_proto.schemas.settings import InsightsSettings
from erase_proto.services.analysis_service import AnalysisService
from erase_proto.services.archive_service import ArchiveService
from erase_proto.services.browse_service import BrowseService
from erase_proto.services.centering_service import CenteringService
from erase_proto.services.clustering_service import ClusteringService
from erase_proto.services.export_service import ExportService
from erase_proto.services.insights_service import InsightsService
from erase_proto.services.label_service import LabelService
from erase_proto.services.review_service import ReviewService
from erase_proto.services.scoring_service import ScoringService
from erase_proto.services.story_service import StoryService
from erase_proto.services.taxonomy_service import TaxonomyService
from erase_proto.services.text_service import TextService
from erase_proto.services.topic_naming_service import TopicNamingService

KS = (5, 12, 20)
K_MAIN = 12
PROTOTYPE = Path(__file__).resolve().parents[1]


CATEGORIES = [
    ("Football · كورة", "Matches, clubs and fans"),
    ("Faith · دين", "Prayers and reminders"),
    ("3ayesh el youm", "Daily life, mixed Arabizi and English"),
    ("Tech", "Code, models and tools"),
    ("Humor · نكت", "Jokes and memes"),
]
NO_TOPIC_NAME = "No topic"
# Fixed v1 files, one per writer: the prototype's and the TypeScript core's earlier layout.
V1_PYTHON = {
    "archive_path": "/old/archive",
    "account_id": "4242",
    "embedder": "e5",
    "k": 12,
    "centered": True,
    "tau": None,
    "delta": None,
    "merges": {"3": 1},
    "renames": {"1": "كورة · 3arabi"},
    "rejected": [4],
    "category_marks": {"-1": "delete", "2": "keep"},
    "post_marks": {"949588777757008272": "keep"},
    "brand": "tech, برمجة, 3ayez",
    "llm_preset": "Ollama (local)",
    "llm_base_url": "http://127.0.0.1:11434",
    "llm_model": "qwen3:8b",
    "llm_focus": "tech",
    "taxonomy": None,
    "labels": {},
    "llm_category_marks": {"Tech": "delete"},
    "relevance_marks": {"off_topic": "delete"},
    "version": 1,
}
V1_CORE = {
    "version": 1,
    "archive": {"fingerprint": "00112233aabbccdd", "post_count": 200, "account_id": "4242", "username": "erase_test"},
    "k": 12,
    "tau": 0.82,
    "delta": 0.03,
    "merged": [[1, 5, 7], [2, 9]],
    "rejected": [4],
    "names": {"0": "Rust", "2": "قهوة · ahwa"},
    "category_decisions": {"0": "keep", "2": "delete", "-1": "delete"},
    "post_decisions": {"1041702336155760906": "keep"},
    "brand": {"description": "tech + faith · تقنية"},
    "created_at": "2026-12-01T00:00:00Z",
    "updated_at": "2026-12-13T00:00:00Z",
}
# (filter, why) pairs: Arabic folding, Arabizi, mixed text, entities, @ and #.
QUERIES = [
    PostFilter(),
    PostFilter(sort=PostSort.OLDEST),
    PostFilter(sort=PostSort.MOST_LIKED),
    PostFilter(category=0, sort=PostSort.OLDEST),
    PostFilter(category=3, kinds=[PostKind.POST, PostKind.REPLY]),
    PostFilter(kinds=[PostKind.REPOST]),
    PostFilter(relevance=[Relevance.OFF_TOPIC, Relevance.BORDERLINE], sort=PostSort.MOST_LIKED),
    PostFilter(query="انا"),
    PostFilter(query="الماتش"),
    PostFilter(query="#الماتش"),
    PostFilter(query="اكثروا الصلاة"),
    PostFilter(query="ريموت  نص"),
    PostFilter(query="3ALA2A"),
    PostFilter(query="EL kanaba"),
    PostFilter(query="diet في"),
    PostFilter(query="> everything"),
    PostFilter(query="@menna_notes"),
    PostFilter(query="في", category=2, sort=PostSort.OLDEST),
    PostFilter(query="no such words here"),
]
UTC_OFFSETS = (0.0, 2.0, 5.5, -7.0)


def _label(pid: str, cluster: int) -> PostLabel | None:
    """A deterministic fake label from the post id and its cluster at k=12: some posts stay unlabeled or unclassified."""
    digit = int(pid[-3])
    if digit == 7:
        return None
    if digit == 3:
        return PostLabel(categories=[], has_topic=True, source=LabelSource.UNCLASSIFIED, error=ErrorCode.LLM_TIMEOUT)
    if cluster < 0:
        return PostLabel(categories=[NO_TOPIC_NAME], has_topic=False, source=LabelSource.RULE)
    first = cluster % len(CATEGORIES)
    names = [CATEGORIES[first][0]]
    if int(pid[-1]) % 5 == 0:
        names.append(CATEGORIES[(first + 1) % len(CATEGORIES)][0])
    return PostLabel(
        categories=names,
        has_topic=True,
        relevance=list(Relevance)[(cluster + int(pid[-1])) % 3],
        confidence=list(Confidence)[int(pid[-2]) % 3],
        source=LabelSource.LLM,
    )


def fixed_state(archive: Archive, clusters: dict[str, int]) -> ReviewState:
    """The project state every app golden file comes from: AI labels from the clusters, marks, and cluster edits."""
    ids = [p.id for p in archive.posts]
    taxonomy = Taxonomy(
        categories=[
            *(Category(name=n, description=d, group_ids=[i, i + 5]) for i, (n, d) in enumerate(CATEGORIES)),
            Category(name=NO_TOPIC_NAME, description="No real topic", builtin=True),
        ],
        groups=[
            NamedGroup(id=0, size=40, name="Matches", description="Football talk", coherent=True),
            NamedGroup(id=1, size=3, name="Odds and ends", description="", coherent=False),
        ],
        provider="ollama@127.0.0.1",
        model="qwen3:8b",
    )
    labels = {pid: lab for pid in ids if (lab := _label(pid, clusters[pid])) is not None}
    return ReviewState(
        archive_path="fixtures/synthetic/small",
        account_id=archive.account_id,
        username=archive.username,
        fingerprint=ProjectRepository.fingerprint(ids),
        post_count=len(ids),
        embedder="e5-small",
        k=K_MAIN,
        tau=0.82,
        delta=0.03,
        merges={5: 1},
        renames={1: "كورة · 3arabi"},
        rejected=[4],
        category_marks={-1: Mark.DELETE, 1: Mark.KEEP},
        post_marks={ids[0]: Mark.KEEP, ids[5]: Mark.DELETE, ids[17]: Mark.DELETE},
        brand="tech, كورة, 3ayez",
        llm_preset="Ollama (local)",
        llm_base_url="http://127.0.0.1:11434",
        llm_model="qwen3:8b",
        llm_focus="Tech and football, مش السياسة",
        taxonomy=taxonomy,
        labels=labels,
        llm_category_marks={"Humor · نكت": Mark.DELETE, "Football · كورة": Mark.KEEP},
        relevance_marks={Relevance.OFF_TOPIC: Mark.DELETE},
        created_at="2026-12-19T10:00:00Z",
        updated_at="2026-12-19T10:00:00Z",
    )


def write_app_goldens(
    archive: Archive, out: Path, insights: InsightsSettings, write: Callable[[str, object], None]
) -> None:
    """Project v2, browse, story and review outputs for a fixed state. Needs categories-k12.json, not the model."""
    clusters: dict[str, int] = json.loads((out / "categories-k12.json").read_text(encoding="utf-8"))
    project = out / "project_v2.json"
    ExportRepository.write_text(project, ProjectRepository.dumps(fixed_state(archive, clusters)), overwrite=True)
    # Everything below runs on the state as read back, which is what the TypeScript side does.
    state = ProjectRepository.load(project)
    posts = archive.posts
    for name, v1 in (("project_v1_python.json", V1_PYTHON), ("project_v1_core.json", V1_CORE)):
        ExportRepository.write_text(out / name, json.dumps(v1, indent=2, ensure_ascii=False) + "\n", overwrite=True)
        migrated = ProjectRepository.load(out / name)
        ExportRepository.write_text(
            out / name.replace(".json", ".v2.json"), ProjectRepository.dumps(migrated), overwrite=True
        )

    lens = BrowseService.ai_lens(posts, state)
    topic_ids = lens.topic_ids()
    cluster_lens = BrowseService.cluster_lens(clusters, {-1: "No text", **{c: f"Group {c}" for c in range(K_MAIN)}})
    write(
        "browse.json",
        {
            "lens": lens,
            "topic_ids": topic_ids,
            "profiles": BrowseService.profiles(posts, lens, state.labels),
            "queries": [
                {"filter": f, "ids": [p.id for p in BrowseService.posts(posts, lens, state.labels, f)]} for f in QUERIES
            ],
            "cluster_lens": cluster_lens,
            "cluster_profiles": BrowseService.profiles(posts, cluster_lens, {}),
        },
    )

    eras = InsightsService.eras(posts, topic_ids, insights)
    rising, faded = StoryService.trends(posts, topic_ids)
    write(
        "story.json",
        {
            "eras": eras,
            "highlights": {f"{o:g}": StoryService.highlights(posts, topic_ids, eras, o) for o in UTC_OFFSETS},
            "hour_weekday": {f"{o:g}": StoryService.hour_weekday(posts, o) for o in UTC_OFFSETS},
            "trends": {"rising": rising, "faded": faded},
            "era_top": [e_top.id if (e_top := StoryService.era_top_post(posts, topic_ids, e)) else None for e in eras],
        },
    )

    ids = [p.id for p in posts]
    decisions = TaxonomyService.decide(ids, state)
    summaries = TaxonomyService.summaries(state, 3)
    queue = TaxonomyService.review_queue(ids, state)
    pending = TaxonomyService.unclassified(ids, state)
    # Edits run on a copy: rename, then merge, then hide, then the marks again.
    edited = ProjectRepository.load(project)
    TaxonomyService.rename(edited, "Tech", "تقنية · tech")
    TaxonomyService.merge(edited, "Humor · نكت", "3ayesh el youm")
    dropped = TaxonomyService.drop(edited, "Faith · دين")
    after = TaxonomyService.decide(ids, edited)
    write(
        "review.json",
        {
            "decisions": decisions,
            "selected": [pid for pid in ids if decisions[pid] == Mark.DELETE],
            "summaries": summaries,
            "review_queue": queue,
            "unclassified": pending,
            "edited": {
                "taxonomy": edited.taxonomy,
                "labels": dict(sorted(edited.labels.items(), key=lambda kv: (len(kv[0]), kv[0]))),
                "llm_category_marks": dict(sorted(edited.llm_category_marks.items())),
                "dropped": dropped,
                "decisions": after,
                "selected": [pid for pid in ids if after[pid] == Mark.DELETE],
            },
        },
    )

    cats = {pid: [clusters[pid]] for pid in ids}
    cluster_decisions = ReviewService.decide(ids, cats, state)
    write("review-clusters.json", {"decisions": cluster_decisions})


def write_topic_goldens(
    raw: AnyFloatMatrix,
    rows_by_k: dict[int, IntVector],
    client: EmbeddingClient,
    cache_dir: Path,
    settings: Settings,
    out: Path,
    write: Callable[[str, object], None],
) -> None:
    """Raw topic line vectors, and the topic id of every category at each k (contracts: built-in topic names)."""
    topics = ResourceRepository.load_topics(settings.paths.resources_dir).topics
    lines = TopicNamingService.line_vectors(client, topics, cache_dir)
    ExportRepository.write_bytes(
        out / "topic_embeddings.f32", np.ascontiguousarray(lines, dtype="<f4").tobytes(), overwrite=True
    )
    vectors = TopicNamingService.topic_vectors(lines, topics)
    for k, rows in rows_by_k.items():
        named = TopicNamingService.category_topics(raw, rows, vectors)
        write(f"topics-k{k}.json", {str(c): topics[t].id for c, t in named.items()})


def embedding_client(settings: Settings, offline: bool) -> EmbeddingClient:
    """The e5 model, or the offline stand-in for smoke tests."""
    return OfflineEmbeddingClient(settings.embedding.dim) if offline else E5EmbeddingClient(settings.embedding)


def write_cluster_cap_goldens(
    archive: Archive, client: EmbeddingClient, cache_dir: Path, settings: Settings, cap: int, out: Path
) -> None:
    """Raw embeddings plus the category of every post when clustering is capped (contracts: above the cap)."""
    out.mkdir(parents=True, exist_ok=True)
    clustering = settings.clustering.model_copy(update={"sample_cap": cap})
    a = AnalysisService.analyze(archive, client, cache_dir, clustering)
    sample = a.sample_rows
    if sample is None:
        raise SystemExit(f"{a.n} embedded posts fit under --cluster-cap {cap}; pick a smaller cap")
    post_ids = [p.id for p in archive.posts]
    ExportRepository.write_text(out / "embedding_ids.json", ExportService.json_file(a.embedded_ids), overwrite=True)
    ExportRepository.write_bytes(
        out / "embeddings.f32", np.ascontiguousarray(a.embeddings, dtype="<f4").tobytes(), overwrite=True
    )
    for k in KS:
        rows = AnalysisService.cut_rows(a, k)
        by_id = ClusteringService.assign_all(post_ids, a.embedded_ids, rows.tolist())
        ExportRepository.write_text(out / f"categories-k{k}.json", ExportService.json_file(by_id), overwrite=True)
    meta = {"cap": cap, "embedded": a.n, "sample": len(sample), "ks": list(KS), "model": client.name}
    ExportRepository.write_text(out / "meta.json", ExportService.json_file(meta), overwrite=True)
    print(f"Wrote cluster-cap golden files for {a.n} embedded posts (cap {cap}) to {out}")


def main() -> int:
    settings = Settings()
    root = settings.paths.resources_dir.parent
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--archive", default=str(root / "fixtures" / "synthetic" / "small"))
    ap.add_argument("--out", default=str(root / "fixtures" / "golden"))
    ap.add_argument(
        "--cache-dir", default=str(PROTOTYPE / ".erase" / "cache"), help="embedding cache (kept out of fixtures/)"
    )
    ap.add_argument(
        "--app-only",
        action="store_true",
        help="write only the browse, story, review and project golden files (no embedding model needed)",
    )
    ap.add_argument(
        "--offline",
        action="store_true",
        help="use the offline stand-in embedder (smoke test only; never for real golden files)",
    )
    ap.add_argument(
        "--cluster-cap",
        type=int,
        help="write only the clustering-above-the-cap golden files into <out>/cluster-cap (needs the model)",
    )
    args = ap.parse_args()

    archive_path, out = Path(args.archive), Path(args.out)
    if not archive_path.exists():
        print(f"No archive at {archive_path}. Generate it first: python3 tools/synthetic/generate.py", file=sys.stderr)
        return 1
    out.mkdir(parents=True, exist_ok=True)
    defaults = ResourceRepository.load_shared_defaults(settings.paths.resources_dir)
    lexicon = TextService.lexicon(ResourceRepository.load_word_lists(settings.paths.resources_dir))
    created_at = ExportService.now_iso()

    # Golden files are regenerated in place, so replacing them is the point.
    def write(name: str, data: object) -> None:
        ExportRepository.write_text(out / name, ExportService.json_file(data), overwrite=True)

    archive = ArchiveService.load(archive_path, lexicon, settings.upload)
    if args.cluster_cap is not None:
        write_cluster_cap_goldens(
            archive,
            embedding_client(settings, args.offline),
            Path(args.cache_dir),
            settings,
            args.cluster_cap,
            out / "cluster-cap",
        )
        return 0
    if args.app_only:
        write_app_goldens(archive, out, settings.insights, write)
        print(f"Wrote the app golden files for {len(archive.posts)} posts to {out}")
        return 0
    client = embedding_client(settings, args.offline)
    a = AnalysisService.analyze(archive, client, Path(args.cache_dir), settings.clustering)
    post_ids = [p.id for p in archive.posts]

    write("posts.json", archive.posts)
    write("embedding_ids.json", a.embedded_ids)
    ExportRepository.write_bytes(
        out / "embeddings.f32", np.ascontiguousarray(a.embeddings, dtype="<f4").tobytes(), overwrite=True
    )
    # Raw embeddings above; the tree, cuts and scores below use language-centered vectors.
    write("centering.json", CenteringService.summary(a.centering))
    write("linkage.json", ClusteringService.linkage_rows(a.tree))

    rows_by_k = {}
    for k in KS:
        rows = AnalysisService.cut_rows(a, k)
        rows_by_k[k] = rows
        write(f"categories-k{k}.json", ClusteringService.assign_all(post_ids, a.embedded_ids, rows.tolist()))

    write_topic_goldens(a.embeddings, rows_by_k, client, Path(args.cache_dir), settings, out, write)
    rows = rows_by_k[K_MAIN]
    texts = [p.clean_text for p in a.embedded_posts()]
    labels = LabelService.label_categories(
        texts, rows.tolist(), lexicon, settings.clustering.top_terms, all_categories=sorted(set(rows.tolist()))
    )
    write(f"labels-k{K_MAIN}.json", {str(c): terms for c, terms in labels.items()})

    # Centered vectors, default tau/delta, nothing rejected.
    scores = ScoringService.score_posts(a.centered, rows, settings.scoring.tau, settings.scoring.delta)
    write(f"scores-k{K_MAIN}.json", dict(zip(a.embedded_ids, scores, strict=True)))

    by_row = dict(zip(a.embedded_ids, ScoringService.primary(scores), strict=True))
    primary = {pid: by_row.get(pid, -1) for pid in post_ids}
    write(f"eras-k{K_MAIN}.json", InsightsService.eras(archive.posts, primary, settings.insights))

    selected = [pid for pid in post_ids if primary[pid] == 1]
    write("selection-example.json", ExportService.selection(archive, selected, generated_at=created_at))
    ExportRepository.write_text(
        out / "filtered-tweets-example.js", ExportService.filtered_archive(archive, selected), overwrite=True
    )

    libs = ["numpy", "scipy", "scikit-learn", "sentence-transformers", "transformers", "torch"]
    resolved = archive_path.resolve()
    write(
        "meta.json",
        {
            "model": client.name,
            "embedding_dim": int(a.embeddings.shape[1]),
            "defaults": defaults.model_dump(),
            "ks": list(KS),
            "embeddings_f32": "raw model output (not centered)",
            "centered": [
                "linkage.json",
                "categories-k*.json",
                "scores-k12.json",
                "eras-k12.json",
                "selection-example.json",
            ],
            "archive": str(resolved.relative_to(root)) if resolved.is_relative_to(root) else archive_path.name,
            "counts": {"posts": len(archive.posts), "embedded": a.n, "selection_example": len(selected)},
            "python": platform.python_version(),
            "libraries": {name: version(name) for name in libs},
            "created_at": created_at,
        },
    )
    write_app_goldens(archive, out, settings.insights, write)
    print(f"Wrote golden files for {len(archive.posts)} posts ({a.n} embedded) to {out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
