"""Tests for the synthetic archive generator (stdlib unittest).

    python3 -m unittest tools/synthetic/test_generate.py
"""

from __future__ import annotations

import html
import json
import re
import sys
import tempfile
import unittest
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import generate as G  # noqa: E402

REPO_ROOT = HERE.parents[1]
ARABIZI_WORDS = set(json.loads((REPO_ROOT / "resources" / "arabizi.json").read_text(encoding="utf-8")))
PREFIXES = {
    "data/tweets.js": "window.YTD.tweets.part0 = ",
    "data/like.js": "window.YTD.like.part0 = ",
    "data/account.js": "window.YTD.account.part0 = ",
    "data/deleted-tweets.js": "window.YTD.deleted_tweets.part0 = ",
}
DIGITS = re.compile(r"^(0|[1-9][0-9]*)$")
CREATED_RE = re.compile(r"^(Mon|Tue|Wed|Thu|Fri|Sat|Sun) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) "
                        r"\d{2} \d{2}:\d{2}:\d{2} \+0000 \d{4}$")
X_LANGS = {"ar", "en", "zxx", "und", "qme", "qam", "qht", "in", "tl", "et", "ht"}


def parse(text: str) -> list:
    return json.loads(text.split("=", 1)[1])


def unescape(text: str) -> str:
    return text.replace("&lt;", "<").replace("&gt;", ">").replace("&amp;", "&")


def kind_of(tweet: dict) -> str:
    if tweet["full_text"].startswith("RT @"):
        return "repost"
    return "reply" if "in_reply_to_status_id_str" in tweet else "post"


# lang_class as defined in the shared spec, to check the text really carries the language.
ARABIC = re.compile(r"[؀-ۿݐ-ݿࢠ-ࣿﭐ-﷿ﹰ-﻿]")
LATIN = re.compile(r"[A-Za-zÀ-ɏ]")
ARABIZI_A = re.compile(r"(?i)\b[a-z]*[a-z][2356789][a-z]*\b")
ARABIZI_B = re.compile(r"(?i)\b[2356789][a-z]+\b")


def clean_text(tweet: dict) -> str:
    text = html.unescape(tweet["full_text"]) if "&" in tweet["full_text"] else tweet["full_text"]
    text = re.sub(r"^RT @\w+: ", "", text)
    text = re.sub(r"https?://\S+", "", text)
    if "in_reply_to_status_id_str" in tweet:
        text = re.sub(r"^(@\w+\s*)+", "", text)
    return " ".join(text.split())


def lang_class(text: str) -> str:
    arabic = len(ARABIC.findall(text))
    latin = len(LATIN.findall(text))
    if arabic + latin < 3:
        return "none"
    if arabic > (arabic + latin) / 2:
        return "arabic"
    tokens = [t.lower() for t in re.findall(r"[^\W_]+", text)]
    if ARABIZI_A.search(text) or ARABIZI_B.search(text) or sum(t in ARABIZI_WORDS for t in tokens) >= 2:
        return "arabizi"
    return "latin"


def snowflake_time(id_str: str) -> datetime:
    ms = (int(id_str) >> 22) + G.TWITTER_EPOCH_MS
    return datetime.fromtimestamp(ms / 1000, tz=timezone.utc)


class ArchiveTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.built = {size: G.build_archive(size) for size in G.SIZES}
        cls.data = {}
        for size, (files, meta) in cls.built.items():
            cls.data[size] = {
                "tweets": [w["tweet"] for w in parse(files["data/tweets.js"])],
                "likes": [w["like"] for w in parse(files["data/like.js"])],
                "account": parse(files["data/account.js"]),
                "deleted": [w["tweet"] for w in parse(files["data/deleted-tweets.js"])],
                "meta": meta,
            }

    # -- format ---------------------------------------------------------------
    def test_deterministic(self):
        for size in G.SIZES:
            again, _ = G.build_archive(size)
            self.assertEqual(again, self.built[size][0], size)

    def test_written_files_match_fixtures(self):
        with tempfile.TemporaryDirectory() as tmp:
            G.write_archives(Path(tmp), list(G.SIZES), verbose=False)
            for size, (files, _) in self.built.items():
                for rel, text in files.items():
                    written = (Path(tmp) / size / rel).read_bytes()
                    self.assertEqual(written, text.encode("utf-8"))
                    committed = G.DEFAULT_OUT / size / rel
                    if committed.exists():
                        self.assertEqual(committed.read_bytes(), written,
                                         f"{committed} is stale; run python3 tools/synthetic/generate.py")

    def test_prefixes_and_wrappers(self):
        for size, (files, _) in self.built.items():
            self.assertEqual(set(files), set(PREFIXES))
            for rel, prefix in PREFIXES.items():
                self.assertTrue(files[rel].startswith(prefix + "["), (size, rel))
            self.assertTrue(all(set(w) == {"tweet"} for w in parse(files["data/tweets.js"])))
            self.assertTrue(all(set(w) == {"like"} for w in parse(files["data/like.js"])))
            self.assertTrue(all(set(w) == {"tweet"} for w in parse(files["data/deleted-tweets.js"])))
            self.assertTrue(all(set(w) == {"account"} for w in parse(files["data/account.js"])))

    def test_account(self):
        for d in self.data.values():
            self.assertEqual(len(d["account"]), 1)
            acc = d["account"][0]["account"]
            self.assertEqual(set(acc), {"email", "createdVia", "username", "accountId", "createdAt",
                                        "accountDisplayName"})
            self.assertTrue(acc["email"].endswith("@example.com"))
            self.assertRegex(acc["accountId"], DIGITS)

    def test_field_types(self):
        for size, d in self.data.items():
            for t in d["tweets"] + d["deleted"]:
                for key in ("id_str", "id", "favorite_count", "retweet_count"):
                    self.assertIsInstance(t[key], str)
                    self.assertRegex(t[key], DIGITS)
                self.assertEqual(t["id"], t["id_str"])
                self.assertRegex(t["created_at"], CREATED_RE)
                self.assertIn(t["lang"], X_LANGS)
                for key in ("retweeted", "favorited", "truncated"):
                    self.assertIs(t[key], False)
                self.assertIn("Twitter", t["source"])
                self.assertEqual(t["edit_info"]["initial"]["editTweetIds"], [t["id_str"]])
                rng = t["display_text_range"]
                self.assertTrue(all(isinstance(x, str) and DIGITS.match(x) for x in rng))
                self.assertLessEqual(int(rng[0]), int(rng[1]))
                self.assertLessEqual(int(rng[1]), len(t["full_text"]))
                ents = t["entities"]
                for group in ("hashtags", "symbols", "user_mentions", "urls"):
                    self.assertIsInstance(ents[group], list)
                for group in ents.values():
                    for e in group:
                        self.assertTrue(all(isinstance(x, str) and DIGITS.match(x) for x in e["indices"]))
                for e in ents["user_mentions"]:
                    self.assertEqual(e["id"], e["id_str"])
                if "in_reply_to_status_id_str" in t:
                    for key in ("in_reply_to_status_id", "in_reply_to_user_id", "in_reply_to_user_id_str",
                                "in_reply_to_screen_name"):
                        self.assertIsInstance(t[key], str)
            for like in d["likes"]:
                self.assertRegex(like["tweetId"], DIGITS)
                self.assertEqual(like["expandedUrl"], f"https://twitter.com/i/web/status/{like['tweetId']}")
                if "fullText" in like:
                    self.assertIsInstance(like["fullText"], str)

    def test_ids_are_snowflakes_matching_created_at(self):
        for d in self.data.values():
            ids = [t["id_str"] for t in d["tweets"] + d["deleted"]]
            self.assertEqual(len(ids), len(set(ids)))
            for t in d["tweets"] + d["deleted"]:
                created = datetime.strptime(t["created_at"], "%a %b %d %H:%M:%S %z %Y")
                delta = (snowflake_time(t["id_str"]) - created).total_seconds()
                self.assertTrue(0 <= delta < 1, (t["id_str"], t["created_at"]))
            self.assertTrue(all(len(i) in (18, 19) for i in ids))
            self.assertTrue(any(len(i) == 19 for i in ids))

    def test_dates_and_order(self):
        for size, d in self.data.items():
            times = [datetime.strptime(t["created_at"], "%a %b %d %H:%M:%S %z %Y") for t in d["tweets"]]
            self.assertEqual(min(times).year, 2018, size)
            self.assertEqual(max(times).year, 2026, size)
            self.assertEqual({t.year for t in times}, set(range(2018, 2027)))
            # Roughly newest first, but not sorted (consumers must sort).
            ids = [int(t["id_str"]) for t in d["tweets"]]
            self.assertGreater(ids[0], ids[-1])
            self.assertNotEqual(ids, sorted(ids, reverse=True))

    # -- consistency ------------------------------------------------------------
    def test_entities_match_text(self):
        for size, d in self.data.items():
            for t in d["tweets"] + d["deleted"]:
                text = t["full_text"]  # indices count the escaped text, as in real archives
                ents = t["entities"]
                for h in ents["hashtags"]:
                    a, b = map(int, h["indices"])
                    self.assertEqual(text[a:b], "#" + h["text"])
                for m in ents["user_mentions"]:
                    a, b = map(int, m["indices"])
                    self.assertEqual(text[a:b], "@" + m["screen_name"])
                for u in ents["urls"]:
                    a, b = map(int, u["indices"])
                    self.assertEqual(text[a:b], u["url"])
                    self.assertRegex(u["url"], r"^https://t\.co/[A-Za-z0-9]{10}$")
                    self.assertTrue(u["expanded_url"].startswith("https://"))
                    self.assertIn(".example.", u["expanded_url"])
                for m in ents.get("media", []):
                    a, b = map(int, m["indices"])
                    self.assertEqual(text[a:b], m["url"])
                    self.assertTrue(text.endswith(m["url"]))
                # every visible @handle and #tag in a non-truncated post is an entity
                if not text.endswith("…"):
                    handles = re.findall(r"(?<![\w@])@([A-Za-z0-9_]{1,15})", text)
                    self.assertEqual(sorted(handles), sorted(m["screen_name"] for m in ents["user_mentions"]))
                    tags = re.findall(r"(?<![\w&])#(\w*[^\W\d_]\w*)", text)
                    self.assertEqual(sorted(tags), sorted(h["text"] for h in ents["hashtags"]))
                if "extended_entities" in t:
                    self.assertEqual(ents["media"][0], t["extended_entities"]["media"][0])
                    self.assertFalse(t["possibly_sensitive"])

    def test_reposts(self):
        for d in self.data.values():
            reposts = [t for t in d["tweets"] + d["deleted"] if kind_of(t) == "repost"]
            self.assertTrue(reposts)
            for t in reposts:
                handle = re.match(r"^RT @([A-Za-z0-9_]{1,15}): ", t["full_text"]).group(1)
                first = t["entities"]["user_mentions"][0]
                self.assertEqual(first["screen_name"], handle)
                self.assertEqual(first["indices"], ["3", str(4 + len(handle))])
                self.assertEqual((t["favorite_count"], t["retweet_count"]), ("0", "0"))
                self.assertNotIn("in_reply_to_status_id_str", t)
                self.assertLessEqual(len(unescape(t["full_text"])), 140)
            self.assertTrue(any(t["full_text"].endswith("…") for t in reposts))

    def test_replies(self):
        for d in self.data.values():
            replies = [t for t in d["tweets"] + d["deleted"] if kind_of(t) == "reply"]
            ids = {t["id_str"] for t in d["tweets"]}
            self_replies = 0
            for t in replies:
                self.assertEqual(t["in_reply_to_status_id"], t["in_reply_to_status_id_str"])
                self.assertEqual(t["in_reply_to_user_id"], t["in_reply_to_user_id_str"])
                self.assertLess(int(t["in_reply_to_status_id_str"]), int(t["id_str"]))
                handle = t["in_reply_to_screen_name"]
                if handle == G.USERNAME:  # thread: no leading @, parent is in the archive
                    self_replies += 1
                    self.assertEqual(t["in_reply_to_user_id_str"], G.ACCOUNT_ID)
                    self.assertFalse(t["full_text"].startswith("@"))
                    if t["id_str"] in ids:
                        self.assertIn(t["in_reply_to_status_id_str"], ids)
                    continue
                self.assertRegex(t["full_text"], "^@" + handle + "( |$)")
                first = t["entities"]["user_mentions"][0]
                self.assertEqual(first["screen_name"], handle)
                self.assertEqual(first["id_str"], t["in_reply_to_user_id_str"])
                self.assertEqual(first["indices"][0], "0")
                start = int(t["display_text_range"][0])
                prefix = t["full_text"][:start]
                self.assertRegex(prefix, r"^(@[A-Za-z0-9_]+ ?)+$")
            self.assertGreater(self_replies, 0)

    def test_deleted(self):
        for size, d in self.data.items():
            ids = {t["id_str"] for t in d["tweets"]}
            self.assertFalse(ids & {t["id_str"] for t in d["deleted"]})
            n = len(d["tweets"])
            self.assertAlmostEqual(len(d["deleted"]) / n, 0.07, delta=0.01)
            kinds = Counter(kind_of(t) for t in d["deleted"])
            self.assertGreater(kinds["repost"] / len(d["deleted"]), 0.6)
            for t in d["deleted"]:
                self.assertRegex(t["deleted_at"], CREATED_RE)
                created = datetime.strptime(t["created_at"], "%a %b %d %H:%M:%S %z %Y")
                gone = datetime.strptime(t["deleted_at"], "%a %b %d %H:%M:%S %z %Y")
                self.assertLess(created, gone)
                self.assertLessEqual(gone, G.ARCHIVE_TIME)

    def test_likes(self):
        for size, d in self.data.items():
            self.assertEqual(len(d["likes"]), 5 * len(d["tweets"]))
            missing = sum("fullText" not in like for like in d["likes"])
            self.assertTrue(0 < missing < 0.05 * len(d["likes"]))
            ids = [like["tweetId"] for like in d["likes"]]
            self.assertEqual(len(ids), len(set(ids)))
            self.assertFalse(set(ids) & {t["id_str"] for t in d["tweets"]})

    def test_indices_count_escaped_text(self):
        """display_text_range and indices are offsets into the escaped full_text, not the decoded one."""
        checked = 0
        for d in self.data.values():
            for t in d["tweets"] + d["deleted"]:
                raw = t["full_text"]
                if not any(e in raw for e in ("&amp;", "&lt;", "&gt;")):
                    continue
                end = int(t["display_text_range"][1])
                if "media" not in t["entities"]:
                    self.assertEqual(end, len(raw))
                    self.assertNotEqual(end, len(unescape(raw)))
                    checked += 1
                for group in t["entities"].values():
                    for e in group:
                        a = int(e["indices"][0])
                        if a > raw.find("&"):
                            self.assertIn(raw[a], "#@h")  # starts exactly on the entity in raw text
        self.assertGreater(checked, 10)

    def test_html_entities(self):
        d = self.data["full"]
        texts = [t["full_text"] for t in d["tweets"]]
        self.assertTrue(any("&amp;" in x for x in texts))
        self.assertTrue(any("&gt;" in x or "&lt;" in x for x in texts))
        for x in texts:
            self.assertNotRegex(x, r"[<>]")  # never raw < or >
            self.assertNotRegex(x, r"&(?!amp;|lt;|gt;)")

    # -- proportions ------------------------------------------------------------
    def test_kind_proportions(self):
        tweets = self.data["full"]["tweets"]
        kinds = Counter(kind_of(t) for t in tweets)
        n = len(tweets)
        self.assertEqual(n, 2000)
        self.assertEqual(len(self.data["small"]["tweets"]), 200)
        self.assertAlmostEqual(kinds["repost"] / n, 0.20, delta=0.03)
        self.assertAlmostEqual(kinds["reply"] / n, 0.26, delta=0.03)
        self.assertGreater(sum("extended_entities" in t for t in tweets) / n, 0.08)

    def test_lang_proportions(self):
        tweets = self.data["full"]["tweets"]
        langs = Counter(t["lang"] for t in tweets)
        n = len(tweets)
        self.assertAlmostEqual(langs["ar"] / n, 0.63, delta=0.05)
        self.assertAlmostEqual(langs["en"] / n, 0.22, delta=0.04)
        self.assertAlmostEqual(langs["zxx"] / n, 0.07, delta=0.02)
        self.assertGreater(langs["und"], 0)
        for code in ("qme", "qam", "qht"):
            self.assertGreater(langs[code], 0, code)
        for t in tweets:
            if t["lang"] == "zxx":
                self.assertIn("media", t["entities"])

    def test_text_language_classes(self):
        """The text itself carries the language: Arabizi posts classify as arabizi, and so on."""
        for size, d in self.data.items():
            meta = d["meta"]["tweets"]
            per_style = {}
            for t in d["tweets"]:
                style = meta[t["id_str"]]["style"]
                per_style.setdefault(style, Counter())[lang_class(clean_text(t))] += 1
            if size == "full":
                for style, expected in (("ar_eg", "arabic"), ("ar_msa", "arabic"), ("arabizi", "arabizi"),
                                        ("en", "latin")):
                    counts = per_style[style]
                    self.assertGreater(counts[expected] / sum(counts.values()), 0.9, (style, counts))
                self.assertEqual(set(per_style["media_only"]), {"none"})
                classes = Counter()
                for counts in per_style.values():
                    classes.update(counts)
                self.assertGreater(classes["arabizi"] / len(d["tweets"]), 0.04)
                mixed = sum(1 for t in d["tweets"] if meta[t["id_str"]]["style"] == "mixed")
                self.assertGreater(mixed / len(d["tweets"]), 0.04)

    def test_engagement(self):
        tweets = self.data["full"]["tweets"]
        meta = self.data["full"]["meta"]["tweets"]
        favs = sorted(int(t["favorite_count"]) for t in tweets)
        self.assertLessEqual(favs[len(favs) // 2], 3)
        self.assertTrue(3 <= sum(f >= 400 for f in favs) <= 40)

        def mean(xs):
            xs = list(xs)
            return sum(xs) / len(xs)

        late_tech = mean(int(t["favorite_count"]) for t in tweets
                         if meta[t["id_str"]]["theme"] == "tech" and meta[t["id_str"]]["created"].year >= 2023
                         and meta[t["id_str"]]["kind"] == "post")
        others = mean(int(t["favorite_count"]) for t in tweets
                      if meta[t["id_str"]]["theme"] != "tech" and meta[t["id_str"]]["kind"] == "post")
        self.assertGreater(late_tech, 2 * others)

    def test_eras(self):
        meta = self.data["full"]["meta"]["tweets"]

        def share(theme, years):
            pool = [m for m in meta.values() if m["created"].year in years]
            return sum(m["theme"] == theme for m in pool) / len(pool)

        early, late = range(2018, 2022), range(2024, 2027)
        self.assertGreater(share("uni", early), 0.3)
        self.assertLess(share("tech", early), 0.12)
        self.assertGreater(share("tech", late), 0.4)
        self.assertLess(share("uni", late), 0.06)
        for years in (early, late):
            self.assertGreater(share("religion", years), 0.08)
            self.assertGreater(share("memes", years), 0.12)
        # sports bursts during tournaments
        wc = [m for m in meta.values() if datetime(2022, 11, 20, tzinfo=timezone.utc) <= m["created"]
              < datetime(2022, 12, 19, tzinfo=timezone.utc)]
        self.assertGreater(sum(m["theme"] == "sports" for m in wc) / len(wc), 0.4)

    def test_likes_differ_from_posts(self):
        posts = self.data["full"]["meta"]["tweets"]
        likes = self.data["full"]["meta"]["likes"]
        post_tech = sum(m["theme"] == "tech" for m in posts.values() if m["created"].year < 2023)
        post_n = sum(1 for m in posts.values() if m["created"].year < 2023)
        like_tech = sum(m["theme"] == "tech" for m in likes.values() if m["liked"].year < 2023)
        like_n = sum(1 for m in likes.values() if m["liked"].year < 2023)
        self.assertGreater(like_tech / like_n, post_tech / post_n + 0.1)

    def test_no_real_looking_contacts(self):
        for size, (files, _) in self.built.items():
            for rel, text in files.items():
                for email in re.findall(r"[\w.+-]+@[\w-]+\.[\w.]+", text):
                    self.assertTrue(email.endswith("@example.com"), email)


if __name__ == "__main__":
    unittest.main()
