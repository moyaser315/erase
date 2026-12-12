import math
from collections import Counter
from collections.abc import Iterable, Sequence

from erase_proto.schemas.text import Lexicon
from erase_proto.services.text_service import TextService


class LabelService:
    """Category labels with c-TF-IDF (contracts section 5)."""

    @staticmethod
    def category_term_counts(
        texts: Sequence[str], categories: Sequence[int], lexicon: Lexicon
    ) -> dict[int, Counter[str]]:
        """Token counts per category. Posts with a negative category are ignored."""
        counts: dict[int, Counter[str]] = {}
        for text, cat in zip(texts, categories, strict=True):
            if cat < 0:
                continue
            counts.setdefault(int(cat), Counter()).update(TextService.label_tokens(text, lexicon))
        return counts

    @staticmethod
    def ctfidf_scores(counts: dict[int, Counter[str]]) -> dict[int, dict[str, float]]:
        """score(t, c) = tf(t, c) * ln(1 + A / f(t)), A = average total token count per category."""
        if not counts:
            return {}
        totals = {c: sum(cnt.values()) for c, cnt in counts.items()}
        overall: Counter[str] = Counter()
        for cnt in counts.values():
            overall.update(cnt)
        avg = sum(totals.values()) / len(counts)
        scores: dict[int, dict[str, float]] = {}
        for c, cnt in counts.items():
            total = totals[c]
            scores[c] = {t: (n / total) * math.log(1 + avg / overall[t]) for t, n in cnt.items()} if total else {}
        return scores

    @staticmethod
    def top_terms(scores: dict[str, float], n: int) -> list[str]:
        """Highest score first; ties alphabetical (code point order)."""
        return [t for t, _ in sorted(scores.items(), key=lambda kv: (-kv[1], kv[0]))[:n]]

    @staticmethod
    def label_categories(
        texts: Sequence[str],
        categories: Sequence[int],
        lexicon: Lexicon,
        n_terms: int,
        all_categories: Iterable[int] = (),
    ) -> dict[int, list[str]]:
        """{category: top terms}. all_categories adds categories without posts; they count toward A."""
        counts = LabelService.category_term_counts(texts, categories, lexicon)
        for c in all_categories:
            if c >= 0:
                counts.setdefault(int(c), Counter())
        scores = LabelService.ctfidf_scores(counts)
        return {c: LabelService.top_terms(scores[c], n_terms) for c in sorted(scores)}
