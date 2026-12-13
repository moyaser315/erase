import json
import logging

from pydantic import SecretStr, ValidationError

from erase_proto.clients.x_client import XClient
from erase_proto.repositories.secret_repository import SecretRepository
from erase_proto.schemas.deletion import XCredentials, XToken
from erase_proto.schemas.settings import SecretSettings, XApiSettings

logger = logging.getLogger(__name__)

CLIENT_ID_NAME = "x_client_id"
CLIENT_SECRET_NAME = "x_client_secret"
TOKEN_NAME = "x_token"


class XAuthService:
    """The user's X app credentials and sign-in token, kept in the OS keychain only."""

    @staticmethod
    def credentials(x_api: XApiSettings, secrets: SecretSettings) -> XCredentials | None:
        """Client id and optional secret: the env override first, then the keychain."""
        client_id = x_api.client_id or SecretRepository.get(CLIENT_ID_NAME, secrets)
        if client_id is None or not client_id.get_secret_value():
            return None
        client_secret = x_api.client_secret or SecretRepository.get(CLIENT_SECRET_NAME, secrets)
        if client_secret is not None and not client_secret.get_secret_value():
            client_secret = None
        return XCredentials(client_id=client_id, client_secret=client_secret)

    @staticmethod
    def save_credentials(credentials: XCredentials, secrets: SecretSettings) -> None:
        """Store the client id and secret; a missing secret removes a stored one. Drops the old sign-in."""
        SecretRepository.set(CLIENT_ID_NAME, credentials.client_id, secrets)
        if credentials.client_secret is not None:
            SecretRepository.set(CLIENT_SECRET_NAME, credentials.client_secret, secrets)
        else:
            SecretRepository.delete(CLIENT_SECRET_NAME, secrets)
        SecretRepository.delete(TOKEN_NAME, secrets)

    @staticmethod
    def token(secrets: SecretSettings) -> XToken | None:
        """The stored sign-in token, or None."""
        stored = SecretRepository.get(TOKEN_NAME, secrets)
        if stored is None:
            return None
        try:
            return XToken.model_validate_json(stored.get_secret_value())
        except ValidationError:
            logger.warning("The stored X token is unreadable; sign in again")
            return None

    @staticmethod
    def save_token(token: XToken, secrets: SecretSettings) -> None:
        """Store the token after sign-in or refresh (X's refresh tokens are single use)."""
        data = {
            "access_token": token.access_token.get_secret_value(),
            "refresh_token": token.refresh_token.get_secret_value() if token.refresh_token else None,
            "expires_at": token.expires_at,
        }
        SecretRepository.set(TOKEN_NAME, SecretStr(json.dumps(data)), secrets)

    @staticmethod
    def sign_out(client: XClient, secrets: SecretSettings) -> None:
        """Revoke the stored refresh and access tokens at X, then delete them from the keychain. A revoke that fails
        is logged by the client and the local delete still happens."""
        token = XAuthService.token(secrets)
        if token is not None:
            if token.refresh_token is not None:
                client.revoke(token.refresh_token, "refresh_token")
            client.revoke(token.access_token, "access_token")
        SecretRepository.delete(TOKEN_NAME, secrets)
