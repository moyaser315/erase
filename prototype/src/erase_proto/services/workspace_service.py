from pathlib import Path

from erase_proto.errors import AppError, ErrorCode
from erase_proto.schemas.settings import PathSettings
from erase_proto.schemas.validation import is_x_id


class WorkspaceService:
    """Where the app keeps its files: all under paths.workspace_dir (~/.erase), one folder per X account.

    Nothing next to an archive is read or written, so a file planted beside a downloaded archive cannot steer a run.
    """

    @staticmethod
    def account_dir(paths: PathSettings, account_id: str) -> Path:
        """accounts/<account id>/ for one account's state: deletion queue, request log, run lock, backups, project
        file and label cache. Refuses an id that is not an X id."""
        if not is_x_id(account_id):
            raise AppError(ErrorCode.ACCOUNT_ID_INVALID)
        return paths.workspace_dir / "accounts" / account_id

    @staticmethod
    def cache_dir(paths: PathSettings) -> Path:
        """Embedding cache, shared by every account (keyed by model and text hash): paths.cache_dir or cache/."""
        return paths.cache_dir if paths.cache_dir is not None else paths.workspace_dir / "cache"

    @staticmethod
    def label_cache_dir(paths: PathSettings, account_id: str) -> Path:
        """The account's LLM label cache."""
        return WorkspaceService.account_dir(paths, account_id) / "cache"

    @staticmethod
    def project_path(paths: PathSettings, account_id: str) -> Path:
        """The account's default project file."""
        return WorkspaceService.account_dir(paths, account_id) / "project.json"

    @staticmethod
    def export_dir(paths: PathSettings) -> Path:
        """Default folder for exported files."""
        return paths.workspace_dir / "export"

    @staticmethod
    def backup_dir(paths: PathSettings, account_id: str) -> Path:
        """Backups written before each deletion run of the account."""
        return WorkspaceService.account_dir(paths, account_id) / "backups"

    @staticmethod
    def browser_profile_dir(paths: PathSettings) -> Path:
        """The browser method's own Chromium profile, where the user's X sign-in lives."""
        return paths.workspace_dir / "browser-profile"

    @staticmethod
    def synthetic_archives(resources_dir: Path) -> dict[str, Path]:
        """The repo's generated synthetic archives that exist, by name."""
        base = resources_dir.parent / "fixtures" / "synthetic"
        return {name: base / name for name in ("small", "full") if (base / name).exists()}
