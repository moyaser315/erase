from collections.abc import Mapping, Sequence

from erase_proto.enums.review import Mark
from erase_proto.schemas.analysis import PostScores
from erase_proto.schemas.review import ReviewState


class ReviewService:
    """Review rules: merges, and keep or delete per post."""

    @staticmethod
    def has_category_edits(state: ReviewState) -> bool:
        """True when merges, names, rejections or category marks exist."""
        return bool(state.merges or state.renames or state.rejected or state.category_marks)

    @staticmethod
    def reset_categories(state: ReviewState) -> None:
        """Clear category edits; they belong to one cut. Post marks stay."""
        state.merges.clear()
        state.renames.clear()
        state.rejected.clear()
        state.category_marks.clear()

    @staticmethod
    def merge(state: ReviewState, source: int, target: int) -> None:
        """Merge source into target. The target inherits the source's mark when it has none."""
        if source == target:
            return
        state.merges[source] = target
        if source in state.category_marks and target not in state.category_marks:
            state.category_marks[target] = state.category_marks[source]
        state.category_marks.pop(source, None)
        state.renames.pop(source, None)
        if source in state.rejected:
            state.rejected.remove(source)

    @staticmethod
    def decide(
        post_ids: Sequence[str], post_categories: Mapping[str, Sequence[int]], state: ReviewState
    ) -> dict[str, Mark]:
        """The post's own mark wins; otherwise its primary category's mark (-1 for no text); otherwise keep."""
        out = {}
        for pid in post_ids:
            if pid in state.post_marks:
                out[pid] = state.post_marks[pid]
                continue
            cats = post_categories.get(pid) or [-1]
            out[pid] = state.category_marks.get(cats[0], Mark.KEEP)
        return out

    @staticmethod
    def borderline(
        post_ids: Sequence[str], post_scores: Mapping[str, PostScores], state: ReviewState, tau: float
    ) -> list[str]:
        """Posts without an own mark whose categories carry conflicting marks, or whose primary is marked
        delete with a weak fit (best similarity below tau)."""
        out = []
        for pid in post_ids:
            if pid in state.post_marks:
                continue
            sc = post_scores.get(pid)
            if not sc:
                continue
            marks = {state.category_marks.get(int(c)) for c, _ in sc} - {None}
            primary_mark = state.category_marks.get(int(sc[0][0]))
            if len(marks) > 1 or (primary_mark == Mark.DELETE and sc[0][1] < tau):
                out.append(pid)
        return out
