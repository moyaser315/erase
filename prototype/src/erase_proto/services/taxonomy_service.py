import logging
from collections import Counter
from collections.abc import Sequence

from pydantic import TypeAdapter, ValidationError

from erase_proto.enums.llm import Confidence, LabelSource, Relevance
from erase_proto.enums.review import Mark
from erase_proto.errors import AppError, ErrorCode
from erase_proto.schemas.categories import CategorySummary, ClassificationRun, PostLabel, Taxonomy
from erase_proto.schemas.llm import NO_TOPIC
from erase_proto.schemas.review import ReviewState
from erase_proto.schemas.validation import LabelName

logger = logging.getLogger(__name__)

_CONFIDENCE_ORDER = {Confidence.HIGH: 0, Confidence.MEDIUM: 1, Confidence.LOW: 2, None: 3}
_LABEL_NAME: TypeAdapter[str] = TypeAdapter(LabelName)


class TaxonomyService:
    """The user's AI categories: edits, numbers, marks and decisions."""

    @staticmethod
    def set_taxonomy(state: ReviewState, taxonomy: Taxonomy) -> None:
        """Replace the taxonomy. Labels and category marks belonged to the old one, so they go."""
        state.taxonomy = taxonomy
        state.labels.clear()
        state.llm_category_marks.clear()

    @staticmethod
    def apply_run(state: ReviewState, run: ClassificationRun) -> None:
        """Store a run's labels in the project."""
        state.labels.update(run.labels)

    @staticmethod
    def unclassified(post_ids: Sequence[str], state: ReviewState) -> list[str]:
        """Posts without a label or that the model never labeled, to send again."""
        return [
            pid for pid in post_ids if pid not in state.labels or state.labels[pid].source == LabelSource.UNCLASSIFIED
        ]

    @staticmethod
    def rename(state: ReviewState, old: str, new: str) -> None:
        """Rename a category everywhere: taxonomy, labels and marks. No posts are re-sent. The new name gets the
        same checks as a name the model wrote, since it is shown and sent in prompts the same way."""
        taxonomy = _taxonomy(state)
        category = taxonomy.get(old)
        new = " ".join(new.split())
        if category is None or category.builtin or new == old:
            return
        if not new or new.casefold() in {n.casefold() for n in taxonomy.names()}:
            raise AppError(ErrorCode.CATEGORY_NAME_INVALID)
        try:
            new = _LABEL_NAME.validate_python(new)
        except ValidationError:
            logger.info("Rejected a category name with a character or length a name may not have")
            raise AppError(ErrorCode.CATEGORY_NAME_FORMAT) from None
        category.name = new
        for label in state.labels.values():
            label.categories = [new if c == old else c for c in label.categories]
        if old in state.llm_category_marks:
            state.llm_category_marks[new] = state.llm_category_marks.pop(old)

    @staticmethod
    def merge(state: ReviewState, source: str, target: str) -> None:
        """Move source's posts and groups into target. Target keeps its mark, or inherits source's."""
        taxonomy = _taxonomy(state)
        src, dst = taxonomy.get(source), taxonomy.get(target)
        if src is None or dst is None or src.builtin or source == target:
            return
        dst.group_ids = sorted(set(dst.group_ids) | set(src.group_ids))
        taxonomy.categories.remove(src)
        for label in state.labels.values():
            if source in label.categories:
                _replace(label, source, target)
        mark = state.llm_category_marks.pop(source, None)
        if mark is not None and target not in state.llm_category_marks:
            state.llm_category_marks[target] = mark

    @staticmethod
    def drop(state: ReviewState, name: str) -> list[str]:
        """Remove a category. Posts left with no category lose their label and need classifying again."""
        taxonomy = _taxonomy(state)
        category = taxonomy.get(name)
        if category is None or category.builtin:
            return []
        taxonomy.categories.remove(category)
        state.llm_category_marks.pop(name, None)
        affected = []
        for pid, label in list(state.labels.items()):
            if name not in label.categories:
                continue
            label.categories = [c for c in label.categories if c != name]
            if not label.categories:
                del state.labels[pid]
                affected.append(pid)
        return affected

    @staticmethod
    def summaries(state: ReviewState, samples: int) -> list[CategorySummary]:
        """Count, share, relevance split, unsure posts and samples per category, in taxonomy order."""
        taxonomy = _taxonomy(state)
        by_primary: dict[str, list[str]] = {name: [] for name in taxonomy.names()}
        for pid, label in state.labels.items():
            if label.primary in by_primary:
                by_primary[label.primary].append(pid)
        total = sum(len(ids) for ids in by_primary.values())
        out = []
        for category in taxonomy.categories:
            ids = by_primary[category.name]
            labels = [state.labels[pid] for pid in ids]
            relevance = Counter(label.relevance for label in labels if label.relevance is not None)
            ranked = sorted(ids, key=lambda pid: _CONFIDENCE_ORDER[state.labels[pid].confidence])
            out.append(
                CategorySummary(
                    name=category.name,
                    description=category.description,
                    builtin=category.builtin,
                    count=len(ids),
                    share=len(ids) / total if total else 0.0,
                    relevance={r: relevance.get(r, 0) for r in Relevance},
                    low_confidence=sum(1 for label in labels if label.confidence == Confidence.LOW),
                    sample_ids=ranked[:samples],
                )
            )
        return out

    @staticmethod
    def review_queue(post_ids: Sequence[str], state: ReviewState) -> list[str]:
        """Posts to check by hand: low confidence or unclassified, and not yet marked by the user."""
        return [
            pid
            for pid in post_ids
            if pid in state.labels
            and pid not in state.post_marks
            and (state.labels[pid].confidence == Confidence.LOW or state.labels[pid].source == LabelSource.UNCLASSIFIED)
        ]

    @staticmethod
    def decide(post_ids: Sequence[str], state: ReviewState) -> dict[str, Mark]:
        """The post's own mark wins; then its primary category's mark; then its relevance's mark; else keep."""
        return {pid: _decide_one(pid, state) for pid in post_ids}


def _decide_one(pid: str, state: ReviewState) -> Mark:
    if pid in state.post_marks:
        return state.post_marks[pid]
    label = state.labels.get(pid)
    if label is None:
        return Mark.KEEP
    if label.primary is not None and label.primary in state.llm_category_marks:
        return state.llm_category_marks[label.primary]
    if label.relevance is not None and label.relevance in state.relevance_marks:
        return state.relevance_marks[label.relevance]
    return Mark.KEEP


def _taxonomy(state: ReviewState) -> Taxonomy:
    if state.taxonomy is None:
        raise AppError(ErrorCode.TAXONOMY_MISSING)
    return state.taxonomy


def _replace(label: PostLabel, source: str, target: str) -> None:
    merged: list[str] = []
    for c in label.categories:
        name = target if c == source else c
        if name not in merged:
            merged.append(name)
    label.categories = merged
    if NO_TOPIC in merged and len(merged) > 1:
        label.categories = [c for c in merged if c != NO_TOPIC]
    label.has_topic = label.categories != [NO_TOPIC]
