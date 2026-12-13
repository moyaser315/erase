import re
from urllib.parse import urlsplit

from pydantic import SecretStr

from erase_proto.clients.llm.base import LlmClient
from erase_proto.enums.health import HealthStatus
from erase_proto.errors import AppError, ErrorCode
from erase_proto.repositories.secret_repository import SecretRepository
from erase_proto.schemas.llm import LlmCheck, LlmConnection
from erase_proto.schemas.settings import LlmPreset, LlmSettings, SecretSettings
from erase_proto.schemas.validation import is_loopback_host

# Printable ASCII without spaces or backslashes, so every URL parser sees the same host as urlsplit.
_URL_CHARS = re.compile(r"[!-\[\]-~]+")


class LlmConfigService:
    """Presets, API keys and the connection a client is built from."""

    @staticmethod
    def preset(name: str, llm: LlmSettings) -> LlmPreset:
        """The named preset, or the default one when the name is unknown or empty."""
        by_name = {p.name: p for p in llm.presets}
        return by_name.get(name) or by_name[llm.preset]

    @staticmethod
    def is_local(base_url: str) -> bool:
        """True when the URL points at this machine, so nothing leaves it."""
        host = urlsplit(base_url.strip()).hostname or ""
        return is_loopback_host(host) or host.endswith(".localhost")

    @staticmethod
    def check_base_url(base_url: str) -> str:
        """The URL's host and port. Raises AppError unless it is http(s) with a host and no user name or password,
        and https when it leaves this machine."""
        if not _URL_CHARS.fullmatch(base_url):
            raise AppError(ErrorCode.LLM_BASE_URL_INVALID)
        try:
            parts = urlsplit(base_url)
            _ = parts.port  # a port that is not a number raises ValueError
        except ValueError:
            raise AppError(ErrorCode.LLM_BASE_URL_INVALID) from None
        if parts.scheme not in ("http", "https") or not parts.hostname or "@" in parts.netloc:
            raise AppError(ErrorCode.LLM_BASE_URL_INVALID)
        if parts.scheme != "https" and not LlmConfigService.is_local(base_url):
            raise AppError(ErrorCode.LLM_BASE_URL_INVALID)
        return parts.netloc

    @staticmethod
    def key_entry(preset: LlmPreset, base_url: str) -> str | None:
        """The keychain entry whose key is sent to base_url, or None when no key is (a local server of a preset that
        needs none). A keyed preset has one entry, used only with its own fixed URL; any other preset has one entry
        per host, so a key saved for one host is never read for another."""
        if preset.needs_key:
            return preset.name
        host = LlmConfigService.check_base_url(base_url)
        return None if LlmConfigService.is_local(base_url) else f"{preset.name} @ {host}"

    @staticmethod
    def connection(
        preset_name: str, base_url: str, model: str, llm: LlmSettings, secrets: SecretSettings
    ) -> LlmConnection:
        """A complete connection; an empty base URL or model takes the preset's. A keyed preset always uses its own
        base URL, whatever the screen or a project file says. ERASE_LLM__API_KEY is only used by keyed presets."""
        preset = LlmConfigService.preset(preset_name, llm)
        base_url = preset.base_url if preset.needs_key else base_url.strip() or preset.base_url
        model = model.strip() or preset.model
        if not base_url or not model:
            raise AppError(ErrorCode.LLM_NOT_CONFIGURED)
        entry = LlmConfigService.key_entry(preset, base_url)
        key = llm.api_key if preset.needs_key else None
        if key is None and entry is not None:
            key = SecretRepository.get(entry, secrets)
        if preset.needs_key and key is None:
            raise AppError(ErrorCode.LLM_KEY_MISSING)
        local = LlmConfigService.is_local(base_url)
        return LlmConnection(
            preset=preset.name,
            kind=preset.kind,
            base_url=base_url,
            model=model,
            api_key=key,
            local=local,
            concurrency=llm.concurrency_local if local else llm.concurrency_cloud,
        )

    @staticmethod
    def check(client: LlmClient) -> LlmCheck:
        """Test the connection; when the model is missing, list the ones the provider has."""
        try:
            if client.check_model():
                return LlmCheck(status=HealthStatus.OK)
        except AppError as e:
            return LlmCheck(status=HealthStatus.UNAVAILABLE, error=e.code)
        try:
            models = client.models()
        except AppError:
            models = []
        return LlmCheck(status=HealthStatus.UNAVAILABLE, error=ErrorCode.LLM_MODEL_NOT_FOUND, models=models)

    @staticmethod
    def has_key(entry: str, secrets: SecretSettings) -> bool:
        """True when the keychain holds a key under the entry from key_entry."""
        return SecretRepository.get(entry, secrets) is not None

    @staticmethod
    def save_key(entry: str, key: SecretStr, secrets: SecretSettings) -> None:
        """Store a key under the entry from key_entry. An empty key removes it."""
        if key.get_secret_value().strip():
            SecretRepository.set(entry, SecretStr(key.get_secret_value().strip()), secrets)
        else:
            SecretRepository.delete(entry, secrets)
