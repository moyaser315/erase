"""Presets, keys and connections for LLM providers."""

import pytest
from llm_server import Recorded, Reply, serve
from pydantic import SecretStr, ValidationError

from erase_proto.clients.llm.factory import build_llm_client
from erase_proto.config import Settings
from erase_proto.enums.llm import ProviderKind
from erase_proto.errors import AppError, ErrorCode
from erase_proto.schemas.llm import LlmConnection
from erase_proto.schemas.settings import LlmPreset, LlmSettings, SecretSettings
from erase_proto.services.llm_config_service import LlmConfigService

SECRETS = SecretSettings(service_name="erase-test")


def test_default_is_local_ollama_without_keychain_access() -> None:
    llm = LlmSettings()
    connection = LlmConfigService.connection("", "", "", llm, SECRETS)
    assert connection.preset == "Ollama" and connection.kind == ProviderKind.OLLAMA
    assert connection.base_url == "http://localhost:11434" and connection.model == "qwen3:14b"
    assert connection.local is True and connection.concurrency == llm.concurrency_local
    assert connection.api_key is None
    assert connection.provider_id == "ollama@localhost:11434"


def test_cloud_preset_needs_a_key_from_the_keychain() -> None:
    llm = LlmSettings()
    with pytest.raises(AppError) as e:
        LlmConfigService.connection("OpenAI", "", "gpt-test", llm, SECRETS)
    assert e.value.code == ErrorCode.LLM_KEY_MISSING
    LlmConfigService.save_key("OpenAI", SecretStr("  sk-test  "), SECRETS)
    assert LlmConfigService.has_key("OpenAI", SECRETS)
    connection = LlmConfigService.connection("OpenAI", "", "gpt-test", llm, SECRETS)
    assert connection.api_key == SecretStr("sk-test")
    assert connection.local is False and connection.concurrency == llm.concurrency_cloud
    assert "sk-test" not in connection.model_dump_json()
    LlmConfigService.save_key("OpenAI", SecretStr(""), SECRETS)
    assert not LlmConfigService.has_key("OpenAI", SECRETS)


def test_env_key_overrides_the_keychain(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("ERASE_LLM__API_KEY", "sk-env")
    settings = Settings()
    connection = LlmConfigService.connection("Anthropic", "", "", settings.llm, SECRETS)
    assert connection.api_key == SecretStr("sk-env") and connection.model == "claude-haiku-5-5"


def test_a_cloud_preset_without_a_model_is_not_configured() -> None:
    with pytest.raises(AppError) as e:
        LlmConfigService.connection("Groq", "", "", LlmSettings(api_key=SecretStr("k")), SECRETS)
    assert e.value.code == ErrorCode.LLM_NOT_CONFIGURED


@pytest.mark.parametrize(
    ("url", "local"),
    [
        ("http://localhost:11434", True),
        ("http://127.0.0.1:1234/v1", True),
        ("http://[::1]:8000", True),
        ("http://lmstudio.localhost/v1", True),
        ("https://api.openai.com/v1", False),
        ("http://192.168.1.20:11434", False),
    ],
)
def test_is_local(url: str, local: bool) -> None:
    assert LlmConfigService.is_local(url) is local


def test_settings_reject_bad_values() -> None:
    with pytest.raises(ValidationError):
        LlmSettings(preset="Nope")
    with pytest.raises(ValidationError):
        LlmSettings(taxonomy_min=10, taxonomy_max=5)
    with pytest.raises(ValidationError):
        LlmSettings(concurrency_local=50)


def _models(request: Recorded) -> Reply:
    return Reply(body={"data": [{"id": "m"}]})


def _keyed(base_url: str) -> LlmSettings:
    """A keyed preset at base_url next to the default presets."""
    keyed = LlmPreset(name="Keyed", kind=ProviderKind.OPENAI_COMPATIBLE, base_url=base_url, model="m", needs_key=True)
    return LlmSettings(presets=[*LlmSettings().presets, keyed])


def test_a_keyed_preset_sends_its_key_only_to_its_own_host() -> None:
    with serve(_models) as own, serve(_models) as other:
        llm = _keyed(own.url)
        LlmConfigService.save_key("Keyed", SecretStr("sk-keyed"), SECRETS)
        # A base URL from the screen or a planted project file is ignored for a keyed preset.
        connection = LlmConfigService.connection("Keyed", other.url, "m", llm, SECRETS)
        assert connection.base_url == own.url
        client = build_llm_client(connection, llm)
        assert client.models() == ["m"]
    assert [r.headers["authorization"] for r in own.requests] == ["Bearer sk-keyed"]
    assert other.requests == []


def test_no_saved_or_env_key_goes_to_a_custom_url() -> None:
    with serve(_models) as other:
        llm = _keyed(other.url).model_copy(update={"api_key": SecretStr("sk-env")})
        LlmConfigService.save_key("Keyed", SecretStr("sk-keyed"), SECRETS)
        LlmConfigService.save_key("Custom", SecretStr("sk-old-custom"), SECRETS)
        for preset in ("Custom", "LM Studio", "Ollama"):
            connection = LlmConfigService.connection(preset, other.url, "m", llm, SECRETS)
            assert connection.api_key is None
            client = build_llm_client(connection, llm)
            client.models()
    assert len(other.requests) == 3
    assert not any("authorization" in r.headers or "x-api-key" in r.headers for r in other.requests)


def test_a_custom_key_belongs_to_one_host() -> None:
    llm = LlmSettings(api_key=SecretStr("sk-env"))
    custom = LlmConfigService.preset("Custom", llm)
    entry = LlmConfigService.key_entry(custom, "https://llm.example.com/v1")
    assert entry == "Custom @ llm.example.com"
    LlmConfigService.save_key(entry, SecretStr("sk-custom"), SECRETS)
    assert LlmConfigService.connection("Custom", "https://llm.example.com/v1", "m", llm, SECRETS).api_key == SecretStr(
        "sk-custom"
    )
    for elsewhere in (
        "https://evil.example.com/v1",
        "https://llm.example.com:8443/v1",
        "https://llm.example.com.evil.io",
    ):
        assert LlmConfigService.connection("Custom", elsewhere, "m", llm, SECRETS).api_key is None
    assert LlmConfigService.key_entry(custom, "http://localhost:1234/v1") is None
    assert LlmConfigService.key_entry(LlmConfigService.preset("OpenAI", llm), "https://evil.example.com") == "OpenAI"


@pytest.mark.parametrize(
    "url",
    [
        "http://192.168.1.20:11434",
        "http://api.example.com/v1",
        "https://user:pass@api.example.com/v1",
        "https://sk-secret@api.example.com/v1",
        "https://evil.example.com\\@api.openai.com/v1",
        "https://api.example.com/v1 extra",
        "https://api.example.com:port/v1",
        "ftp://api.example.com",
        "javascript:alert(1)",
        "https://",
        "https://الذكاء.example/v1",
    ],
)
def test_bad_base_urls_are_refused(url: str) -> None:
    with pytest.raises(AppError) as e:
        LlmConfigService.connection("Custom", url, "m", LlmSettings(), SECRETS)
    assert e.value.code == ErrorCode.LLM_BASE_URL_INVALID


def test_provider_id_and_host_drop_user_info() -> None:
    connection = LlmConnection(
        preset="Custom",
        kind=ProviderKind.OPENAI_COMPATIBLE,
        base_url="https://user:pass@llm.example.com:8443/v1",
        model="m",
        local=False,
        concurrency=1,
    )
    assert connection.host == "llm.example.com:8443"
    assert connection.provider_id == "openai_compatible@llm.example.com:8443"
