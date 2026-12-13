"""A real HTTP server on 127.0.0.1 for LLM client and service tests, plus a keyword "model" that answers the
naming, taxonomy and classification requests the way a provider would."""

import json
import threading
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

from pydantic import BaseModel, Field


class Recorded(BaseModel):
    """One request the server received."""

    method: str
    path: str
    headers: dict[str, str]
    body: Any = None


class Reply(BaseModel):
    """What the server sends back."""

    status: int = 200
    body: Any = Field(default_factory=dict)
    headers: dict[str, str] = Field(default_factory=dict)


Handler = Callable[[Recorded], Reply]


class LlmServer:
    """Serves `handler` and records every request."""

    def __init__(self, handler: Handler) -> None:
        self.handler = handler
        self.requests: list[Recorded] = []
        self._lock = threading.Lock()
        outer = self

        class _Handler(BaseHTTPRequestHandler):
            def do_GET(self) -> None:
                self._serve(None)

            def do_POST(self) -> None:
                length = int(self.headers.get("content-length") or 0)
                self._serve(json.loads(self.rfile.read(length)) if length else None)

            def _serve(self, body: Any) -> None:
                request = Recorded(
                    method=self.command,
                    path=self.path,
                    headers={k.lower(): v for k, v in self.headers.items()},
                    body=body,
                )
                with outer._lock:
                    outer.requests.append(request)
                reply = outer.handler(request)
                data = reply.body if isinstance(reply.body, bytes) else json.dumps(reply.body).encode()
                try:
                    self.send_response(reply.status)
                    self.send_header("content-type", "application/json")
                    self.send_header("content-length", str(len(data)))
                    for k, v in reply.headers.items():
                        self.send_header(k, v)
                    self.end_headers()
                    self.wfile.write(data)
                except (BrokenPipeError, ConnectionResetError):
                    return  # the client gave up first, as in the timeout test

            def log_message(self, format: str, *args: Any) -> None:
                return

        self._server = ThreadingHTTPServer(("127.0.0.1", 0), _Handler)
        self.url = f"http://127.0.0.1:{self._server.server_address[1]}"
        self._thread = threading.Thread(target=self._server.serve_forever, args=(0.02,), daemon=True)

    def posts(self) -> list[Recorded]:
        return [r for r in self.requests if r.method == "POST"]


@contextmanager
def serve(handler: Handler) -> Iterator[LlmServer]:
    server = LlmServer(handler)
    server._thread.start()
    try:
        yield server
    finally:
        server._server.shutdown()
        server._server.server_close()


def ollama_reply(answer: Any) -> Reply:
    content = answer if isinstance(answer, str) else json.dumps(answer, ensure_ascii=False)
    return Reply(body={"model": "m", "message": {"role": "assistant", "content": content}, "done": True})


def openai_reply(answer: Any) -> Reply:
    content = answer if isinstance(answer, str) else json.dumps(answer, ensure_ascii=False)
    return Reply(body={"id": "x", "choices": [{"index": 0, "message": {"role": "assistant", "content": content}}]})


def anthropic_reply(answer: dict[str, Any], name: str = "answer") -> Reply:
    return Reply(
        body={
            "id": "msg_1",
            "type": "message",
            "content": [{"type": "tool_use", "id": "toolu_1", "name": name, "input": answer}],
            "stop_reason": "tool_use",
        }
    )


# Keyword topics of the fake model: English, Egyptian Arabic and Arabizi words of the synthetic archive.
TOPICS: dict[str, list[str]] = {
    "Football": ["match", "goal", "league", "ماتش", "الماتش", "الأهلي", "الزمالك", "جون", "موسم", "el match", "kora"],
    "AI and coding": [
        "llm",
        "model",
        "rag",
        "code",
        "bug",
        "deploy",
        "attention",
        "tests",
        "refactor",
        "webassembly",
        "rust",
        "python",
        "الكود",
        "ريفاكتور",
        "الموديلات",
        "التيستات",
        "فيتشر",
    ],
    "Faith": ["اللهم", "ربنا", "الله", "دعاء", "صلاة", "الفجر", "rabena", "prayer", "ramadan", "رمضان"],
    "University life": ["exam", "uni", "lecture", "امتحان", "الامتحان", "المحاضرة", "الكلية", "mid", "final"],
    "Food": ["ملوخية", "بسبوسة", "كبدة", "اكل", "food", "koshary", "كشري", "دايت"],
}


def topic_of(text: str) -> str | None:
    lowered = text.lower()
    scores = {t: sum(1 for w in words if w in lowered) for t, words in TOPICS.items()}
    best = max(scores, key=lambda t: scores[t])
    return best if scores[best] else None


class KeywordModel:
    """Answers like an Ollama model: naming, taxonomy and classification requests by keywords.
    `drop` lists texts it leaves out of classification replies, `drop_once` only on their first appearance."""

    def __init__(self, drop: tuple[str, ...] = (), drop_once: tuple[str, ...] = ()) -> None:
        self.drop = drop
        self.drop_once = set(drop_once)

    def __call__(self, request: Recorded) -> Reply:
        if request.path == "/api/tags":
            return Reply(body={"models": [{"name": "qwen3:14b"}]})
        body = request.body
        properties = body["format"]["properties"]
        user = body["messages"][-1]["content"]
        if "coherent" in properties:
            return ollama_reply(self._name(user))
        if "categories" in properties:
            return ollama_reply(self._taxonomy(user))
        items_schema = properties["items"]["items"]
        return ollama_reply(self._labels(user, items_schema))

    def _name(self, user: str) -> dict[str, Any]:
        topic = topic_of(user) or "Daily life and humor"
        return {"name": topic, "description": f"Posts about {topic.lower()}.", "coherent": topic_of(user) is not None}

    def _taxonomy(self, user: str) -> dict[str, Any]:
        by_name: dict[str, list[int]] = {}
        for line in user.splitlines()[1:]:
            gid, rest = line.split(": ", 1)
            name = rest.split(" (", 1)[0]
            by_name.setdefault(name, []).append(int(gid))
        return {
            "categories": [
                {"name": name, "description": f"Posts about {name.lower()}.", "group_ids": ids}
                for name, ids in by_name.items()
            ]
        }

    def _labels(self, user: str, item_schema: dict[str, Any]) -> dict[str, Any]:
        names = item_schema["properties"]["categories"]["items"]["enum"]
        with_relevance = "relevance" in item_schema["properties"]
        items = []
        for post in json.loads(user):
            text = post["text"]
            if any(d in text for d in self.drop):
                continue
            once = next((d for d in self.drop_once if d in text), None)
            if once is not None:
                self.drop_once.discard(once)
                continue
            topic = topic_of(text)
            if topic not in names:
                topic = "Daily life and humor" if "Daily life and humor" in names else None
            item: dict[str, Any] = {
                "id": post["n"],
                "has_topic": topic is not None,
                "categories": [topic] if topic else ["No topic"],
                "confidence": "high" if topic_of(text) else "low",
            }
            if with_relevance:
                item["relevance"] = "keep" if topic == "AI and coding" else "off_topic"
            items.append(item)
        return {"items": items}
