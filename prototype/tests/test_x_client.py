"""XClient against a real local HTTP server that speaks X's endpoints. Nothing reaches the real X."""

import base64
import hashlib
import logging
import socket
import threading
import time
import urllib.parse
from collections.abc import Callable, Iterator

import httpx
import pytest
from pydantic import SecretStr
from x_fakes import FakeClock, FakeX, Recorded, Reply, free_port, serve_x

from erase_proto.clients.x_client import XClient
from erase_proto.clock import SystemClock
from erase_proto.config import Settings
from erase_proto.enums.deletion import StepOutcome
from erase_proto.enums.health import HealthStatus
from erase_proto.errors import AppError, ErrorCode
from erase_proto.schemas.deletion import XCredentials, XToken
from erase_proto.schemas.settings import XApiSettings
from erase_proto.services.x_auth_service import XAuthService

CREDS = XCredentials(client_id=SecretStr("cid"))


@pytest.fixture
def clock() -> FakeClock:
    return FakeClock()


@pytest.fixture
def x(clock: FakeClock) -> Iterator[FakeX]:
    with serve_x(clock) as fake:
        yield fake


def make(
    x: FakeX,
    clock: FakeClock,
    token: XToken | None = None,
    creds: XCredentials | None = CREDS,
    saved: list[XToken] | None = None,
    **settings: object,
) -> XClient:
    s = XApiSettings.model_validate({"api_base": x.url, "callback_port": free_port(), **settings})
    sink = saved if saved is not None else []
    return XClient(s, creds, token, clock, sink.append)


def token(access: str = "a1", refresh: str | None = "r1", expires_at: float | None = None) -> XToken:
    return XToken(
        access_token=SecretStr(access),
        refresh_token=SecretStr(refresh) if refresh else None,
        expires_at=expires_at,
    )


def fake_browser(answer: Callable[[dict[str, str]], dict[str, str]]) -> Callable[[str], None]:
    """Plays the user's browser: reads the consent URL and calls the local callback like X's redirect would."""

    def open_url(url: str) -> None:
        q = dict(urllib.parse.parse_qsl(urllib.parse.urlparse(url).query))
        params = answer(q)
        target = q["redirect_uri"] + "?" + urllib.parse.urlencode(params)
        threading.Thread(target=lambda: httpx.get(target, timeout=5.0), daemon=True).start()

    return open_url


def test_sign_in_uses_pkce_checks_state_and_exchanges_the_code(x: FakeX, clock: FakeClock) -> None:
    seen: dict[str, str] = {}

    def consent(q: dict[str, str]) -> dict[str, str]:
        seen.update(q)
        return {"code": "the-code", "state": q["state"]}

    saved: list[XToken] = []
    client = make(x, clock, saved=saved)
    tok = client.sign_in(fake_browser(consent))
    assert tok.access_token.get_secret_value() == "access-1" and tok.expires_at == clock.now() + 7200
    assert saved == [tok]
    assert seen["scope"] == "tweet.read tweet.write users.read offline.access"
    assert seen["code_challenge_method"] == "S256" and seen["redirect_uri"] == client.redirect_uri
    (req,) = x.requests
    assert req.path == "/2/oauth2/token" and "authorization" not in req.headers  # native app: no secret
    form = req.form
    assert form["grant_type"] == "authorization_code" and form["code"] == "the-code" and form["client_id"] == "cid"
    verifier = form["code_verifier"]
    assert 43 <= len(verifier) <= 128
    assert (
        seen["code_challenge"]
        == base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    )


def test_a_foreign_state_gets_400_and_the_wait_goes_on(x: FakeX, clock: FakeClock) -> None:
    statuses: list[int] = []

    def open_url(url: str) -> None:
        q = dict(urllib.parse.parse_qsl(urllib.parse.urlparse(url).query))

        def user() -> None:
            for state in ("not-ours", "", q["state"][:-1] + "x", q["state"]):
                target = q["redirect_uri"] + "?" + urllib.parse.urlencode({"code": f"code-{state}", "state": state})
                statuses.append(httpx.get(target, timeout=5.0).status_code)

        threading.Thread(target=user, daemon=True).start()

    tok = make(x, clock).sign_in(open_url)
    assert statuses == [400, 400, 400, 200] and tok.access_token.get_secret_value() == "access-1"
    (req,) = x.requests
    assert req.form["code"].startswith("code-") and req.form["code"] not in ("code-not-ours", "code-")


def test_only_foreign_states_until_the_deadline_is_a_mismatch(x: FakeX, caplog: pytest.LogCaptureFixture) -> None:
    s = XApiSettings(api_base=x.url, callback_port=free_port(), sign_in_timeout_s=0.8)
    client = XClient(s, CREDS, None, SystemClock(), lambda t: None)
    with pytest.raises(AppError) as e:
        client.sign_in(fake_browser(lambda q: {"code": "c", "state": "not-ours"}))
    assert e.value.code == ErrorCode.X_SIGN_IN_STATE_MISMATCH
    assert x.requests == []
    noisy = "\x1b[31m" + "x" * 500
    with caplog.at_level(logging.WARNING), pytest.raises(AppError) as e:
        make(x, FakeClock()).sign_in(fake_browser(lambda q: {"error": noisy, "state": q["state"]}))
    assert e.value.code == ErrorCode.X_SIGN_IN_FAILED
    line = next(r.getMessage() for r in caplog.records if "no code" in r.getMessage())
    assert "\x1b" not in line and "\\x1b" in line and len(line) < 120  # a short repr, never the raw value


def test_sign_in_denied_or_timed_out(x: FakeX, clock: FakeClock) -> None:
    with pytest.raises(AppError) as e:
        make(x, clock).sign_in(fake_browser(lambda q: {"error": "access_denied", "state": q["state"]}))
    assert e.value.code == ErrorCode.X_SIGN_IN_FAILED
    s = XApiSettings(api_base=x.url, callback_port=free_port(), sign_in_timeout_s=0.6)
    with pytest.raises(AppError) as e:
        XClient(s, CREDS, None, SystemClock(), lambda t: None).sign_in(lambda url: None)
    assert e.value.code == ErrorCode.X_SIGN_IN_TIMEOUT


def test_sign_in_port_busy(x: FakeX, clock: FakeClock) -> None:
    with socket.socket() as busy:
        busy.bind(("127.0.0.1", 0))
        busy.listen()
        client = make(x, clock, callback_port=busy.getsockname()[1])
        with pytest.raises(AppError) as e:
            client.sign_in(lambda url: None)
    assert e.value.code == ErrorCode.X_SIGN_IN_PORT_BUSY


def test_web_app_sends_its_secret_with_basic_auth(x: FakeX, clock: FakeClock) -> None:
    creds = XCredentials(client_id=SecretStr("cid"), client_secret=SecretStr("shh"))
    make(x, clock, creds=creds).exchange_code("c", "v" * 50)
    assert x.requests[0].headers["authorization"] == "Basic " + base64.b64encode(b"cid:shh").decode()


def test_refresh_rotates_the_token_and_a_refused_refresh_needs_sign_in(x: FakeX, clock: FakeClock) -> None:
    saved: list[XToken] = []
    client = make(x, clock, token=token(), saved=saved)
    new = client.refresh()
    assert x.requests[0].form == {"grant_type": "refresh_token", "refresh_token": "r1", "client_id": "cid"}
    assert new.refresh_token == SecretStr("refresh-1") and saved == [new]
    x.route = lambda req: Reply(status=400, body={"error": "invalid_request"})
    with pytest.raises(AppError) as e:
        client.refresh()
    assert e.value.code == ErrorCode.X_SIGN_IN_REQUIRED
    with pytest.raises(AppError) as e:
        make(x, clock, token=token(refresh=None)).refresh()
    assert e.value.code == ErrorCode.X_SIGN_IN_REQUIRED


def test_refreshes_that_overlap_make_one_request_and_the_token_is_saved_first(x: FakeX, clock: FakeClock) -> None:
    def slow_token(req: Recorded) -> Reply | None:
        if req.path == "/2/oauth2/token":
            time.sleep(0.3)  # both callers are waiting before the first answer arrives
        return None

    x.route = slow_token
    saved: list[XToken] = []
    client = make(x, clock, token=token(), saved=saved)
    start = threading.Barrier(2)
    results: list[XToken] = []

    def refresh() -> None:
        start.wait()
        results.append(client.refresh())

    threads = [threading.Thread(target=refresh) for _ in range(2)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(timeout=10)
    assert [r.path for r in x.requests] == ["/2/oauth2/token"]
    assert len(results) == 2 and results[0] is results[1] and saved == [results[0]]
    # The new token reaches the store before any request uses it.
    x.route = lambda req: None
    order: list[str] = []
    client2 = XClient(
        XApiSettings(api_base=x.url),
        CREDS,
        token(expires_at=clock.now()),
        clock,
        lambda t: order.append(f"saved {t.access_token.get_secret_value()} after {len(x.requests)} requests"),
    )
    client2.delete_post("101")
    assert order == ["saved access-2 after 2 requests"] and x.requests[-1].headers["authorization"] == "Bearer access-2"


def test_ids_that_are_not_x_ids_never_reach_a_url(x: FakeX, clock: FakeClock) -> None:
    client = make(x, clock, token=token())
    calls: list[Callable[[], object]] = [
        lambda: client.delete_post("../2/users/me"),
        lambda: client.delete_post("101?x=1"),
        lambda: client.lookup_reposts(["901", "9 02"]),
        lambda: client.unrepost("4242", "../../../tweets/999"),
        lambda: client.unrepost("42/42", "555"),
    ]
    for call in calls:
        with pytest.raises(AppError) as e:
            call()
        assert e.value.code == ErrorCode.X_ID_INVALID
    assert x.requests == []
    x.route = lambda req: Reply(
        body={"data": [{"id": "901", "referenced_tweets": [{"type": "retweeted", "id": "../9"}]}]}
    )
    bad = client.lookup_reposts(["901"])
    assert (bad.outcome, bad.error, bad.source_ids) == (StepOutcome.FAILED, ErrorCode.X_REQUEST_REJECTED, {})
    x.route = lambda req: Reply(body={"data": {"id": "42/../1", "username": "erase_test"}})
    me = client.me()
    assert (me.outcome, me.user) == (StepOutcome.FAILED, None)


def test_sign_out_revokes_both_tokens_then_forgets_them(x: FakeX, clock: FakeClock) -> None:
    secrets = Settings().secrets
    XAuthService.save_token(token(access="acc", refresh="ref"), secrets)
    creds = XCredentials(client_id=SecretStr("cid"), client_secret=SecretStr("shh"))
    XAuthService.sign_out(make(x, clock, creds=creds), secrets)
    assert [(r.path, r.form) for r in x.requests] == [
        ("/2/oauth2/revoke", {"token": "ref", "token_type_hint": "refresh_token", "client_id": "cid"}),
        ("/2/oauth2/revoke", {"token": "acc", "token_type_hint": "access_token", "client_id": "cid"}),
    ]
    assert all(r.headers["authorization"] == "Basic " + base64.b64encode(b"cid:shh").decode() for r in x.requests)
    assert XAuthService.token(secrets) is None
    XAuthService.save_token(token(access="acc2", refresh=None), secrets)
    x.route = lambda req: Reply(status=503)
    XAuthService.sign_out(make(x, clock), secrets)  # X refuses: logged, and the token is still deleted here
    assert XAuthService.token(secrets) is None and x.requests[-1].form["token"] == "acc2"


def test_an_expiring_token_is_refreshed_before_the_request(x: FakeX, clock: FakeClock) -> None:
    client = make(x, clock, token=token(expires_at=clock.now() + 30))
    assert client.delete_post("1700000000000000001").outcome == StepOutcome.OK
    assert [r.path for r in x.requests] == ["/2/oauth2/token", "/2/tweets/1700000000000000001"]
    assert x.requests[1].headers["authorization"] == "Bearer access-1"


def test_me_delete_lookup_unrepost(x: FakeX, clock: FakeClock) -> None:
    x.sources = {"901": "555", "902": "556"}
    client = make(x, clock, token=token())
    me = client.me()
    assert me.outcome == StepOutcome.OK and me.user is not None and me.user.id == "4242"
    assert client.delete_post("101").outcome == StepOutcome.OK
    looked = client.lookup_reposts(["901", "902", "903"])
    assert looked.outcome == StepOutcome.OK and looked.source_ids == {"901": "555", "902": "556"}
    assert looked.found_ids == ["901", "902"] and looked.billed_items == 2
    assert client.unrepost("4242", "555").outcome == StepOutcome.OK
    assert [(r.method, r.path) for r in x.requests] == [
        ("GET", "/2/users/me"),
        ("DELETE", "/2/tweets/101"),
        ("GET", "/2/tweets"),
        ("DELETE", "/2/users/4242/retweets/555"),
    ]
    assert x.requests[2].query == {"ids": "901,902,903", "tweet.fields": "referenced_tweets"}
    assert all(r.headers["authorization"] == "Bearer a1" for r in x.requests)


def test_a_200_that_did_not_delete_is_a_failure(x: FakeX, clock: FakeClock) -> None:
    x.route = lambda req: Reply(body={"data": {"deleted": False}})
    result = make(x, clock, token=token()).delete_post("101")
    assert (result.outcome, result.error) == (StepOutcome.FAILED, ErrorCode.X_NOT_DELETED)


@pytest.mark.parametrize(
    ("status", "outcome", "error"),
    [
        (401, StepOutcome.UNAUTHORIZED, None),
        (402, StepOutcome.BLOCKED, ErrorCode.X_PAYMENT_REQUIRED),
        (403, StepOutcome.FAILED, ErrorCode.X_FORBIDDEN),
        (404, StepOutcome.GONE, None),
        (400, StepOutcome.FAILED, ErrorCode.X_REQUEST_REJECTED),
        (503, StepOutcome.TRANSIENT_ERROR, None),
    ],
)
def test_status_codes(x: FakeX, clock: FakeClock, status: int, outcome: StepOutcome, error: ErrorCode | None) -> None:
    x.route = lambda req: Reply(status=status, body={"title": "x"})
    result = make(x, clock, token=token()).delete_post("101")
    assert (result.outcome, result.error, result.http_status) == (outcome, error, status)


def test_429_carries_the_rate_limit_headers(x: FakeX, clock: FakeClock) -> None:
    headers = {"x-rate-limit-remaining": "0", "x-rate-limit-reset": "1000900", "retry-after": "120"}
    x.route = lambda req: Reply(status=429, headers=headers)
    result = make(x, clock, token=token()).delete_post("101")
    assert result.outcome == StepOutcome.RATE_LIMITED
    assert (result.rate.remaining, result.rate.reset_at, result.rate.retry_after_s) == (0, 1000900.0, 120.0)


def test_closed_port_is_a_transient_error(clock: FakeClock) -> None:
    s = XApiSettings(api_base=f"http://127.0.0.1:{free_port()}", request_timeout_s=2.0)
    result = XClient(s, CREDS, token(), clock, lambda t: None).delete_post("101")
    assert result.outcome == StepOutcome.TRANSIENT_ERROR and result.http_status is None


def test_health_sends_nothing_and_requests_need_a_sign_in(x: FakeX, clock: FakeClock) -> None:
    assert make(x, clock, token=token()).health() == HealthStatus.OK
    assert make(x, clock, token=None).health() == HealthStatus.UNAVAILABLE
    assert make(x, clock, token=token(refresh=None, expires_at=clock.now() - 1)).health() == HealthStatus.UNAVAILABLE
    assert make(x, clock, creds=None, token=token()).health() == HealthStatus.UNAVAILABLE
    with pytest.raises(AppError) as e:
        make(x, clock, token=None).delete_post("101")
    assert e.value.code == ErrorCode.X_SIGN_IN_REQUIRED
    with pytest.raises(AppError) as e:
        make(x, clock, creds=None).authorize_url("s", "c")
    assert e.value.code == ErrorCode.X_CREDENTIALS_MISSING
    assert x.requests == []
