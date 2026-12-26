"""`erase-proto` starts Streamlit on this machine only, without usage statistics."""

import tomllib
from pathlib import Path

import pytest
from pydantic import ValidationError

from erase_proto.cli import APP, streamlit_argv
from erase_proto.config import Settings

STREAMLIT_CONFIG = Path(__file__).resolve().parents[1] / ".streamlit" / "config.toml"


def test_launch_listens_on_localhost_without_usage_stats() -> None:
    settings = Settings()
    argv = streamlit_argv(settings, ["--theme.base=dark"])
    assert argv[:3] == ["streamlit", "run", str(APP)]
    assert "--server.address=localhost" in argv
    assert "--browser.gatherUsageStats=false" in argv
    assert f"--server.maxUploadSize={settings.upload.max_upload_mb}" in argv
    assert argv[-1] == "--theme.base=dark"


def test_launch_values_come_from_settings(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("ERASE_SERVER__ADDRESS", "127.0.0.1")
    argv = streamlit_argv(Settings(), [])
    assert "--server.address=127.0.0.1" in argv and "--browser.gatherUsageStats=false" in argv


def test_usage_stats_cannot_be_turned_on(monkeypatch: pytest.MonkeyPatch) -> None:
    """There is no setting for them: the old variable is refused instead of sending anything."""
    monkeypatch.setenv("ERASE_SERVER__GATHER_USAGE_STATS", "true")
    with pytest.raises(ValidationError):
        Settings()


def test_plain_streamlit_run_uses_the_same_defaults() -> None:
    """`streamlit run` without the launcher reads .streamlit/config.toml, which must match the settings."""
    config = tomllib.loads(STREAMLIT_CONFIG.read_text(encoding="utf-8"))
    server = Settings().server
    assert config["server"]["address"] == server.address
    assert config["browser"]["gatherUsageStats"] is False
