import re
import unicodedata

from erase_proto.enums.post import LangClass, PostKind
from erase_proto.schemas.resources import WordLists
from erase_proto.schemas.text import Lexicon

# Only the three entities X uses. One pass, so "&amp;lt;" becomes "&lt;" (not "<"), like a standard HTML unescape.
_ENTITY_RE = re.compile(r"&(amp|lt|gt);")
_ENTITIES = {"amp": "&", "lt": "<", "gt": ">"}
_RT_PREFIX_RE = re.compile(r"^RT @[A-Za-z0-9_]+: ?")
_URL_RE = re.compile(r"https?://\S+")
# The leading run of @mentions: each mention followed by whitespace or the end of text.
_LEADING_MENTIONS_RE = re.compile(r"^\s*(?:@[A-Za-z0-9_]+(?:\s+|$))+")
_WS_RE = re.compile(r"\s+")

_ARABIC_RANGES = (
    (0x0600, 0x06FF),
    (0x0750, 0x077F),
    (0x08A0, 0x08FF),
    (0xFB50, 0xFDFF),
    (0xFE70, 0xFEFF),
)
# Basic Latin letters, Latin-1 Supplement letters (minus × and ÷), Latin Extended-A and -B, Latin Extended Additional.
_LATIN_RANGES = (
    (0x41, 0x5A),
    (0x61, 0x7A),
    (0xC0, 0xD6),
    (0xD8, 0xF6),
    (0xF8, 0x24F),
    (0x1E00, 0x1EFF),
)
# re.ASCII keeps \b and the case-insensitive [a-z] ASCII-only, as in a JS regex without /u.
_ARABIZI_DIGIT_RES = (
    re.compile(r"\b[a-z]*[a-z][2356789][a-z]*\b", re.IGNORECASE | re.ASCII),
    re.compile(r"\b[2356789][a-z]+\b", re.IGNORECASE | re.ASCII),
)
_TOKEN_RE = re.compile(r"[^\W_]+")
# Tashkeel, combining hamza and maddah, superscript alef, Quranic marks, and tatweel.
_ARABIC_MARKS_RE = re.compile("[\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06ed\u0640]")
_ALEF_RE = re.compile("[\u0623\u0625\u0622\u0671]")


class TextService:
    """Text cleaning, language class and the label tokenizer (contracts sections 2 and 5)."""

    @staticmethod
    def lexicon(word_lists: WordLists) -> Lexicon:
        """Word sets normalized like tokens, so that e.g. "على" still matches after ى becomes ي."""
        stopwords = [*word_lists.stopwords_en, *word_lists.stopwords_ar]
        return Lexicon(
            arabizi_words=frozenset(w.lower() for w in word_lists.arabizi),
            stopwords=frozenset(TextService.normalize_arabic(w.lower()) for w in stopwords),
        )

    @staticmethod
    def unescape_entities(text: str) -> str:
        """Unescape &amp; &lt; &gt;, one level."""
        return _ENTITY_RE.sub(lambda m: _ENTITIES[m.group(1)], text)

    @staticmethod
    def clean_text(text: str, kind: PostKind) -> str:
        """Unescape entities, drop a repost's "RT @handle: ", remove URLs, drop a reply's leading mentions, collapse spaces."""
        out = TextService.unescape_entities(text)
        if kind == PostKind.REPOST:
            out = _RT_PREFIX_RE.sub("", out, count=1)
        out = _URL_RE.sub("", out)
        if kind == PostKind.REPLY:
            out = _LEADING_MENTIONS_RE.sub("", out, count=1)
        return _WS_RE.sub(" ", out).strip()

    @staticmethod
    def letter_counts(text: str) -> tuple[int, int]:
        """(arabic, latin) letter counts. Every code point in the Arabic ranges counts."""
        arabic = latin = 0
        for ch in text:
            cp = ord(ch)
            if _in_ranges(cp, _ARABIC_RANGES):
                arabic += 1
            elif _in_ranges(cp, _LATIN_RANGES):
                latin += 1
        return arabic, latin

    @staticmethod
    def raw_tokens(text: str) -> list[str]:
        """Lowercased runs of Unicode letters and digits."""
        return _TOKEN_RE.findall(text.lower())

    @staticmethod
    def is_arabizi(text: str, lexicon: Lexicon) -> bool:
        """Digits used as letters inside words, or at least two known Arabizi words."""
        if any(r.search(text) for r in _ARABIZI_DIGIT_RES):
            return True
        hits = sum(1 for t in TextService.raw_tokens(text) if t in lexicon.arabizi_words)
        return hits >= 2

    @staticmethod
    def lang_class(clean: str, lexicon: Lexicon) -> LangClass:
        """Language class of clean_text."""
        arabic, latin = TextService.letter_counts(clean)
        total = arabic + latin
        if total < 3:
            return LangClass.NONE
        if arabic * 2 > total:
            return LangClass.ARABIC
        if TextService.is_arabizi(clean, lexicon):
            return LangClass.ARABIZI
        return LangClass.LATIN

    @staticmethod
    def normalize_arabic(text: str) -> str:
        """Remove Arabic marks and tatweel; fold أ إ آ ٱ to ا and ى to ي."""
        text = _ARABIC_MARKS_RE.sub("", text)
        text = _ALEF_RE.sub("ا", text)
        return text.replace("ى", "ي")

    @staticmethod
    def label_tokens(text: str, lexicon: Lexicon) -> list[str]:
        """Tokens for c-TF-IDF labels and vocabulary drift."""
        normalized = TextService.normalize_arabic(text.lower())
        return [
            t
            for t in _TOKEN_RE.findall(normalized)
            if len(t) >= 2 and not _is_digit_only(t) and t not in lexicon.stopwords
        ]


def _in_ranges(cp: int, ranges: tuple[tuple[int, int], ...]) -> bool:
    return any(lo <= cp <= hi for lo, hi in ranges)


def _is_digit_only(token: str) -> bool:
    return all(unicodedata.category(ch).startswith("N") for ch in token)
