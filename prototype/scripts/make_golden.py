"""Writes the golden files (contracts section 9) from fixtures/synthetic/small.

    uv run python scripts/make_golden.py [--archive PATH] [--out PATH]

Needs the embedding model (downloaded from Hugging Face on first run).
"""

import argparse
import platform
import sys
from importlib.metadata import version
from pathlib import Path

import numpy as np

from erase_proto.clients.embedding_client import E5EmbeddingClient, EmbeddingClient, OfflineEmbeddingClient
from erase_proto.config import Settings
from erase_proto.repositories.export_repository import ExportRepository
from erase_proto.repositories.resource_repository import ResourceRepository
from erase_proto.services.analysis_service import AnalysisService
from erase_proto.services.archive_service import ArchiveService
from erase_proto.services.centering_service import CenteringService
from erase_proto.services.clustering_service import ClusteringService
from erase_proto.services.export_service import ExportService
from erase_proto.services.insights_service import InsightsService
from erase_proto.services.label_service import LabelService
from erase_proto.services.scoring_service import ScoringService
from erase_proto.services.text_service import TextService

KS = (5, 12, 20)
K_MAIN = 12
PROTOTYPE = Path(__file__).resolve().parents[1]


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
        "--offline",
        action="store_true",
        help="use the offline stand-in embedder (smoke test only; never for real golden files)",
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
    client: EmbeddingClient = (
        OfflineEmbeddingClient(settings.embedding.dim) if args.offline else E5EmbeddingClient(settings.embedding)
    )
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
        rows = ClusteringService.cut(a.tree, a.n, k)
        rows_by_k[k] = rows
        write(f"categories-k{k}.json", ClusteringService.assign_all(post_ids, a.embedded_ids, rows.tolist()))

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
    write(f"eras-k{K_MAIN}.json", InsightsService.eras(archive.posts, primary, settings.insights.era_min_posts))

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
    print(f"Wrote golden files for {len(archive.posts)} posts ({a.n} embedded) to {out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
