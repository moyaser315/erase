"""Test doubles for deletion: a real HTTP server on 127.0.0.1 that speaks the X endpoints, and a fake clock.

The server behaves like X for one account by default; a test overrides any answer with `route`. It never talks to
the real X.
"""

import json
import re
import socket
import threading
import urllib.parse
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

from pydantic import BaseModel, Field

from erase_proto.enums.post import LangClass, PostKind
from erase_proto.schemas.archive import Account, Archive, Post

OWNER_ID = "4242"
OWNER_HANDLE = "erase_test"
TEXTS = ["الحمد لله على كل حال", "ana msh 3aref leh keda", "Shipping today 🚀 مع الفريق"]


def free_port() -> int:
    """A port nothing listens on (for the closed-port cases and callback servers)."""
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def archive_of(*items: tuple[str, PostKind]) -> Archive:
    """An archive of the owner with these posts; texts rotate through Arabic, Arabizi and mixed."""
    posts = [
        Post(
            id=post_id,
            created_at="2026-01-01T00:00:00Z",
            kind=kind,
            text=TEXTS[n % len(TEXTS)],
            clean_text=TEXTS[n % len(TEXTS)],
            x_lang="und",
            lang_class=LangClass.LATIN,
            reply_to_id=None,
            reply_to_handle=None,
            repost_of_handle="someone" if kind == PostKind.REPOST else None,
            likes=0,
            reposts=0,
            urls=[],
            mentions=[],
            hashtags=[],
            has_media=False,
        )
        for n, (post_id, kind) in enumerate(items)
    ]
    account = Account(account_id=OWNER_ID, username=OWNER_HANDLE)
    return Archive(source=Path("unused"), account=account, posts=posts, wrappers=[])


class FakeClock:
    """A real Clock: time moves only when someone waits, and every wait is recorded."""

    def __init__(self, start: float = 1_000_000.0) -> None:
        self.t = start
        self.waits: list[float] = []

    def now(self) -> float:
        return self.t

    def wait(self, seconds: float, stop: threading.Event) -> bool:
        if stop.is_set():
            return True
        self.waits.append(seconds)
        self.t += max(0.0, seconds)
        return stop.is_set()


class Recorded(BaseModel):
    """One request the server received, stamped with the fake clock's time."""

    at: float
    method: str
    path: str
    query: dict[str, str]
    headers: dict[str, str]
    form: dict[str, str]


class Reply(BaseModel):
    """An answer that overrides the default."""

    status: int = 200
    body: Any = Field(default_factory=dict)
    headers: dict[str, str] = Field(default_factory=dict)


class FakeX:
    """X's endpoints for one account: token, me, delete, lookup, unrepost."""

    def __init__(self, clock: FakeClock) -> None:
        self.clock = clock
        self.user_id = OWNER_ID
        self.username = OWNER_HANDLE
        self.sources: dict[str, str] = {}  # repost id -> reposted post id
        self.missing: set[str] = set()  # post ids X answers 404 for
        self.route: Callable[[Recorded], Reply | None] = lambda req: None
        self.requests: list[Recorded] = []
        self.url = ""
        self._tokens = 0

    def api(self) -> list[Recorded]:
        """Requests other than the OAuth endpoints."""
        return [r for r in self.requests if not r.path.startswith("/2/oauth2/")]

    def answer(self, req: Recorded) -> Reply:
        override = self.route(req)
        if override is not None:
            return override
        if req.path == "/2/oauth2/token":
            self._tokens += 1
            return Reply(
                body={
                    "access_token": f"access-{self._tokens}",
                    "refresh_token": f"refresh-{self._tokens}",
                    "expires_in": 7200,
                }
            )
        if req.path == "/2/oauth2/revoke":
            return Reply(body={"revoked": True})
        if req.path == "/2/users/me":
            return Reply(body={"data": {"id": self.user_id, "username": self.username, "name": "Erase Test"}})
        if m := re.fullmatch(r"/2/tweets/(\d+)", req.path):
            if m.group(1) in self.missing:
                return Reply(status=404, body={"title": "Not Found Error"})
            return Reply(body={"data": {"deleted": True}})
        if req.path == "/2/tweets":
            ids = req.query["ids"].split(",")
            data = [
                {
                    "id": i,
                    "text": "RT @someone: نص عربي و kalam 3arabizi",
                    "referenced_tweets": [{"type": "retweeted", "id": self.sources[i]}],
                }
                for i in ids
                if i in self.sources
            ]
            errors = [{"resource_id": i, "title": "Not Found Error"} for i in ids if i not in self.sources]
            return Reply(body={"data": data, "errors": errors} if data else {"errors": errors})
        if re.fullmatch(r"/2/users/\d+/retweets/\d+", req.path):
            return Reply(body={"data": {"retweeted": False}})
        return Reply(status=404, body={"title": "Not Found"})


@contextmanager
def serve_x(clock: FakeClock) -> Iterator[FakeX]:
    """Start a FakeX on a free port."""
    fake = FakeX(clock)

    class Handler(BaseHTTPRequestHandler):
        def _handle(self) -> None:
            parsed = urllib.parse.urlparse(self.path)
            length = int(self.headers.get("content-length") or 0)
            body = self.rfile.read(length).decode()
            req = Recorded(
                at=clock.now(),
                method=self.command,
                path=parsed.path,
                query=dict(urllib.parse.parse_qsl(parsed.query)),
                headers={k.lower(): v for k, v in self.headers.items()},
                form=dict(urllib.parse.parse_qsl(body)),
            )
            fake.requests.append(req)
            reply = fake.answer(req)
            payload = json.dumps(reply.body, ensure_ascii=False).encode()
            self.send_response(reply.status)
            self.send_header("content-type", "application/json")
            self.send_header("content-length", str(len(payload)))
            for k, v in reply.headers.items():
                self.send_header(k, v)
            self.end_headers()
            self.wfile.write(payload)

        do_GET = do_POST = do_DELETE = _handle  # noqa: N815

        def log_message(self, format: str, *args: Any) -> None:
            return

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    fake.url = f"http://127.0.0.1:{server.server_address[1]}"
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield fake
    finally:
        server.shutdown()
        server.server_close()
