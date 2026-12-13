import json
import stat
from pathlib import Path

import pytest

from erase_proto.enums.review import Mark
from erase_proto.errors import AppError, ErrorCode
from erase_proto.repositories.project_repository import ProjectRepository
from erase_proto.schemas.analysis import PostScores
from erase_proto.schemas.review import ReviewState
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
    s = ReviewState(k=12, category_marks={0: Mark.DELETE, 1: Mark.KEEP, -1: Mark.DELETE}, post_marks={"c": Mark.KEEP})
    cats = {"a": [0], "b": [1, 0], "c": [0], "d": [-1], "e": [2]}
    assert ReviewService.decide(list(cats), cats, s) == {
        "a": Mark.DELETE,
        "b": Mark.KEEP,
        "c": Mark.KEEP,
        "d": Mark.DELETE,
        "e": Mark.KEEP,
    }
    scores: dict[str, PostScores] = {"a": [(0, 0.9)], "b": [(1, 0.9), (0, 0.88)], "c": [(0, 0.5)], "f": [(0, 0.7)]}
    assert ReviewService.borderline(["a", "b", "c", "f", "g"], scores, s, tau=0.82) == ["b", "f"]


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
