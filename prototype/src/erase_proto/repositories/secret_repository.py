import logging

import keyring
from keyring.errors import KeyringError, PasswordDeleteError
from pydantic import SecretStr

from erase_proto.errors import AppError, ErrorCode
from erase_proto.schemas.settings import SecretSettings

logger = logging.getLogger(__name__)


class SecretRepository:
    """Keys and tokens in the OS keychain, by name. This code never writes a secret to a file."""

    @staticmethod
    def get(name: str, secrets: SecretSettings) -> SecretStr | None:
        """The stored secret, or None when there is none."""
        try:
            value = keyring.get_password(secrets.service_name, name)
        except KeyringError:
            logger.exception(f"Keychain read failed for {name}")
            raise AppError(ErrorCode.SECRET_STORE_UNAVAILABLE) from None
        return SecretStr(value) if value is not None else None

    @staticmethod
    def set(name: str, value: SecretStr, secrets: SecretSettings) -> None:
        """Store or replace a secret."""
        try:
            keyring.set_password(secrets.service_name, name, value.get_secret_value())
        except KeyringError:
            logger.exception(f"Keychain write failed for {name}")
            raise AppError(ErrorCode.SECRET_STORE_UNAVAILABLE) from None

    @staticmethod
    def delete(name: str, secrets: SecretSettings) -> None:
        """Remove a secret. Removing one that does not exist is not an error."""
        try:
            keyring.delete_password(secrets.service_name, name)
        except PasswordDeleteError:
            return
        except KeyringError:
            logger.exception(f"Keychain delete failed for {name}")
            raise AppError(ErrorCode.SECRET_STORE_UNAVAILABLE) from None
