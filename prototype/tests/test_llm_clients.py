"""LLM clients against a real local HTTP server speaking each provider's protocol."""

import json
import socket
import time
from typing import Any

import pytest
from llm_server import Recorded, Reply, anthropic_reply, ollama_reply, openai_reply, serve
from pydantic import SecretStr

from erase_proto.clients.llm.base import LlmClient, provider_schema
from erase_proto.clients.llm.factory import build_llm_client
from erase_proto.enums.health import HealthStatus
from erase_proto.enums.llm import ProviderKind
from erase_proto.errors import AppError, ErrorCode
from erase_proto.schemas.llm import GroupNameReply, LlmConnection
from erase_proto.schemas.settings import LlmSettings
from erase_proto.services.llm_config_service import LlmConfigService

SETTINGS = LlmSettings(backoff_base_s=2.0, max_attempts=3, timeout_s=5.0)
ANSWER = {"name": "كورة القدم", "description": "Football chatter, mostly about الأهلي.", "coherent": True}
SYSTEM = "Name the topic."
USER = "Posts:\n- الأهلي كسب\n- mesh mosade2 el match\n- What a goal"


def _client(
    kind: ProviderKind, url: str, sleeps: list[float] | None = None, settings: LlmSettings = SETTINGS
) -> LlmClient:
    connection = LlmConnection(
        preset="test",
        kind=kind,
        base_url=url,
        model="test-model",
        api_key=SecretStr("sk-test-key") if kind != ProviderKind.OLLAMA else None,
        local=True,
        concurrency=1,
    )
    client = build_llm_client(connection, settings)
    if sleeps is not None:
        client._sleep = sleeps.append
    return client


def _reply_for(kind: ProviderKind, answer: Any) -> Reply:
    if kind == ProviderKind.OLLAMA:
        return ollama_reply(answer)
    if kind == ProviderKind.OPENAI_COMPATIBLE:
        return openai_reply(answer)
    return anthropic_reply(answer if isinstance(answer, dict) else {})


def test_ollama_request_and_answer() -> None:
    with serve(lambda r: ollama_reply(ANSWER)) as server:
        result = _client(ProviderKind.OLLAMA, server.url).complete_json(SYSTEM, USER, GroupNameReply)
    assert result == GroupNameReply.model_validate(ANSWER)
    [request] = server.requests
    assert request.path == "/api/chat"
    body = request.body
    assert body["think"] is False and body["stream"] is False
    assert body["format"] == provider_schema(GroupNameReply)
    assert body["options"] == {"temperature": 0.0, "num_ctx": SETTINGS.num_ctx}
    assert body["messages"] == [{"role": "system", "content": SYSTEM}, {"role": "user", "content": USER}]


def test_provider_schema_is_closed_and_inlined() -> None:
    schema = provider_schema(GroupNameReply)
    assert schema["additionalProperties"] is False
    assert schema["required"] == ["name", "description", "coherent"]
    assert "$defs" not in json.dumps(schema) and "title" not in schema and "description" not in schema


def test_openai_strict_json_schema() -> None:
    with serve(lambda r: openai_reply(ANSWER)) as server:
        result = _client(ProviderKind.OPENAI_COMPATIBLE, server.url).complete_json(SYSTEM, USER, GroupNameReply)
    assert result.name == "كورة القدم"
    [request] = server.requests
    assert request.path == "/chat/completions"
    assert request.headers["authorization"] == "Bearer sk-test-key"
    fmt = request.body["response_format"]
    assert fmt["type"] == "json_schema"
    assert fmt["json_schema"] == {"name": "GroupNameReply", "schema": provider_schema(GroupNameReply), "strict": True}


def test_openai_falls_back_to_json_object_once_rejected() -> None:
    def handler(request: Recorded) -> Reply:
        if request.body["response_format"]["type"] == "json_schema":
            return Reply(status=400, body={"error": {"message": "response_format.type json_schema is unsupported"}})
        return openai_reply(ANSWER)

    with serve(handler) as server:
        client = _client(ProviderKind.OPENAI_COMPATIBLE, server.url)
        assert client.complete_json(SYSTEM, USER, GroupNameReply).coherent is True
        client.complete_json(SYSTEM, USER, GroupNameReply)
    formats = [r.body["response_format"]["type"] for r in server.requests]
    assert formats == ["json_schema", "json_object", "json_object"]
    system = server.requests[1].body["messages"][0]["content"]
    assert system.startswith(SYSTEM) and '"coherent"' in system


def test_openai_unrelated_400_is_an_error() -> None:
    with serve(lambda r: Reply(status=400, body={"error": {"message": "context length exceeded"}})) as server:
        with pytest.raises(AppError) as e:
            _client(ProviderKind.OPENAI_COMPATIBLE, server.url).complete_json(SYSTEM, USER, GroupNameReply)
    assert e.value.code == ErrorCode.LLM_REQUEST_FAILED
    assert len(server.requests) == 1


def test_anthropic_forced_tool_with_cached_system() -> None:
    with serve(lambda r: anthropic_reply(ANSWER, "GroupNameReply")) as server:
        result = _client(ProviderKind.ANTHROPIC, server.url).complete_json(SYSTEM, USER, GroupNameReply)
    assert result.description.endswith("الأهلي.")
    [request] = server.requests
    assert request.path == "/v1/messages"
    assert request.headers["x-api-key"] == "sk-test-key"
    assert request.headers["anthropic-version"] == "2023-06-01"
    body = request.body
    assert body["system"] == [{"type": "text", "text": SYSTEM, "cache_control": {"type": "ephemeral"}}]
    assert body["tools"][0]["name"] == "GroupNameReply"
    assert body["tools"][0]["input_schema"] == provider_schema(GroupNameReply)
    assert body["tool_choice"] == {"type": "tool", "name": "GroupNameReply"}
    assert body["messages"] == [{"role": "user", "content": USER}]
    assert body["max_tokens"] == SETTINGS.max_output_tokens


@pytest.mark.parametrize(
    ("kind", "status"),
    [
        (ProviderKind.OLLAMA, 429),
        (ProviderKind.OPENAI_COMPATIBLE, 429),
        (ProviderKind.ANTHROPIC, 429),
        (ProviderKind.ANTHROPIC, 529),
    ],
)
def test_retry_after_is_honored(kind: ProviderKind, status: int) -> None:
    calls: list[int] = []

    def handler(request: Recorded) -> Reply:
        calls.append(1)
        if len(calls) == 1:
            return Reply(status=status, body={"error": "slow down"}, headers={"retry-after": "7"})
        return _reply_for(kind, ANSWER)

    sleeps: list[float] = []
    with serve(handler) as server:
        result = _client(kind, server.url, sleeps).complete_json(SYSTEM, USER, GroupNameReply)
    assert result.coherent is True
    assert len(server.requests) == 2
    assert len(sleeps) == 1 and 6.9 < sleeps[0] <= 7.0


def test_5xx_backs_off_exponentially() -> None:
    calls: list[int] = []

    def handler(request: Recorded) -> Reply:
        calls.append(1)
        return Reply(status=503) if len(calls) < 3 else ollama_reply(ANSWER)

    sleeps: list[float] = []
    with serve(handler) as server:
        _client(ProviderKind.OLLAMA, server.url, sleeps).complete_json(SYSTEM, USER, GroupNameReply)
    assert [round(s) for s in sleeps] == [2, 4]


def test_rate_limit_that_never_clears_stops() -> None:
    sleeps: list[float] = []
    with serve(lambda r: Reply(status=429, headers={"retry-after": "1"})) as server:
        with pytest.raises(AppError) as e:
            _client(ProviderKind.OLLAMA, server.url, sleeps).complete_json(SYSTEM, USER, GroupNameReply)
    assert e.value.code == ErrorCode.LLM_RATE_LIMITED
    assert len(server.requests) == SETTINGS.max_attempts


def test_retry_after_longer_than_allowed_stops_without_retrying() -> None:
    sleeps: list[float] = []
    with serve(lambda r: Reply(status=429, headers={"retry-after": "3600"})) as server:
        with pytest.raises(AppError) as e:
            _client(ProviderKind.OLLAMA, server.url, sleeps).complete_json(SYSTEM, USER, GroupNameReply)
    assert e.value.code == ErrorCode.LLM_RATE_LIMITED
    assert len(server.requests) == 1 and sleeps == []


def test_closed_port_is_unavailable() -> None:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    client = _client(ProviderKind.OLLAMA, f"http://127.0.0.1:{port}")
    with pytest.raises(AppError) as e:
        client.complete_json(SYSTEM, USER, GroupNameReply)
    assert e.value.code == ErrorCode.LLM_UNAVAILABLE
    assert client.health() == HealthStatus.UNAVAILABLE


def test_slow_answer_times_out() -> None:
    def handler(request: Recorded) -> Reply:
        time.sleep(1.0)
        return ollama_reply(ANSWER)

    with serve(handler) as server:
        client = _client(ProviderKind.OLLAMA, server.url, settings=LlmSettings(timeout_s=0.2))
        with pytest.raises(AppError) as e:
            client.complete_json(SYSTEM, USER, GroupNameReply)
    assert e.value.code == ErrorCode.LLM_TIMEOUT


@pytest.mark.parametrize("kind", list(ProviderKind))
def test_invalid_answer_is_repaired_once(kind: ProviderKind) -> None:
    calls: list[int] = []

    def handler(request: Recorded) -> Reply:
        calls.append(1)
        bad: Any = {"name": "Football"} if kind == ProviderKind.ANTHROPIC else "```json\n{not json"
        return _reply_for(kind, bad if len(calls) == 1 else ANSWER)

    with serve(handler) as server:
        result = _client(kind, server.url).complete_json(SYSTEM, USER, GroupNameReply)
    assert result.name == ANSWER["name"]
    first, second = server.requests
    messages = second.body["messages"]
    assert messages[-3] == first.body["messages"][-1]
    assert messages[-2]["role"] == "assistant"
    assert messages[-1]["role"] == "user" and "did not match" in messages[-1]["content"]


def test_answer_inside_code_fence_is_read() -> None:
    fenced = "```json\n" + json.dumps(ANSWER, ensure_ascii=False) + "\n```"
    with serve(lambda r: ollama_reply(fenced)) as server:
        assert _client(ProviderKind.OLLAMA, server.url).complete_json(SYSTEM, USER, GroupNameReply).coherent


def test_invalid_twice_is_an_error() -> None:
    with serve(lambda r: ollama_reply({"name": "x"})) as server:
        with pytest.raises(AppError) as e:
            _client(ProviderKind.OLLAMA, server.url).complete_json(SYSTEM, USER, GroupNameReply)
    assert e.value.code == ErrorCode.LLM_OUTPUT_INVALID
    assert len(server.requests) == 2


@pytest.mark.parametrize(
    ("status", "code"),
    [(401, ErrorCode.LLM_AUTH_FAILED), (403, ErrorCode.LLM_AUTH_FAILED), (404, ErrorCode.LLM_MODEL_NOT_FOUND)],
)
def test_client_errors_are_not_retried(status: int, code: ErrorCode) -> None:
    with serve(lambda r: Reply(status=status)) as server:
        with pytest.raises(AppError) as e:
            _client(ProviderKind.ANTHROPIC, server.url).complete_json(SYSTEM, USER, GroupNameReply)
    assert e.value.code == code
    assert len(server.requests) == 1


def test_health_and_model_check() -> None:
    def handler(request: Recorded) -> Reply:
        if request.path == "/api/tags":
            return Reply(body={"models": [{"name": "test-model:latest"}, {"name": "llama3:8b"}]})
        if request.path == "/models":
            return Reply(body={"data": [{"id": "other-model"}]})
        if request.path == "/v1/models":
            return Reply(body={"data": [{"id": "test-model"}]})
        return anthropic_reply({})

    with serve(handler) as server:
        assert _client(ProviderKind.OLLAMA, server.url).health() == HealthStatus.OK
        assert _client(ProviderKind.ANTHROPIC, server.url).health() == HealthStatus.OK
        openai = _client(ProviderKind.OPENAI_COMPATIBLE, server.url)
        assert openai.health() == HealthStatus.UNAVAILABLE
        check = LlmConfigService.check(openai)
    assert check.status == HealthStatus.UNAVAILABLE
    assert check.error == ErrorCode.LLM_MODEL_NOT_FOUND and check.models == ["other-model"]
    ping = next(r for r in server.requests if r.path == "/v1/messages")
    assert ping.body["max_tokens"] == 1
