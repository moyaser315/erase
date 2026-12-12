import pytest

from erase_proto.config import Settings
from erase_proto.enums.post import LangClass, PostKind
from erase_proto.repositories.resource_repository import ResourceRepository
from erase_proto.schemas.text import Lexicon
from erase_proto.services.text_service import TextService


@pytest.mark.parametrize(
    "text,kind,expected",
    [
        ("Tom &amp; Jerry &lt;3 &gt;", PostKind.POST, "Tom & Jerry <3 >"),
        ("&amp;lt; stays one level", PostKind.POST, "&lt; stays one level"),
        ("RT @someone_1: hello world", PostKind.REPOST, "hello world"),
        ("RT @someone: الحمد لله https://t.co/x", PostKind.REPOST, "الحمد لله"),
        ("RT @someone: keep this", PostKind.POST, "RT @someone: keep this"),
        ("read this https://t.co/abc and http://x.y/z?q=1 now", PostKind.POST, "read this and now"),
        ("@a @b_2  @c hello @d there", PostKind.REPLY, "hello @d there"),
        ("@a @b", PostKind.REPLY, ""),
        ("@a hi", PostKind.POST, "@a hi"),
        ("@friend ana msh 3aref", PostKind.REPLY, "ana msh 3aref"),
        ("@friend صباح الخير", PostKind.REPLY, "صباح الخير"),
        ("  lots\n\nof\t space  ", PostKind.POST, "lots of space"),
        ("https://t.co/media00001", PostKind.POST, ""),
        ("@a https://t.co/x hello", PostKind.REPLY, "hello"),
    ],
)
def test_clean_text(text: str, kind: PostKind, expected: str) -> None:
    assert TextService.clean_text(text, kind) == expected


@pytest.mark.parametrize(
    "text,expected",
    [
        ("الحمد لله على كل حال", LangClass.ARABIC),
        ("مبروك على التخرج يا Ahmed", LangClass.ARABIC),  # mixed, Arabic majority
        ("Finally done with the thesis الحمد لله", LangClass.LATIN),  # mixed, Latin majority
        ("ana msh 3aref leh keda", LangClass.ARABIZI),  # digit inside a word
        ("7abibi", LangClass.ARABIZI),  # leading digit
        ("ya3ni", LangClass.ARABIZI),
        ("yalla bas", LangClass.ARABIZI),  # two list words, no digits
        ("yalla let's go", LangClass.LATIN),  # one list word only
        ("Shipping a new CLI today", LangClass.LATIN),
        ("I have 3 cats and 2 dogs", LangClass.LATIN),  # standalone digits aren't Arabizi
        ("😂😂😂", LangClass.NONE),
        ("", LangClass.NONE),
        ("ok", LangClass.NONE),  # fewer than 3 letters
        ("ab 12345 !!", LangClass.NONE),
        ("café résumé", LangClass.LATIN),
        ("ٱلسلام", LangClass.ARABIC),
    ],
)
def test_lang_class(text: str, expected: LangClass, lexicon: Lexicon) -> None:
    assert TextService.lang_class(text, lexicon) == expected


def test_lang_class_counts_only_letters_in_ranges(lexicon: Lexicon) -> None:
    # 2 Arabic + 2 Latin letters: not more than half Arabic -> not arabic
    assert TextService.lang_class("اب ab", lexicon) == LangClass.LATIN
    assert TextService.lang_class("ابت ab", lexicon) == LangClass.ARABIC


def test_normalize_arabic() -> None:
    assert TextService.normalize_arabic("أحمد إيمان آمال") == "احمد ايمان امال"
    assert TextService.normalize_arabic("مُحَمَّد") == "محمد"
    assert TextService.normalize_arabic("جمـــيل") == "جميل"
    assert TextService.normalize_arabic("على") == "علي"
    assert TextService.normalize_arabic("ٱلسلام") == "السلام"


@pytest.mark.parametrize(
    "text,expected",
    [
        ("بِسْمِ ٱللَّهِ ٱلرَّحْمَٰنِ ٱلرَّحِيمِ", "بسم الله الرحمن الرحيم"),  # wasla and superscript alef
        ("ٱلۡحَمۡدُ لِلَّهِ", "الحمد لله"),  # Uthmani sukun U+06E1
        ("هَٰذَا ذَٰلِكَ لَٰكِنَّ", "هذا ذلك لكن"),
        ("إِنَّهُۥ", "انه"),  # small waw U+06E5
        ("صَلَّى ٱللَّهُ عَلَيْهِ وَسَلَّمَ ﷺ", "صلي الله عليه وسلم ﷺ"),
        ("\u0627\u0654\u062d\u0645\u062f", "احمد"),  # decomposed hamza above
    ],
)
def test_normalize_arabic_quranic_text(text: str, expected: str) -> None:
    assert TextService.normalize_arabic(text) == expected


def test_quranic_marks_do_not_split_tokens(lexicon: Lexicon) -> None:
    assert TextService.label_tokens("ٱلرَّحْمَٰنِ عَلَّمَ ٱلْقُرْءَانَ", lexicon) == ["الرحمن", "علم", "القرءان"]


def test_label_tokens_basic(lexicon: Lexicon) -> None:
    tokens = TextService.label_tokens("The Rust compiler, rust-analyzer & 2024!", lexicon)
    assert tokens == ["rust", "compiler", "rust", "analyzer"]


def test_label_tokens_arabic_arabizi_and_mixed(lexicon: Lexicon) -> None:
    # Stopwords (في، على after ى->ي normalization, يا) are dropped; tashkeel removed.
    assert TextService.label_tokens("ذهبتُ إلى الجامعة في الصباح", lexicon) == ["ذهبت", "الجامعة", "الصباح"]
    assert TextService.label_tokens("مبروك على التخرج يا أحمد", lexicon) == ["مبروك", "التخرج", "احمد"]
    expected = ["ana", "msh", "3aref", "leh", "keda", "7elw"]
    assert TextService.label_tokens("ana msh 3aref leh keda 7elw", lexicon) == expected
    assert TextService.label_tokens("Rust في الجامعة", lexicon) == ["rust", "الجامعة"]


@pytest.mark.parametrize(
    "text,expected",
    [
        ("هو ده اللي كنت عايز اقوله عن الكورة", ["اقوله", "الكورة"]),
        ("انا لسه مش فاهم ليه الامتحان اتأجل", ["فاهم", "الامتحان", "اتاجل"]),
        ("وانا كمان بقى عندي شغل كتير اوي", ["شغل"]),
        ("هَٰذَا ٱلَّذِي خَلَقَ ٱلرَّحْمَٰنُ", ["خلق", "الرحمن"]),  # هذا and الذي after the marks and wasla
        ("الـ AI ده بقى في كل حتة", ["ai", "حتة"]),  # bare article ال left by the tatweel
        ("I don't think it's the compiler, you're wrong", ["think", "compiler", "wrong"]),
        ("3ayez a5les el project ده عشان deadline", ["3ayez", "a5les", "el", "project", "deadline"]),
    ],
)
def test_label_tokens_drop_egyptian_function_words(text: str, expected: list[str], lexicon: Lexicon) -> None:
    assert TextService.label_tokens(text, lexicon) == expected


def test_stopword_files_are_stored_normalized(settings: Settings) -> None:
    lists = ResourceRepository.load_word_lists(settings.paths.resources_dir)
    for words in (lists.stopwords_ar, lists.stopwords_en):
        assert words == sorted(set(words))
        assert [TextService.normalize_arabic(w.lower()) for w in words] == words


def test_label_tokens_drops_short_digits_underscores(lexicon: Lexicon) -> None:
    assert TextService.label_tokens("a 1 22 x_y é 3d", lexicon) == ["3d"]
