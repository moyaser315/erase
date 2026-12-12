import json
import shutil
import tomllib
from pathlib import Path

import pytest
from pydantic import ValidationError

from erase_proto.config import Settings, find_resources_dir
from erase_proto.errors import MESSAGES, AppError, ErrorCode
from erase_proto.schemas.settings import UploadSettings

PROTOTYPE = Path(__file__).resolve().parents[1]


def _resources_copy(tmp_path: Path, **changes: object) -> Path:
    folder = tmp_path / "resources"
    shutil.copytree(find_resources_dir(), folder)
    defaults = json.loads((folder / "defaults.json").read_text(encoding="utf-8"))
    defaults.update(changes)
    (folder / "defaults.json").write_text(json.dumps(defaults), encoding="utf-8")
    return folder


def test_algorithm_defaults_come_from_defaults_json(settings: Settings) -> None:
    shared = json.loads((settings.paths.resources_dir / "defaults.json").read_text(encoding="utf-8"))
    assert settings.embedding.model == shared["model"] and settings.embedding.dim == shared["embedding_dim"]
    assert (settings.clustering.k_default, settings.clustering.k_min, settings.clustering.k_max) == (
        shared["k_default"],
        shared["k_min"],
        shared["k_max"],
    )
    assert settings.clustering.center_min_group == shared["center_min_group"]
    assert settings.clustering.top_terms == shared["top_terms"]
    assert (settings.scoring.tau, settings.scoring.delta) == (shared["tau"], shared["delta"])
    assert settings.insights.era_min_posts == shared["era_min_posts"]


def test_resources_dir_override_reads_that_defaults_json(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    folder = _resources_copy(tmp_path, k_default=17, tau=0.31)
    monkeypatch.setenv("ERASE_PATHS__RESOURCES_DIR", str(folder))
    s = Settings()
    assert s.paths.resources_dir == folder
    assert s.clustering.k_default == 17 and s.scoring.tau == 0.31


def test_one_env_var_overrides_one_field(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("ERASE_SCORING__TAU", "0.25")
    monkeypatch.setenv("ERASE_PATHS__CACHE_DIR", str(tmp_path / "cache"))
    monkeypatch.setenv("ERASE_UPLOAD__MAX_MEMBERS", "7")
    s = Settings()
    assert s.scoring.tau == 0.25 and s.scoring.delta == Settings().scoring.delta
    assert s.paths.cache_dir == tmp_path / "cache"
    assert s.upload.max_members == 7 and s.upload.max_upload_mb == UploadSettings().max_upload_mb


def test_settings_are_frozen(settings: Settings) -> None:
    with pytest.raises(ValidationError):
        settings.scoring.tau = 0.9  # type: ignore[misc]


def test_unknown_or_missing_defaults_key_is_refused(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("ERASE_PATHS__RESOURCES_DIR", str(_resources_copy(tmp_path, surprise=1)))
    with pytest.raises(AppError) as e:
        Settings()
    assert e.value.code == ErrorCode.RESOURCES_NOT_FOUND
    monkeypatch.setenv("ERASE_PATHS__RESOURCES_DIR", str(tmp_path / "nowhere"))
    with pytest.raises(AppError):
        Settings()


def test_streamlit_upload_limit_matches_the_setting() -> None:
    config = tomllib.loads((PROTOTYPE / ".streamlit" / "config.toml").read_text(encoding="utf-8"))
    assert config["server"]["maxUploadSize"] == UploadSettings().max_upload_mb


def test_every_error_code_has_a_message() -> None:
    assert set(MESSAGES) == set(ErrorCode)
    assert AppError(ErrorCode.UPLOAD_SYMLINK).message == MESSAGES[ErrorCode.UPLOAD_SYMLINK]
