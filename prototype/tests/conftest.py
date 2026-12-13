import os
import shutil
import zipfile
from collections.abc import Iterator
from pathlib import Path

import keyring
import pytest
from keyring.backend import KeyringBackend
from keyring.errors import PasswordDeleteError

from erase_proto.config import Settings
from erase_proto.repositories.resource_repository import ResourceRepository
from erase_proto.schemas.archive import Archive
from erase_proto.schemas.text import Lexicon
from erase_proto.services.archive_service import ArchiveService
from erase_proto.services.text_service import TextService

FIXTURES = Path(__file__).parent / "fixtures"


def pytest_collection_modifyitems(config: pytest.Config, items: list[pytest.Item]) -> None:
    if os.environ.get("ERASE_MODEL_TESTS") == "1":
        return
    skip = pytest.mark.skip(reason="needs the embedding model download; set ERASE_MODEL_TESTS=1")
    for item in items:
        if "model" in item.keywords:
            item.add_marker(skip)


class MemoryKeyring(KeyringBackend):
    """A real keyring backend that keeps passwords in a dict for one test; nothing is written anywhere."""

    priority = 1

    def __init__(self) -> None:
        super().__init__()  # type: ignore[no-untyped-call]
        self.passwords: dict[tuple[str, str], str] = {}

    def get_password(self, service: str, username: str) -> str | None:
        return self.passwords.get((service, username))

    def set_password(self, service: str, username: str, password: str) -> None:
        self.passwords[(service, username)] = password

    def delete_password(self, service: str, username: str) -> None:
        if self.passwords.pop((service, username), None) is None:
            raise PasswordDeleteError(username)


@pytest.fixture(autouse=True)
def isolated_keychain() -> Iterator[MemoryKeyring]:
    """Every test gets its own in-memory keyring, so no test (or screen it renders) touches the user's keychain."""
    previous = keyring.get_keyring()
    backend = MemoryKeyring()
    keyring.set_keyring(backend)
    yield backend
    keyring.set_keyring(previous)


@pytest.fixture(scope="session")
def settings() -> Settings:
    return Settings()


@pytest.fixture(scope="session")
def lexicon(settings: Settings) -> Lexicon:
    return TextService.lexicon(ResourceRepository.load_word_lists(settings.paths.resources_dir))


@pytest.fixture
def archive_dir(tmp_path: Path) -> Path:
    """The hand-written fixture laid out like an unzipped archive: <root>/data/*.js.
    (Stored flat in tests/fixtures because the repo's .gitignore ignores data/ folders.)"""
    root = tmp_path / "archive"
    data = root / "data"
    data.mkdir(parents=True)
    for f in (FIXTURES / "archive_basic").glob("*.js"):
        shutil.copy(f, data / f.name)
    return root


@pytest.fixture
def archive_zip(tmp_path: Path) -> Path:
    """Same files zipped under a top-level folder, as some unzip tools produce."""
    path = tmp_path / "x-archive.zip"
    with zipfile.ZipFile(path, "w") as z:
        for f in (FIXTURES / "archive_basic").glob("*.js"):
            z.write(f, f"twitter-archive/data/{f.name}")
    return path


@pytest.fixture
def archive(archive_dir: Path, lexicon: Lexicon, settings: Settings) -> Archive:
    return ArchiveService.load(archive_dir, lexicon, settings.upload)
