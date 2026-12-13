from collections.abc import Callable, Iterator

import keyring
import pytest
from conftest import MemoryKeyring
from keyring.backend import KeyringBackend
from keyring.backends import fail
from pydantic import SecretStr

from erase_proto.errors import AppError, ErrorCode
from erase_proto.repositories.secret_repository import SecretRepository
from erase_proto.schemas.settings import SecretSettings

SECRETS = SecretSettings(service_name="erase-test")


@pytest.fixture
def no_keyring() -> Iterator[None]:
    previous: KeyringBackend = keyring.get_keyring()
    keyring.set_keyring(fail.Keyring())  # type: ignore[no-untyped-call]
    yield
    keyring.set_keyring(previous)


def test_set_get_replace_delete() -> None:
    assert SecretRepository.get("openai", SECRETS) is None
    SecretRepository.set("openai", SecretStr("sk-test-1"), SECRETS)
    got = SecretRepository.get("openai", SECRETS)
    assert got is not None and got.get_secret_value() == "sk-test-1"
    assert "sk-test-1" not in repr(got)
    SecretRepository.set("openai", SecretStr("sk-test-2"), SECRETS)
    assert SecretRepository.get("openai", SECRETS) == SecretStr("sk-test-2")
    SecretRepository.delete("openai", SECRETS)
    assert SecretRepository.get("openai", SECRETS) is None
    SecretRepository.delete("openai", SECRETS)  # deleting a missing secret is fine


def test_names_and_services_are_separate(isolated_keychain: MemoryKeyring) -> None:
    SecretRepository.set("x_token", SecretStr("tok"), SECRETS)
    assert SecretRepository.get("x_client_id", SECRETS) is None
    assert SecretRepository.get("x_token", SecretSettings(service_name="other")) is None
    assert isolated_keychain.passwords == {("erase-test", "x_token"): "tok"}  # the test backend holds it


@pytest.mark.usefixtures("no_keyring")
def test_unavailable_keychain_is_an_app_error() -> None:
    calls: list[Callable[[], object]] = [
        lambda: SecretRepository.get("k", SECRETS),
        lambda: SecretRepository.set("k", SecretStr("v"), SECRETS),
        lambda: SecretRepository.delete("k", SECRETS),
    ]
    for call in calls:
        with pytest.raises(AppError) as e:
            call()
        assert e.value.code == ErrorCode.SECRET_STORE_UNAVAILABLE
