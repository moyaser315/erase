import base64
import hashlib
import logging
import secrets
import threading
import urllib.parse
from collections.abc import Callable, Sequence
from http.server import BaseHTTPRequestHandler, HTTPServer
from typing import Any

import httpx
from pydantic import SecretStr, ValidationError

from erase_proto.clock import Clock
from erase_proto.enums.deletion import StepOutcome
from erase_proto.enums.health import HealthStatus
from erase_proto.errors import AppError, ErrorCode
from erase_proto.schemas.deletion import (
    RateLimitInfo,
    XCallResult,
    XCredentials,
    XLookupResponse,
    XToken,
    XTokenResponse,
    XUser,
)
from erase_proto.schemas.settings import XApiSettings
from erase_proto.schemas.validation import is_x_id

logger = logging.getLogger(__name__)

_CALLBACK_POLL_S = 0.5


class XClient:
    """X API v2 with the user's own developer app: OAuth 2.0 PKCE sign-in, token refresh, me, delete, lookup, unrepost.

    One request per call and no retries here: the deletion runner paces every request and decides what to retry.
    """

    def __init__(
        self,
        settings: XApiSettings,
        credentials: XCredentials | None,
        token: XToken | None,
        clock: Clock,
        on_token: Callable[[XToken], None],
    ) -> None:
        self._settings = settings
        self._credentials = credentials
        self._token = token
        self._clock = clock
        self._on_token = on_token
        self._token_lock = threading.Lock()
        self._http = httpx.Client(base_url=settings.api_base, timeout=settings.request_timeout_s)

    @property
    def redirect_uri(self) -> str:
        """The callback URL to register in the X app."""
        s = self._settings
        return f"http://{s.callback_host}:{s.callback_port}{s.callback_path}"

    def health(self) -> HealthStatus:
        """ok when credentials and a usable token are present. Sends nothing: every X request is billed."""
        if self._credentials is None or self._token is None:
            return HealthStatus.UNAVAILABLE
        if self._token.refresh_token is None and self._expiring(self._token):
            return HealthStatus.UNAVAILABLE
        return HealthStatus.OK

    def authorize_url(self, state: str, challenge: str) -> str:
        """X's consent page for this app, with PKCE (S256)."""
        query = {
            "response_type": "code",
            "client_id": self._require_credentials().client_id.get_secret_value(),
            "redirect_uri": self.redirect_uri,
            "scope": " ".join(self._settings.scopes),
            "state": state,
            "code_challenge": challenge,
            "code_challenge_method": "S256",
        }
        return self._settings.authorize_url + "?" + urllib.parse.urlencode(query, quote_via=urllib.parse.quote)

    def sign_in(self, open_browser: Callable[[str], object]) -> XToken:
        """Open X's consent page, wait for the redirect to the local callback, check state, exchange the code at once."""
        verifier = secrets.token_urlsafe(72)[:96]
        challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
        state = secrets.token_urlsafe(24)
        url = self.authorize_url(state, challenge)
        params = self._wait_for_callback(lambda: open_browser(url), state)
        code = params.get("code")
        if not code:
            logger.warning(f"X sign-in returned no code (error: {params.get('error', 'none')!r:.60})")
            raise AppError(ErrorCode.X_SIGN_IN_FAILED)
        return self.exchange_code(code, verifier)

    def exchange_code(self, code: str, verifier: str) -> XToken:
        """Trade an authorization code for a token."""
        form = {
            "grant_type": "authorization_code",
            "code": code,
            "redirect_uri": self.redirect_uri,
            "code_verifier": verifier,
        }
        return self._token_request(form, ErrorCode.X_SIGN_IN_FAILED)

    def refresh(self) -> XToken:
        """Trade the refresh token for a new token. Calls that overlap make one request: X's refresh tokens are
        single use, so the later callers get the token the first one received."""
        return self._refresh_from(self._token)

    def _refresh_from(self, seen: XToken | None) -> XToken:
        """Refresh unless another caller already replaced `seen`, the token this caller found stale."""
        with self._token_lock:
            current = self._token
            if current is not seen and current is not None:
                return current
            if current is None or current.refresh_token is None:
                raise AppError(ErrorCode.X_SIGN_IN_REQUIRED)
            form = {"grant_type": "refresh_token", "refresh_token": current.refresh_token.get_secret_value()}
            return self._token_request(form, ErrorCode.X_SIGN_IN_REQUIRED)

    def revoke(self, token: SecretStr, token_type_hint: str) -> bool:
        """POST the token revoke endpoint. A failure is logged and returns False: signing out goes on locally."""
        creds = self._credentials
        if creds is None:
            logger.warning("Token not revoked at X: no app credentials")
            return False
        form = {"token": token.get_secret_value(), "token_type_hint": token_type_hint}
        try:
            resp = self._post_form(self._settings.revoke_path, form, creds)
        except httpx.TransportError as exc:
            logger.warning(f"Token revoke failed: {type(exc).__name__}")
            return False
        if resp.status_code != 200:
            logger.warning(f"Token revoke answered {resp.status_code}")
            return False
        return True

    def me(self) -> XCallResult:
        """GET /2/users/me: the signed-in user."""
        resp, result = self._call("GET", "/2/users/me")
        if resp is None or result.outcome != StepOutcome.OK:
            return result
        try:
            user = XUser.model_validate(resp.json()["data"])
        except (ValueError, KeyError, TypeError, ValidationError):
            logger.warning("GET /2/users/me answered without a user")
            return result.model_copy(update={"outcome": StepOutcome.FAILED, "error": ErrorCode.X_REQUEST_REJECTED})
        return result.model_copy(update={"user": user})

    def delete_post(self, post_id: str) -> XCallResult:
        """DELETE /2/tweets/:id for a post or reply the user owns."""
        _require_ids(post_id)
        resp, result = self._call("DELETE", f"/2/tweets/{post_id}")
        if resp is None or result.outcome != StepOutcome.OK:
            return result
        return result if _data_flag(resp, "deleted") is True else _not_deleted(result)

    def lookup_reposts(self, repost_ids: Sequence[str]) -> XCallResult:
        """GET /2/tweets?ids=...: the post each repost points to. Billed per post returned."""
        _require_ids(*repost_ids)
        params = {"ids": ",".join(repost_ids), "tweet.fields": "referenced_tweets"}
        resp, result = self._call("GET", "/2/tweets", params)
        if resp is None or result.outcome != StepOutcome.OK:
            return result
        try:
            found = XLookupResponse.model_validate(resp.json()).data
        except (ValueError, ValidationError):
            logger.warning("GET /2/tweets answered with an unreadable body")
            return result.model_copy(update={"outcome": StepOutcome.FAILED, "error": ErrorCode.X_REQUEST_REJECTED})
        sources = {p.id: ref.id for p in found for ref in p.referenced_tweets if ref.type == "retweeted"}
        return result.model_copy(
            update={"source_ids": sources, "found_ids": [p.id for p in found], "billed_items": len(found)}
        )

    def unrepost(self, user_id: str, source_id: str) -> XCallResult:
        """DELETE /2/users/:id/retweets/:source_tweet_id."""
        _require_ids(user_id, source_id)
        resp, result = self._call("DELETE", f"/2/users/{user_id}/retweets/{source_id}")
        if resp is None or result.outcome != StepOutcome.OK:
            return result
        return result if _data_flag(resp, "retweeted") is False else _not_deleted(result)

    def close(self) -> None:
        """Close the HTTP connection pool."""
        self._http.close()

    def _call(
        self, method: str, path: str, params: dict[str, str] | None = None
    ) -> tuple[httpx.Response | None, XCallResult]:
        headers = {"Authorization": f"Bearer {self._access_token()}"}
        try:
            resp = self._http.request(method, path, params=params, headers=headers)
        except httpx.TransportError as exc:
            logger.warning(f"{method} {path.split('/')[2]} failed: {type(exc).__name__}")
            return None, XCallResult(outcome=StepOutcome.TRANSIENT_ERROR)
        return resp, _classify(resp)

    def _access_token(self) -> str:
        token = self._token
        if token is None:
            raise AppError(ErrorCode.X_SIGN_IN_REQUIRED)
        if self._expiring(token):
            token = self._refresh_from(token)
        return token.access_token.get_secret_value()

    def _expiring(self, token: XToken) -> bool:
        if token.expires_at is None:
            return False
        return self._clock.now() >= token.expires_at - self._settings.token_refresh_margin_s

    def _require_credentials(self) -> XCredentials:
        if self._credentials is None:
            raise AppError(ErrorCode.X_CREDENTIALS_MISSING)
        return self._credentials

    def _post_form(self, path: str, form: dict[str, str], creds: XCredentials) -> httpx.Response:
        """POST to an OAuth endpoint with the client id in the form and, for a web app, the secret as Basic auth."""
        client_id = creds.client_id.get_secret_value()
        secret = creds.client_secret
        auth = httpx.BasicAuth(client_id, secret.get_secret_value()) if secret else httpx.USE_CLIENT_DEFAULT
        return self._http.post(path, data={**form, "client_id": client_id}, auth=auth)

    def _token_request(self, form: dict[str, str], failure: ErrorCode) -> XToken:
        creds = self._require_credentials()
        try:
            resp = self._post_form(self._settings.token_path, form, creds)
        except httpx.TransportError as exc:
            logger.warning(f"Token request failed: {type(exc).__name__}")
            raise AppError(failure) from None
        if resp.status_code != 200:
            logger.warning(f"Token request answered {resp.status_code}")
            raise AppError(failure)
        try:
            body = XTokenResponse.model_validate(resp.json())
        except (ValueError, ValidationError):
            logger.warning("Token request answered with an unreadable body")
            raise AppError(failure) from None
        previous_refresh = self._token.refresh_token if self._token else None
        token = XToken(
            access_token=SecretStr(body.access_token),
            refresh_token=SecretStr(body.refresh_token) if body.refresh_token else previous_refresh,
            expires_at=self._clock.now() + body.expires_in if body.expires_in else None,
        )
        # Saved before it is used: X's refresh tokens are single use, so an unsaved one would be lost on a crash.
        self._on_token(token)
        self._token = token
        return token

    def _wait_for_callback(self, opened: Callable[[], object], state: str) -> dict[str, str]:
        """Serve the callback until a request carries this sign-in's state or the deadline passes. Any other request
        gets 400 and the wait goes on, so a stray or forged request cannot end the sign-in."""
        s = self._settings
        received: dict[str, str] = {}
        done = threading.Event()
        refused = threading.Event()

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self) -> None:  # noqa: N802
                parsed = urllib.parse.urlparse(self.path)
                if parsed.path != s.callback_path or done.is_set():
                    self.send_response(404)
                    self.end_headers()
                    return
                params = dict(urllib.parse.parse_qsl(parsed.query))
                if not secrets.compare_digest(params.get("state", "").encode(), state.encode()):
                    refused.set()
                    self.send_response(400)
                    self.end_headers()
                    return
                received.update(params)
                done.set()
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.end_headers()
                self.wfile.write(b"<p>Done. You can close this tab and go back to erase.</p>")

            def log_message(self, format: str, *args: Any) -> None:
                return

        try:
            server = HTTPServer((s.callback_host, s.callback_port), Handler)
        except OSError:
            logger.exception("The sign-in callback port is busy")
            raise AppError(ErrorCode.X_SIGN_IN_PORT_BUSY) from None
        server.timeout = _CALLBACK_POLL_S
        deadline = self._clock.now() + s.sign_in_timeout_s
        try:
            opened()
            while not done.is_set() and self._clock.now() < deadline:
                server.handle_request()
        finally:
            server.server_close()
        if not done.is_set():
            logger.warning("No sign-in callback with this attempt's state arrived in time")
            raise AppError(ErrorCode.X_SIGN_IN_STATE_MISMATCH if refused.is_set() else ErrorCode.X_SIGN_IN_TIMEOUT)
        return received


def _classify(resp: httpx.Response) -> XCallResult:
    status = resp.status_code
    rate = _rate_limit(resp.headers)
    if 200 <= status < 300:
        return XCallResult(outcome=StepOutcome.OK, http_status=status, rate=rate)
    outcome, error = {
        401: (StepOutcome.UNAUTHORIZED, None),
        402: (StepOutcome.BLOCKED, ErrorCode.X_PAYMENT_REQUIRED),
        403: (StepOutcome.FAILED, ErrorCode.X_FORBIDDEN),
        404: (StepOutcome.GONE, None),
        429: (StepOutcome.RATE_LIMITED, None),
    }.get(
        status,
        (StepOutcome.TRANSIENT_ERROR, None) if status >= 500 else (StepOutcome.FAILED, ErrorCode.X_REQUEST_REJECTED),
    )
    return XCallResult(outcome=outcome, http_status=status, error=error, rate=rate)


def _rate_limit(headers: httpx.Headers) -> RateLimitInfo:
    remaining = _number(headers.get("x-rate-limit-remaining"))
    return RateLimitInfo(
        remaining=int(remaining) if remaining is not None else None,
        reset_at=_number(headers.get("x-rate-limit-reset")),
        retry_after_s=_number(headers.get("retry-after")),
    )


def _number(value: str | None) -> float | None:
    if value is None:
        return None
    try:
        return float(value)
    except ValueError:
        return None


def _data_flag(resp: httpx.Response, key: str) -> object:
    try:
        data = resp.json()["data"]
        return data[key] if isinstance(data, dict) else None
    except (ValueError, KeyError, TypeError):
        return None


def _not_deleted(result: XCallResult) -> XCallResult:
    return result.model_copy(update={"outcome": StepOutcome.FAILED, "error": ErrorCode.X_NOT_DELETED})


def _require_ids(*ids: str) -> None:
    """Every id that goes into a URL must be an X id."""
    if not all(is_x_id(i) for i in ids):
        raise AppError(ErrorCode.X_ID_INVALID)
