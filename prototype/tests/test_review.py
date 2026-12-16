import json
import stat
from pathlib import Path

import pytest

from erase_proto.enums.llm import LabelSource
from erase_proto.enums.review import Mark
from erase_proto.errors import AppError, ErrorCode
from erase_proto.repositories.project_repository import ProjectRepository
from erase_proto.schemas.analysis import PostScores
from erase_proto.schemas.categories import Category, PostLabel, Taxonomy
from erase_proto.schemas.review import MAX_PROJECT_BYTES, ReviewState
from erase_proto.services.review_service import ReviewService


def test_project_file_roundtrip(tmp_path: Path) -> None:
    s = ReviewState(
        archive_path="/x",
        k=20,
        merges={3: 1},
        renames={1: "Uni · الجامعة", 2: "3ayez · mixed عربي"},
        rejected=[4],
        category_marks={1: Mark.DELETE, -1: Mark.KEEP},
        post_marks={"9": Mark.KEEP},
        brand="tech",
    )
    path = ProjectRepository.save(s, tmp_path / "p.json", tmp_path)
    text = path.read_text(encoding="utf-8")
    assert "الجامعة" in text and text.endswith("}\n")
    assert ProjectRepository.load(path) == s
    assert ProjectRepository.load_if_exists(tmp_path / "missing.json") is None


def test_reads_a_project_file_written_by_the_earlier_prototype(tmp_path: Path) -> None:
    path = tmp_path / "p.json"
    path.write_text(
        '{"archive_path": "/x", "embedder": "e5", "k": 12, "centered": true, "tau": null, "delta": null,'
        ' "merges": {"3": 1}, "renames": {"1": "رياضة"}, "rejected": [], "category_marks": {"-1": "delete"},'
        ' "post_marks": {"9": "keep"}, "brand": "", "version": 1}',
        encoding="utf-8",
    )
    s = ProjectRepository.load(path)
    assert s.merges == {3: 1} and s.renames == {1: "رياضة"} and s.category_marks == {-1: Mark.DELETE}


def test_invalid_project_file(tmp_path: Path) -> None:
    path = tmp_path / "p.json"
    path.write_text("{not json", encoding="utf-8")
    with pytest.raises(AppError) as e:
        ProjectRepository.load(path)
    assert e.value.code == ErrorCode.PROJECT_FILE_INVALID


def test_merge_moves_mark_and_clears_source() -> None:
    s = ReviewState(k=12, category_marks={3: Mark.DELETE}, renames={3: "x"}, rejected=[3])
    ReviewService.merge(s, 3, 1)
    assert s.merges == {3: 1} and s.category_marks == {1: Mark.DELETE} and not s.renames and not s.rejected
    ReviewService.merge(s, 1, 1)
    assert s.merges == {3: 1}
    assert ReviewService.has_category_edits(s)
    ReviewService.reset_categories(s)
    assert not ReviewService.has_category_edits(s)


def test_decide_and_borderline() -> None:
    s = ReviewState(k=12, category_marks={0: Mark.DELETE, 1: Mark.KEEP, -1: Mark.DELETE}, post_marks={"13": Mark.KEEP})
    cats = {"11": [0], "12": [1, 0], "13": [0], "14": [-1], "15": [2]}
    assert ReviewService.decide(list(cats), cats, s) == {
        "11": Mark.DELETE,
        "12": Mark.KEEP,
        "13": Mark.KEEP,
        "14": Mark.DELETE,
        "15": Mark.KEEP,
    }
    scores: dict[str, PostScores] = {
        "11": [(0, 0.9)],
        "12": [(1, 0.9), (0, 0.88)],
        "13": [(0, 0.5)],
        "16": [(0, 0.7)],
    }
    assert ReviewService.borderline(["11", "12", "13", "16", "17"], scores, s, tau=0.82) == ["12", "16"]


def _mode(path: Path) -> int:
    return stat.S_IMODE(path.stat().st_mode)


def test_project_file_is_private_and_only_saved_as_json_in_the_app_folder(tmp_path: Path) -> None:
    folder = tmp_path / "accounts" / "4242"
    state = ReviewState(k=12, renames={1: "كورة · mesh 3aref"}, archive_path="/a", account_id="4242")
    path = ProjectRepository.save(state, folder / "project.json", folder)
    assert _mode(path) == 0o600 and _mode(folder) == 0o700
    assert ProjectRepository.load(path) == state
    outside = tmp_path / "outside.json"
    outside.write_text("{}", encoding="utf-8")
    (folder / "link.json").symlink_to(outside)
    for bad in (
        folder / "project.txt",
        folder / ".bashrc",
        tmp_path / "other" / "p.json",
        folder / ".." / "p.json",
        folder / "link.json",
    ):
        with pytest.raises(AppError) as e:
            ProjectRepository.save(state, bad, folder)
        assert e.value.code == ErrorCode.PROJECT_PATH_INVALID, bad
    assert outside.read_text(encoding="utf-8") == "{}"
    assert not (tmp_path / "other").exists() and not (tmp_path / "p.json").exists()


def test_a_file_that_is_not_a_project_is_only_replaced_after_a_confirm(tmp_path: Path) -> None:
    folder = tmp_path / "accounts" / "4242"
    folder.mkdir(parents=True)
    other = folder / "notes.json"
    other.write_text('{"note": "الأهلي كسب"}', encoding="utf-8")
    state = ReviewState(k=12, brand="tech, برمجة, 3ayez")
    with pytest.raises(AppError) as e:
        ProjectRepository.save(state, other, folder)
    assert e.value.code == ErrorCode.PROJECT_OVERWRITE_UNCONFIRMED
    assert json.loads(other.read_text(encoding="utf-8")) == {"note": "الأهلي كسب"}
    ProjectRepository.save(state, other, folder, overwrite=True)
    assert ProjectRepository.load(other) == state
    # A project file is the app's own: saving over it needs no confirm.
    ProjectRepository.save(state.model_copy(update={"k": 20}), other, folder)
    assert ProjectRepository.load(other).k == 20


def test_project_belongs_to_one_archive_and_account() -> None:
    state = ReviewState(k=12, archive_path="/a", account_id="4242")
    assert state.belongs_to("/a", "4242")
    assert not state.belongs_to("/b", "4242") and not state.belongs_to("/a", "99")
    assert not ReviewState(k=12).belongs_to("/a", "4242")


def test_a_project_file_with_a_markdown_category_name_is_refused(tmp_path: Path) -> None:
    path = tmp_path / "p.json"
    taxonomy = {"categories": [{"name": "[click](https://phish)", "description": "x"}]}
    path.write_text(json.dumps({"k": 12, "taxonomy": taxonomy}), encoding="utf-8")
    with pytest.raises(AppError) as e:
        ProjectRepository.load(path)
    assert e.value.code == ErrorCode.PROJECT_FILE_INVALID


# --- project file version 2 -----------------------------------------------------------------------------------------

GOLDEN = Path(__file__).resolve().parents[2] / "fixtures" / "golden"


def _write(tmp_path: Path, doc: dict[str, object]) -> Path:
    path = tmp_path / "p.json"
    path.write_text(json.dumps(doc, ensure_ascii=False), encoding="utf-8")
    return path


def test_the_file_is_canonical_whatever_order_the_state_was_built_in(tmp_path: Path) -> None:
    taxonomy = Taxonomy(categories=[Category(name="كورة · Football", description="الأهلي و 3arabi")])
    label = PostLabel(categories=["كورة · Football"], has_topic=True, source=LabelSource.LLM)
    a = ReviewState(
        k=12,
        merges={10: 2, 3: 1},
        post_marks={"100": Mark.KEEP, "9": Mark.DELETE},
        labels={"100": label, "9": label},
        taxonomy=taxonomy,
        llm_category_marks={"b": Mark.KEEP, "a": Mark.DELETE},
        tau=1.0,
    )
    b = ReviewState(
        k=12,
        merges={3: 1, 10: 2},
        post_marks={"9": Mark.DELETE, "100": Mark.KEEP},
        labels={"9": label, "100": label},
        taxonomy=taxonomy,
        llm_category_marks={"a": Mark.DELETE, "b": Mark.KEEP},
        tau=1.0,
    )
    text = ProjectRepository.dumps(a)
    assert text == ProjectRepository.dumps(b) and text.endswith("}\n")
    assert text.index('"3": 1') < text.index('"10": 2') and text.index('"9": "delete"') < text.index('"100": "keep"')
    assert '"tau": 1,' in text and "كورة · Football" in text
    path = ProjectRepository.save(a, tmp_path / "p.json", tmp_path)
    assert ProjectRepository.load(path) == a and path.read_text(encoding="utf-8") == text


def test_the_golden_project_is_what_the_repository_writes() -> None:
    golden = GOLDEN / "project_v2.json"
    state = ProjectRepository.load(golden)
    assert ProjectRepository.dumps(state) == golden.read_text(encoding="utf-8")
    posts = json.loads((GOLDEN / "posts.json").read_text(encoding="utf-8"))
    assert state.fingerprint == ProjectRepository.fingerprint(p["id"] for p in posts) and state.post_count == len(posts)


def test_version_1_files_from_both_writers_read_as_version_2() -> None:
    for name in ("project_v1_python", "project_v1_core"):
        state = ProjectRepository.load(GOLDEN / f"{name}.json")
        assert state.version == 2
        assert ProjectRepository.dumps(state) == (GOLDEN / f"{name}.v2.json").read_text(encoding="utf-8")
    core = ProjectRepository.load(GOLDEN / "project_v1_core.json")
    assert core.merges == {5: 1, 7: 1, 9: 2} and core.renames[2] == "قهوة · ahwa" and core.brand.startswith("tech")
    assert core.fingerprint == "00112233aabbccdd" and core.username == "erase_test"


@pytest.mark.parametrize(
    "bad",
    [
        {"version": 3, "k": 12},
        {"version": 2, "k": 12.0},
        {"version": 2, "k": 0},
        {"version": 2, "k": 12, "tau": 1.5},
        {"version": 2, "k": 12, "tau": 0.00001},
        {"version": 2, "k": 12, "tau": 0.1234567},
        {"version": 2, "k": 12, "merges": {"03": 1}},
        {"version": 2, "k": 12, "merges": {"1": 1_000_000_000}},
        {"version": 2, "k": 12, "post_marks": {"../x": "keep"}},
        {"version": 2, "k": 12, "post_marks": {"1": "maybe"}},
        {"version": 2, "k": 12, "account_id": "../4242"},
        {"version": 2, "k": 12, "username": "![x](https://a.example/p.gif)"},
        {"version": 2, "k": 12, "fingerprint": "XYZ"},
        {"version": 2, "k": 12, "updated_at": "yesterday"},
        {"version": 2, "k": 12, "brand": "line\nbreak"},
        {"version": 2, "k": 12, "renames": {"1": "[x](https://a.example)"}},
        {"version": 2, "k": 12, "llm_category_marks": {"a|b": "keep"}},
        {"version": 2, "k": 12, "labels": {"1": {"categories": ["a", "b", "c"], "has_topic": True, "source": "llm"}}},
        {"version": 2, "k": 12, "labels": {"1": {"categories": ["a`b"], "has_topic": True, "source": "llm"}}},
        {
            "version": 2,
            "k": 12,
            "labels": {"1": {"categories": [], "has_topic": True, "source": "unclassified", "error": "x_forbidden"}},
        },
        {"k": 12},
        {"version": 1, "archive": {"fingerprint": "00112233aabbccdd"}, "merged": [["a", 1]], "k": 12},
    ],
)
def test_a_project_file_that_breaks_the_format_is_refused(tmp_path: Path, bad: dict[str, object]) -> None:
    with pytest.raises(AppError) as e:
        ProjectRepository.load(_write(tmp_path, bad))
    assert e.value.code == ErrorCode.PROJECT_FILE_INVALID


def test_unknown_keys_are_ignored_and_a_huge_file_is_refused(tmp_path: Path) -> None:
    state = ProjectRepository.load(_write(tmp_path, {"version": 2, "k": 12, "extra": "x", "__proto__": {}}))
    assert not hasattr(state, "extra") and state.k == 12
    big = tmp_path / "big.json"
    with big.open("wb") as f:
        f.truncate(MAX_PROJECT_BYTES + 1)
    with pytest.raises(AppError) as e:
        ProjectRepository.load(big)
    assert e.value.code == ErrorCode.PROJECT_FILE_INVALID


def test_names_may_be_arabic_arabizi_or_mixed_and_are_stripped() -> None:
    state = ReviewState(k=12, renames={1: "  الأهلي · el ahly  ", 2: "3arabi", 3: "exams لازم"})
    assert state.renames == {1: "الأهلي · el ahly", 2: "3arabi", 3: "exams لازم"}


def test_a_state_edited_into_an_invalid_one_is_not_saved(tmp_path: Path) -> None:
    state = ReviewState(k=12)
    state.renames[1] = "[click](https://phish)"  # assigned after validation, like the screens do
    with pytest.raises(AppError) as e:
        ProjectRepository.save(state, tmp_path / "p.json", tmp_path)
    assert e.value.code == ErrorCode.PROJECT_FILE_INVALID and not (tmp_path / "p.json").exists()


def test_label_name_check_matches_the_project_file_rule() -> None:
    from erase_proto.schemas.validation import is_label_name

    assert is_label_name("  Programming and Tech  ")
    assert is_label_name("كرة القدم")
    assert is_label_name("3arabi w kalam")
    assert is_label_name("AI و برمجة")
    for bad in ["", "   ", "a" * 61, "line\nbreak", "**bold**", "[link](x)", "<b>", "tab\there"]:
        assert not is_label_name(bad)
