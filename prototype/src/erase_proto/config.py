from pathlib import Path
from typing import Annotated, Any

from pydantic import Field
from pydantic.fields import FieldInfo
from pydantic_settings import BaseSettings, PydanticBaseSettingsSource, SettingsConfigDict

from erase_proto.errors import AppError, ErrorCode
from erase_proto.repositories.resource_repository import ResourceRepository
from erase_proto.schemas.settings import (
    BrowserDeletionSettings,
    ClusteringSettings,
    EmbeddingSettings,
    InsightsSettings,
    LlmSettings,
    PathSettings,
    ScoringSettings,
    SecretSettings,
    ServerSettings,
    UploadSettings,
    XApiSettings,
)

PACKAGE_DIR = Path(__file__).resolve().parent


def find_resources_dir() -> Path:
    """The nearest resources/ folder with a defaults.json above this package."""
    for parent in PACKAGE_DIR.parents:
        candidate = parent / "resources"
        if (candidate / "defaults.json").is_file():
            return candidate
    raise AppError(ErrorCode.RESOURCES_NOT_FOUND)


class SharedDefaultsSource(PydanticBaseSettingsSource):
    """Lowest-priority source: the algorithm defaults in resources/defaults.json, shared with TypeScript."""

    def get_field_value(self, field: FieldInfo, field_name: str) -> tuple[Any, str, bool]:
        return None, field_name, False

    def __call__(self) -> dict[str, Any]:
        resources_dir = self._resources_dir()
        shared = ResourceRepository.load_shared_defaults(resources_dir)
        return {
            "paths": {"resources_dir": resources_dir},
            "embedding": {"model": shared.model, "revision": shared.model_revision, "dim": shared.embedding_dim},
            "clustering": {
                "k_default": shared.k_default,
                "k_min": shared.k_min,
                "k_max": shared.k_max,
                "center_min_group": shared.center_min_group,
                "sample_cap": shared.cluster_sample_cap,
                "top_terms": shared.top_terms,
            },
            "scoring": {"tau": shared.tau, "delta": shared.delta},
            "insights": {
                "era_min_posts": shared.era_min_posts,
                "era_min_share": shared.era_min_share,
                "era_max_gap": shared.era_max_gap,
                "era_min_quarters": shared.era_min_quarters,
            },
        }

    def _resources_dir(self) -> Path:
        paths = self.current_state.get("paths")
        configured = paths.resources_dir if isinstance(paths, PathSettings) else (paths or {}).get("resources_dir")
        return Path(configured) if configured else find_resources_dir()


class Settings(BaseSettings):
    """App settings. One env var overrides one field: ERASE_<GROUP>__<FIELD>, such as ERASE_SCORING__TAU=0.25."""

    model_config = SettingsConfigDict(
        env_prefix="ERASE_",
        env_nested_delimiter="__",
        extra="ignore",
        frozen=True,
        hide_input_in_errors=True,
    )

    paths: Annotated[PathSettings, Field(description="Resources, caches and the upload workspace")]
    embedding: Annotated[EmbeddingSettings, Field(description="The embedding model")]
    clustering: Annotated[ClusteringSettings, Field(description="Centering, the cut and labels")]
    scoring: Annotated[ScoringSettings, Field(description="Multi-label scoring")]
    insights: Annotated[InsightsSettings, Field(description="Eras and vocabulary drift")]
    upload: Annotated[UploadSettings, Field(description="Zip upload and extraction")] = UploadSettings()
    server: Annotated[ServerSettings, Field(description="The Streamlit server")] = ServerSettings()
    secrets: Annotated[SecretSettings, Field(description="The OS keychain")] = SecretSettings()
    llm: Annotated[LlmSettings, Field(description="LLM providers and the AI category pipeline")] = LlmSettings()
    x_api: Annotated[XApiSettings, Field(description="Deletion through the X API")] = XApiSettings()
    browser_deletion: Annotated[
        BrowserDeletionSettings, Field(description="Deletion on the X website in a browser")
    ] = BrowserDeletionSettings()

    @classmethod
    def settings_customise_sources(
        cls,
        settings_cls: type[BaseSettings],
        init_settings: PydanticBaseSettingsSource,
        env_settings: PydanticBaseSettingsSource,
        dotenv_settings: PydanticBaseSettingsSource,
        file_secret_settings: PydanticBaseSettingsSource,
    ) -> tuple[PydanticBaseSettingsSource, ...]:
        return init_settings, env_settings, SharedDefaultsSource(settings_cls)
