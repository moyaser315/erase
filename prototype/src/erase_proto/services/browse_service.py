from collections import Counter
from collections.abc import Mapping, Sequence

from erase_proto.enums.browse import LensSource, PostSort
from erase_proto.enums.llm import Relevance
from erase_proto.enums.post import LangClass
from erase_proto.schemas.archive import Post
from erase_proto.schemas.browse import CategoryLens, CategoryProfile, PostFilter
from erase_proto.schemas.categories import PostLabel
from erase_proto.schemas.review import ReviewState
from erase_proto.schemas.validation import is_x_handle, is_x_id
from erase_proto.services.text_service import TextService

UNLABELED = -2
_UNLABELED_NAME = "Unlabeled"


class BrowseService:
    """Categories as one lens over the posts, and the posts and numbers of each category."""

    @staticmethod
    def ai_lens(posts: Sequence[Post], state: ReviewState) -> CategoryLens:
        """The AI categories: each post in its best category. Posts without a label go to Unlabeled."""
        if state.taxonomy is None:
            raise ValueError("ai_lens needs a taxonomy")
        cats = state.taxonomy.categories
        index = {c.name: i for i, c in enumerate(cats)}
        primary: dict[str, int] = {}
        for p in posts:
            label = state.labels.get(p.id)
            best = label.categories[0] if label is not None and label.categories else None
            primary[p.id] = index.get(best, UNLABELED) if best is not None else UNLABELED
        names = {i: c.name for i, c in enumerate(cats)}
        builtin = [i for i, c in enumerate(cats) if c.builtin]
        if UNLABELED in primary.values():
            names[UNLABELED] = _UNLABELED_NAME
            builtin.append(UNLABELED)
        return CategoryLens(
            source=LensSource.AI,
            primary=primary,
            names=names,
            descriptions={i: c.description for i, c in enumerate(cats)},
            builtin=builtin,
        )

    @staticmethod
    def cluster_lens(
        primary: Mapping[str, int], names: Mapping[int, str], background: Sequence[int] = ()
    ) -> CategoryLens:
        """The embedding clusters; -1 (no text) is built in and background ids are everyday chatter."""
        return CategoryLens(
            source=LensSource.CLUSTERS,
            primary=dict(primary),
            names=dict(names),
            builtin=[-1],
            background=list(background),
        )

    @staticmethod
    def post_url(username: str, post: Post) -> str | None:
        """Link to the post on X, only when the handle and id are valid; a repost opens through its own id."""
        if not is_x_handle(username) or not is_x_id(post.id):
            return None
        return f"https://x.com/{username}/status/{post.id}"

    @staticmethod
    def fold(text: str) -> str:
        """Text for search: entities decoded, Arabic letters folded, case folded, # and @ dropped."""
        return TextService.normalize_arabic(TextService.unescape_entities(text)).casefold().replace("#", "")

    @staticmethod
    def posts(posts: Sequence[Post], lens: CategoryLens, labels: Mapping[str, PostLabel], f: PostFilter) -> list[Post]:
        """The posts matching the filter, in its order. Relevance filters only apply to AI labels."""
        terms = BrowseService.fold(f.query).replace("@", "").split()
        wanted_rel = set(f.relevance)
        wanted_kinds = set(f.kinds)
        out = []
        for p in posts:
            if f.category is not None and lens.primary.get(p.id) != f.category:
                continue
            if wanted_kinds and p.kind not in wanted_kinds:
                continue
            if wanted_rel:
                label = labels.get(p.id)
                if label is None or label.relevance not in wanted_rel:
                    continue
            if terms:
                folded = BrowseService.fold(p.text).replace("@", "")
                if not all(t in folded for t in terms):
                    continue
            out.append(p)
        if f.sort == PostSort.OLDEST:
            return sorted(out, key=lambda p: (p.created_at, int(p.id)))
        if f.sort == PostSort.MOST_LIKED:
            return sorted(out, key=lambda p: (-p.likes, -p.reposts, p.created_at))
        return sorted(out, key=lambda p: (p.created_at, int(p.id)), reverse=True)

    @staticmethod
    def profiles(posts: Sequence[Post], lens: CategoryLens, labels: Mapping[str, PostLabel]) -> list[CategoryProfile]:
        """One profile per category that has posts: most posts first, built-ins last."""
        by_cat: dict[int, list[Post]] = {}
        for p in posts:
            by_cat.setdefault(lens.primary.get(p.id, UNLABELED), []).append(p)
        total = len(posts) or 1
        out = []
        for cid, ps in by_cat.items():
            per_year = Counter(int(p.created_at[:4]) for p in ps)
            rel: dict[Relevance, int] = dict.fromkeys(Relevance, 0)
            for p in ps:
                label = labels.get(p.id)
                if label is not None and label.relevance is not None:
                    rel[label.relevance] += 1
            langs: dict[LangClass, int] = dict.fromkeys(LangClass, 0)
            for p in ps:
                langs[p.lang_class] += 1
            dates = sorted(p.created_at[:10] for p in ps)
            out.append(
                CategoryProfile(
                    id=cid,
                    name=lens.names.get(cid, _UNLABELED_NAME),
                    description=lens.descriptions.get(cid, ""),
                    builtin=cid in lens.builtin,
                    count=len(ps),
                    share=round(len(ps) / total, 6),
                    first=dates[0],
                    last=dates[-1],
                    per_year=dict(sorted(per_year.items())),
                    peak_year=min(per_year, key=lambda y: (-per_year[y], y)),
                    likes=sum(p.likes for p in ps),
                    relevance=rel,
                    languages=langs,
                )
            )
        return sorted(out, key=lambda c: (c.builtin, -c.count, c.name))
