"""Writes the LLM golden files (fixtures/golden/llm) from fixtures/synthetic/small.

    uv run python scripts/make_llm_golden.py [--archive PATH] [--out PATH]

The TypeScript core (`packages/core/src/llm`) must produce the same prompts, schemas, batch messages, cache
keys, rule results and estimates, byte for byte. Needs no model and no network.
"""

import argparse
import json
import sys
import tempfile
from pathlib import Path

from erase_proto.clients.llm.base import provider_schema
from erase_proto.config import Settings
from erase_proto.enums.llm import ProviderKind
from erase_proto.enums.post import LangClass, PostKind
from erase_proto.repositories.resource_repository import ResourceRepository
from erase_proto.schemas.archive import Archive, Post
from erase_proto.schemas.categories import Category, DiscoveryGroup, LlmPrices, NamedGroup, PostItem, Taxonomy
from erase_proto.schemas.llm import NO_TOPIC, NO_TOPIC_DESCRIPTION, GroupNameReply, LlmConnection
from erase_proto.schemas.settings import LlmSettings
from erase_proto.services.archive_service import ArchiveService
from erase_proto.services.classification_service import (
    PROMPT_VERSION,
    ClassificationService,
    _key,
    _Pending,
    _reply_model,
    _user_message,
)
from erase_proto.services.llm_run_service import LlmRunService
from erase_proto.services.naming_service import NAMING_SYSTEM, TAXONOMY_SYSTEM, NamingService, _taxonomy_model
from erase_proto.services.text_service import TextService
from erase_proto.services.topic_rule_service import TopicRuleService

FOCUS = "AI engineering والذكاء الاصطناعي"
# Texts for the rule golden: laughter, shares, links, mentions, hashtags and real content in Arabic, Arabizi, English.
RULE_TEXTS = [
    "هههههه",
    "😂😂😂",
    "hahaha",
    "lool",
    "via @YouTube",
    "عبر @قناة",
    "#رمضان @friend",
    "12345 !!!",
    "ana 3ayez a5las el project",
    "الماتش كان جامد النهارده",
    "hahaha el match kan gamed",
    "Shipping a RAG pipeline today",
    "هههه الموديل ده بيهلوس",
    "",
]
PROVIDERS = [
    ("Ollama", ProviderKind.OLLAMA, "http://localhost:11434", "qwen3:14b", True, 1),
    ("Anthropic", ProviderKind.ANTHROPIC, "https://api.anthropic.com", "claude-haiku-5-5", False, 4),
    ("Custom", ProviderKind.OPENAI_COMPATIBLE, "https://user:pw@Example.com:8443/v1", "gpt-x", False, 4),
]


def taxonomy() -> Taxonomy:
    """A small taxonomy with an Arabic category and a name that looks like a placeholder."""
    return Taxonomy(
        categories=[
            Category(name="AI and coding", description="LLMs, code, bugs and tools"),
            Category(name="Football", description="Matches, clubs and players"),
            Category(name="الإيمان والدعاء", description="دعاء وصلاة and {no_topic} reminders"),
            Category(name="Daily life and humor", description="Food, family, jokes"),
            Category(name=NO_TOPIC, description=NO_TOPIC_DESCRIPTION, builtin=True),
        ]
    )


def sample_posts(archive: Archive) -> list[Post]:
    """Two posts of each language class, a self-reply with its parent, and a post with quotes."""
    chosen: list[Post] = []
    for lang in (LangClass.ARABIC, LangClass.ARABIZI, LangClass.LATIN):
        chosen += [p for p in archive.posts if p.lang_class == lang and p.clean_text][:2]
    chosen += [p for p in archive.posts if ClassificationService.own_parent(p, archive) is not None][:2]
    chosen += [p for p in archive.posts if p.kind == PostKind.REPOST and p.clean_text][:1]
    chosen += [p for p in archive.posts if '"' in p.clean_text or "\\" in p.clean_text][:1]
    return list({p.id: p for p in chosen}.values())


def connection(spec: tuple[str, ProviderKind, str, str, bool, int]) -> LlmConnection:
    name, kind, base_url, model, local, concurrency = spec
    return LlmConnection(preset=name, kind=kind, base_url=base_url, model=model, local=local, concurrency=concurrency)


def groups_of(archive: Archive, llm: LlmSettings) -> list[DiscoveryGroup]:
    """Three groups made of the first posts, standing in for discovery output (which needs embeddings)."""
    posts = [p for p in archive.posts if p.clean_text][:30]
    return [
        DiscoveryGroup(
            id=i,
            post_ids=[p.id for p in posts[i::3]],
            samples=[p.clean_text[: llm.sample_chars] for p in posts[i::3][: llm.samples_per_group]],
        )
        for i in range(3)
    ]


def main() -> int:
    settings = Settings()
    root = settings.paths.resources_dir.parent
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--archive", default=str(root / "fixtures" / "synthetic" / "small"))
    ap.add_argument("--out", default=str(root / "fixtures" / "golden" / "llm"))
    args = ap.parse_args()
    archive_path, out = Path(args.archive), Path(args.out)
    if not archive_path.exists():
        print(f"No archive at {archive_path}. Generate it first: python3 tools/synthetic/generate.py", file=sys.stderr)
        return 1
    out.mkdir(parents=True, exist_ok=True)

    llm = settings.llm
    lexicon = TextService.lexicon(ResourceRepository.load_word_lists(settings.paths.resources_dir))
    archive = ArchiveService.load(archive_path, lexicon, settings.upload)
    rules = TopicRuleService.rules(ResourceRepository.load_no_topic_words(settings.paths.resources_dir))
    tax = taxonomy()
    names = tax.names()

    def write(name: str, data: object) -> None:
        text = json.dumps(data, ensure_ascii=False, indent=2) + "\n"
        (out / name).write_text(text, encoding="utf-8")

    # --- prompts ---
    write(
        "prompts.json",
        {
            "prompt_version": PROMPT_VERSION,
            "naming_system": NAMING_SYSTEM,
            "taxonomy_system_template": TAXONOMY_SYSTEM,
            "taxonomy_system_8_14": TAXONOMY_SYSTEM.format(lo=8, hi=14),
            "taxonomy_system_3_5": TAXONOMY_SYSTEM.format(lo=3, hi=5),
            "classification_system": ClassificationService.system_prompt(tax, ""),
            "classification_system_focus": ClassificationService.system_prompt(tax, FOCUS),
            "classification_system_focus_multiline": ClassificationService.system_prompt(tax, "  AI\n\n  \u00a0 كود\t"),
            "taxonomy_fingerprint": tax.fingerprint(),
        },
    )

    # --- schemas, exactly as sent to providers ---
    write(
        "schemas.json",
        {
            "group_name": provider_schema(GroupNameReply),
            "taxonomy_3_groups_2_5": provider_schema(_taxonomy_model([0, 1, 2], 2, 5)),
            "taxonomy_1_group_1_1": provider_schema(_taxonomy_model([7], 1, 1)),
            "labels_3_posts": provider_schema(_reply_model(3, names, False)),
            "labels_3_posts_relevance": provider_schema(_reply_model(3, names, True)),
            "labels_1_post_arabic_names": provider_schema(_reply_model(1, ["الإيمان والدعاء", NO_TOPIC], True)),
            "category_names": names,
        },
    )

    # --- messages and cache keys for real posts of the synthetic archive ---
    posts = sample_posts(archive)
    items: list[PostItem] = [ClassificationService.item(p, archive, llm) for p in posts]
    pending = [_Pending(post_ids=[p.id], item=item, key="") for p, item in zip(posts, items, strict=True)]
    groups = groups_of(archive, llm)
    named = [
        NamedGroup(id=g.id, size=len(g.post_ids), name=n, description=f"Posts about {n.lower()}.", coherent=c)
        for g, n, c in zip(groups, ["Football", "الذكاء الاصطناعي", "Daily life"], [True, True, False], strict=True)
    ]
    write(
        "messages.json",
        {
            "post_ids": [p.id for p in posts],
            "items": [item.model_dump(mode="json") for item in items],
            "batch_message": _user_message(pending),
            "naming_message": json.dumps(
                {"posts": [LlmRunService.one_line(s) for s in groups[0].samples]}, ensure_ascii=False
            ),
            "groups": [g.model_dump(mode="json") for g in groups],
            "taxonomy_listing": NamingService.taxonomy_listing(named),
            "named_groups": [g.model_dump(mode="json") for g in named],
        },
    )
    write(
        "cache-keys.json",
        [
            {
                "provider_id": c.provider_id,
                "model": c.model,
                "focus": focus,
                "keys": [_key(item, tax, focus, c) for item in items],
            }
            for c in (connection(spec) for spec in PROVIDERS)
            for focus in ("", FOCUS)
        ],
    )

    # --- the no-topic rule over the whole archive and over hand-written texts ---
    write(
        "topic-rule.json",
        {
            "texts": [{"text": t, "has_topic": TopicRuleService.text_has_topic(t, rules)} for t in RULE_TEXTS],
            "posts": {p.id: TopicRuleService.has_topic(p, rules) for p in archive.posts},
        },
    )

    # --- estimates, with an empty cache so they do not depend on earlier runs ---
    prices = LlmPrices(input_usd_per_mtok=0.8, output_usd_per_mtok=4.0)
    ollama = connection(PROVIDERS[0])
    anthropic = connection(PROVIDERS[1])
    with tempfile.TemporaryDirectory() as cache_dir:
        post_ids = [p.id for p in archive.posts]
        classification = {
            focus: ClassificationService.estimate(
                archive, post_ids, tax, focus, rules, anthropic, llm, prices, Path(cache_dir)
            ).model_dump(mode="json")
            for focus in ("", FOCUS)
        }
    write(
        "estimates.json",
        {
            "post_ids": [p.id for p in archive.posts],
            "classification": classification,
            "classification_local_no_prices": ClassificationService.estimate(
                archive, post_ids, tax, "", rules, ollama, llm, LlmPrices(), Path(tempfile.mkdtemp())
            ).model_dump(mode="json"),
            "naming": NamingService.estimate(groups, anthropic, llm, prices).model_dump(mode="json"),
        },
    )
    print(f"Wrote LLM golden files to {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
