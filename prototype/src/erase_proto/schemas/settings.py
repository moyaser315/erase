import urllib.parse
from pathlib import Path
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, SecretStr, model_validator

from erase_proto.enums.llm import ProviderKind
from erase_proto.schemas.validation import is_loopback_host


class SettingsGroup(BaseModel):
    """Base of every settings group. Frozen, and an unknown key is an error."""

    model_config = ConfigDict(frozen=True, extra="forbid")


class PathSettings(SettingsGroup):
    """Where shared data, caches and extracted uploads live."""

    resources_dir: Annotated[
        Path, Field(description="The repo's resources/ folder. Found by walking up from the package when unset")
    ]
    cache_dir: Annotated[
        Path | None, Field(description="Embedding cache folder. Unset puts it in cache/ under workspace_dir")
    ] = None
    workspace_dir: Annotated[
        Path, Field(description="Folder for uploads, caches and each account's state (accounts/<account id>/)")
    ] = Field(default_factory=lambda: Path.home() / ".erase")


class EmbeddingSettings(SettingsGroup):
    """The sentence embedding model. Model and dimension come from resources/defaults.json."""

    model: Annotated[str, Field(description="Hugging Face model name")]
    revision: Annotated[str, Field(min_length=1, description="Hugging Face commit SHA the model is pinned to")]
    dim: Annotated[int, Field(ge=1, description="Embedding dimension")]
    batch_size: Annotated[int, Field(ge=1, description="Texts per model batch")] = 32
    max_tokens: Annotated[int, Field(ge=1, description="Longest input in tokens; longer text is cut")] = 512
    device: Annotated[str | None, Field(description="Torch device such as cpu or mps. Unset lets the library pick")] = (
        None
    )


class ClusteringSettings(SettingsGroup):
    """Language centering, the agglomerative cut and category labels. Shared values come from defaults.json."""

    k_default: Annotated[int, Field(ge=1, description="Number of categories on first load")]
    k_min: Annotated[int, Field(ge=1, description="Smallest number of categories the UI offers")]
    k_max: Annotated[int, Field(ge=1, description="Largest number of categories the UI offers")]
    center_min_group: Annotated[
        int, Field(ge=1, description="Smallest language group that gets its own mean; smaller ones use the global mean")
    ]
    sample_cap: Annotated[
        int, Field(ge=2, description="Most posts Ward clustering runs on; the rest join by nearest centroid")
    ]
    top_terms: Annotated[int, Field(ge=1, description="c-TF-IDF terms kept per category")]
    hdbscan_min_cluster_size: Annotated[int, Field(ge=2, description="Default HDBSCAN min cluster size")] = 5


class ScoringSettings(SettingsGroup):
    """Multi-label scoring thresholds on centered similarities. Values come from defaults.json."""

    tau: Annotated[float, Field(description="Minimum similarity for a secondary category")]
    delta: Annotated[float, Field(ge=0, description="A secondary category must be within this of the best")]


class InsightsSettings(SettingsGroup):
    """Eras and vocabulary drift."""

    era_min_posts: Annotated[int, Field(ge=1, description="Quarters with fewer posts are skipped. From defaults.json")]
    era_min_share: Annotated[float, Field(gt=0, le=1, description="Share a quarter's lead category needs")]
    era_max_gap: Annotated[int, Field(ge=0, description="Non-qualifying quarters an era may bridge")]
    era_min_quarters: Annotated[int, Field(ge=1, description="Calendar quarters an era must span")]
    drift_top_n: Annotated[int, Field(ge=1, description="Rising and falling terms reported")] = 20
    drift_min_count: Annotated[int, Field(ge=1, description="Minimum occurrences overall for a drift term")] = 3


class UploadSettings(SettingsGroup):
    """Archive zip upload and safe extraction."""

    max_upload_mb: Annotated[int, Field(ge=1, description="Largest upload the app accepts, in megabytes")] = 2048
    max_members: Annotated[int, Field(ge=1, description="Most files a zip may contain")] = 100_000
    max_unpacked_bytes: Annotated[int, Field(ge=1, description="Most bytes the extracted data files may hold")] = (
        1024 * 1024 * 1024
    )


class ServerSettings(SettingsGroup):
    """How `erase-proto` starts the Streamlit server."""

    address: Annotated[
        str, Field(min_length=1, description="Interface the app listens on. Anything but localhost exposes the app")
    ] = "localhost"
    gather_usage_stats: Annotated[bool, Field(description="Streamlit's usage statistics. Off: nothing is sent")] = False


class SecretSettings(SettingsGroup):
    """The OS keychain entry that holds keys and tokens."""

    service_name: Annotated[str, Field(min_length=1, description="Keychain service name for every secret")] = "erase"


class LlmPreset(SettingsGroup):
    """A named LLM provider the AI settings page offers."""

    name: Annotated[str, Field(min_length=1, description="Name shown in the UI; also the keychain entry for its key")]
    kind: Annotated[ProviderKind, Field(description="Wire protocol")]
    base_url: Annotated[str, Field(description="API root, such as http://localhost:11434. Empty for the user to fill")]
    model: Annotated[str, Field(description="Default model. Empty when there is no sensible default")] = ""
    needs_key: Annotated[bool, Field(description="True when the provider requires an API key")] = False


def _default_presets() -> list[LlmPreset]:
    openai, anthropic = ProviderKind.OPENAI_COMPATIBLE, ProviderKind.ANTHROPIC
    return [
        LlmPreset(name="Ollama", kind=ProviderKind.OLLAMA, base_url="http://localhost:11434", model="qwen3:14b"),
        LlmPreset(name="LM Studio", kind=openai, base_url="http://localhost:1234/v1"),
        LlmPreset(name="OpenAI", kind=openai, base_url="https://api.openai.com/v1", needs_key=True),
        LlmPreset(
            name="Anthropic",
            kind=anthropic,
            base_url="https://api.anthropic.com",
            model="claude-haiku-5-5",
            needs_key=True,
        ),
        LlmPreset(name="OpenRouter", kind=openai, base_url="https://openrouter.ai/api/v1", needs_key=True),
        LlmPreset(name="Groq", kind=openai, base_url="https://api.groq.com/openai/v1", needs_key=True),
        LlmPreset(name="DeepSeek", kind=openai, base_url="https://api.deepseek.com/v1", needs_key=True),
        LlmPreset(name="GLM", kind=openai, base_url="https://api.z.ai/api/paas/v4", needs_key=True),
        LlmPreset(name="Custom", kind=openai, base_url=""),
    ]


class LlmSettings(SettingsGroup):
    """LLM providers, request limits and the category pipeline's sizes."""

    presets: Annotated[list[LlmPreset], Field(min_length=1, description="Providers offered in the UI")] = Field(
        default_factory=_default_presets
    )
    preset: Annotated[str, Field(description="Preset selected when a project has none")] = "Ollama"
    api_key: Annotated[
        SecretStr | None, Field(description="Overrides the keychain key for every preset. Never saved anywhere")
    ] = None
    timeout_s: Annotated[float, Field(gt=0, description="Seconds to wait for one answer; local models are slow")] = (
        600.0
    )
    connect_timeout_s: Annotated[float, Field(gt=0, description="Seconds to wait for a connection")] = 5.0
    max_attempts: Annotated[int, Field(ge=1, le=10, description="Tries per request on 429, 529 and 5xx")] = 4
    backoff_base_s: Annotated[float, Field(gt=0, description="First backoff; doubles on each retry")] = 2.0
    backoff_max_s: Annotated[float, Field(gt=0, description="Longest backoff between retries")] = 60.0
    max_wait_s: Annotated[
        float, Field(gt=0, description="Longest Retry-After honored inside a run; a longer one stops the run")
    ] = 300.0
    concurrency_local: Annotated[
        int, Field(ge=1, le=4, description="Parallel requests to a provider on this machine")
    ] = 1
    concurrency_cloud: Annotated[int, Field(ge=1, le=8, description="Parallel requests to a cloud provider")] = 4
    temperature: Annotated[float, Field(ge=0, le=2, description="Sampling temperature")] = 0.0
    num_ctx: Annotated[int, Field(ge=1024, description="Ollama context window in tokens")] = 8192
    max_output_tokens: Annotated[int, Field(ge=1, description="Answer token cap (Anthropic requires one)")] = 4096
    discovery_groups: Annotated[int, Field(ge=2, description="Ward groups the posts are cut into for naming")] = 30
    samples_per_group: Annotated[
        int, Field(ge=1, description="Posts nearest each group's centroid sent for naming")
    ] = 15
    sample_chars: Annotated[int, Field(ge=20, description="Characters kept of each naming sample")] = 220
    taxonomy_min: Annotated[int, Field(ge=2, description="Fewest categories the model may return")] = 8
    taxonomy_max: Annotated[int, Field(ge=2, description="Most categories the model may return")] = 14
    batch_size: Annotated[int, Field(ge=1, le=100, description="Posts per classification request")] = 20
    post_chars: Annotated[int, Field(ge=20, description="Characters kept of each post sent for classification")] = 280
    context_chars: Annotated[int, Field(ge=0, description="Characters kept of a self-reply's parent post")] = 200
    max_retries: Annotated[int, Field(ge=0, description="Re-sends of posts the model left out of a batch")] = 2
    chars_per_token: Annotated[
        float, Field(gt=0, description="Characters per token for estimates; Arabic text tokenizes denser than English")
    ] = 3.0
    output_tokens_per_post: Annotated[int, Field(ge=1, description="Estimated answer tokens per classified post")] = 40
    output_tokens_per_call: Annotated[int, Field(ge=1, description="Estimated answer tokens per naming call")] = 80
    summary_samples: Annotated[int, Field(ge=1, description="Sample posts shown per category")] = 5

    @model_validator(mode="after")
    def _check(self) -> "LlmSettings":
        if self.taxonomy_min > self.taxonomy_max:
            raise ValueError("taxonomy_min must not exceed taxonomy_max")
        if self.preset not in {p.name for p in self.presets}:
            raise ValueError("preset must name one of the presets")
        return self


# X's published per-user limit for each endpoint used
X_PUBLISHED_REQUESTS_PER_WINDOW = 50
X_PUBLISHED_WINDOW_S = 900.0
X_LOOKUP_MAX_IDS = 100
# Floors and ceilings of the browser method
BROWSER_MIN_DELAY_S = 4.0
BROWSER_MAX_PER_HOUR = 120
BROWSER_MAX_PER_DAY = 800
BROWSER_LONG_PAUSE_EVERY = 25
BROWSER_MAX_CONSECUTIVE_ERRORS = 3


class XApiSettings(SettingsGroup):
    """Deletion through X's API with the user's own developer app: OAuth, prices and rate limits."""

    api_base: Annotated[str, Field(description="X API base URL")] = "https://api.x.com"
    authorize_url: Annotated[str, Field(description="OAuth 2.0 authorize page")] = "https://x.com/i/oauth2/authorize"
    token_path: Annotated[str, Field(description="OAuth 2.0 token endpoint, relative to api_base")] = "/2/oauth2/token"
    revoke_path: Annotated[str, Field(description="OAuth 2.0 token revoke endpoint, relative to api_base")] = (
        "/2/oauth2/revoke"
    )
    developer_console_url: Annotated[str, Field(description="Where users create their X app")] = (
        "https://developer.x.com/"
    )
    revoke_url: Annotated[str, Field(description="Where users revoke the app's access")] = (
        "https://x.com/settings/connected_apps"
    )
    callback_host: Annotated[str, Field(description="Host of the local sign-in callback server")] = "127.0.0.1"
    callback_port: Annotated[int, Field(ge=1, le=65535, description="Port of the local sign-in callback server")] = 8765
    callback_path: Annotated[str, Field(description="Path of the sign-in callback URL")] = "/callback"
    scopes: Annotated[tuple[str, ...], Field(description="OAuth scopes requested")] = (
        "tweet.read",
        "tweet.write",
        "users.read",
        "offline.access",
    )
    client_id: Annotated[
        SecretStr | None, Field(description="Override of the stored client id (ERASE_X_API__CLIENT_ID)")
    ] = None
    client_secret: Annotated[
        SecretStr | None, Field(description="Override of the stored client secret, web apps only")
    ] = None
    request_timeout_s: Annotated[float, Field(gt=0, description="Seconds before an API request times out")] = 30.0
    sign_in_timeout_s: Annotated[float, Field(gt=0, description="Seconds to wait for the sign-in redirect")] = 300.0
    token_refresh_margin_s: Annotated[
        float, Field(ge=0, description="Refresh the access token this long before it expires")
    ] = 60.0
    delete_usd: Annotated[float, Field(ge=0, description="Price of DELETE /2/tweets/:id")] = 0.010
    unrepost_usd: Annotated[float, Field(ge=0, description="Price of DELETE /2/users/:id/retweets/:source_id")] = 0.010
    lookup_usd_per_post: Annotated[float, Field(ge=0, description="Price per post returned by GET /2/tweets")] = 0.005
    me_usd: Annotated[float, Field(ge=0, description="Price of GET /2/users/me")] = 0.010
    prices_verified: Annotated[str, Field(description="Date the prices were checked on the pricing page")] = (
        "2026-12-13"
    )
    pricing_url: Annotated[str, Field(description="X's pricing page")] = (
        "https://docs.x.com/x-api/getting-started/pricing"
    )
    requests_per_window: Annotated[
        int,
        Field(
            ge=1, le=X_PUBLISHED_REQUESTS_PER_WINDOW, description="Requests per window per endpoint; at most X's limit"
        ),
    ] = X_PUBLISHED_REQUESTS_PER_WINDOW
    window_s: Annotated[
        float, Field(ge=X_PUBLISHED_WINDOW_S, description="Rate window in seconds; at least X's window")
    ] = X_PUBLISHED_WINDOW_S
    lookup_batch_size: Annotated[int, Field(ge=1, le=X_LOOKUP_MAX_IDS, description="Repost ids per lookup request")] = (
        X_LOOKUP_MAX_IDS
    )
    reset_margin_s: Annotated[float, Field(ge=1, description="Extra seconds waited after a rate limit reset time")] = (
        5.0
    )
    max_consecutive_errors: Annotated[
        int, Field(ge=1, le=5, description="Failed or errored requests in a row that stop the run")
    ] = 5
    backoff_base_s: Annotated[float, Field(ge=1, description="First wait after a 5xx or network error; doubles")] = 2.0
    backoff_max_s: Annotated[float, Field(ge=1, description="Longest wait after a 5xx or network error")] = 300.0

    @property
    def min_interval_s(self) -> float:
        """Spacing between two requests to one endpoint, so no window ever holds more than the limit."""
        return self.window_s / self.requests_per_window

    @model_validator(mode="after")
    def _check_endpoints(self) -> "XApiSettings":
        for url in (self.api_base, self.authorize_url):
            _check_x_url(url)
        for path in (self.token_path, self.revoke_path, self.callback_path):
            _check_path(path)
        if not is_loopback_host(self.callback_host):
            raise ValueError("callback_host must be a loopback address")
        return self


class BrowserDeletionSettings(SettingsGroup):
    """Deletion on the X website in a browser the user signs in to. Floors and ceilings only allow slower."""

    site_url: Annotated[str, Field(description="X website")] = "https://x.com"
    headless: Annotated[bool, Field(description="Hide the window. Off by default so the user sees everything")] = False
    min_delay_s: Annotated[float, Field(ge=BROWSER_MIN_DELAY_S, description="Shortest pause between two actions")] = (
        BROWSER_MIN_DELAY_S
    )
    max_delay_s: Annotated[
        float, Field(ge=BROWSER_MIN_DELAY_S, description="Longest pause between two actions (random in between)")
    ] = 9.0
    max_per_hour: Annotated[int, Field(ge=1, le=BROWSER_MAX_PER_HOUR, description="Most actions in any hour")] = (
        BROWSER_MAX_PER_HOUR
    )
    max_per_day: Annotated[int, Field(ge=1, le=BROWSER_MAX_PER_DAY, description="Most actions in any 24 hours")] = (
        BROWSER_MAX_PER_DAY
    )
    long_pause_every: Annotated[
        int, Field(ge=1, le=BROWSER_LONG_PAUSE_EVERY, description="Actions between two long pauses")
    ] = BROWSER_LONG_PAUSE_EVERY
    long_pause_s: Annotated[float, Field(ge=60, description="Length of the long pause")] = 120.0
    page_timeout_s: Annotated[float, Field(gt=0, description="Seconds to wait for a page or a button")] = 30.0
    install_timeout_s: Annotated[float, Field(gt=0, description="Seconds allowed for installing Chromium")] = 900.0
    max_consecutive_errors: Annotated[
        int,
        Field(ge=1, le=BROWSER_MAX_CONSECUTIVE_ERRORS, description="Failed items in a row that stop the run"),
    ] = BROWSER_MAX_CONSECUTIVE_ERRORS

    @model_validator(mode="after")
    def _check(self) -> "BrowserDeletionSettings":
        if self.max_delay_s < self.min_delay_s:
            raise ValueError("max_delay_s must not be below min_delay_s")
        _check_x_url(self.site_url)
        return self


_X_HOSTS = frozenset({"api.x.com", "x.com"})


def _check_x_url(url: str) -> None:
    """X endpoints: https on api.x.com or x.com. Plain http only to this machine, where the tests' servers run."""
    parts = urllib.parse.urlsplit(url)
    host = parts.hostname or ""
    if parts.username is None and parts.password is None:
        if parts.scheme == "https" and host in _X_HOSTS:
            return
        if parts.scheme == "http" and is_loopback_host(host):
            return
    raise ValueError("X endpoints must be https on api.x.com or x.com")


def _check_path(path: str) -> None:
    """A path on the configured host, never a URL that names another host."""
    parts = urllib.parse.urlsplit(path)
    if parts.scheme or parts.netloc or not path.startswith("/") or path.startswith("//"):
        raise ValueError("Endpoint paths must start with a single /")
