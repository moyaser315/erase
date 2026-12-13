import copy
import email.utils
import logging
import threading
import time
from abc import ABC, abstractmethod
from collections.abc import Callable
from typing import Any, TypeVar

import httpx
from pydantic import BaseModel, ValidationError

from erase_proto.enums.health import HealthStatus
from erase_proto.enums.llm import ChatRole
from erase_proto.errors import AppError, ErrorCode
from erase_proto.schemas.llm import ChatMessage, LlmConnection
from erase_proto.schemas.settings import LlmSettings

logger = logging.getLogger(__name__)

T = TypeVar("T", bound=BaseModel)

# 529 is Anthropic's "overloaded".
_RETRYABLE = {429, 500, 502, 503, 504, 529}
_RATE_LIMITED = {429, 529}

# String limits are checked by validation, not sent: providers' structured output supports them unevenly, and a
# reply that breaks them goes through the repair round.
_NOT_SENT = {"title", "default", "pattern", "minLength", "maxLength"}

_REPAIR_PROMPT = (
    "Your reply did not match the required JSON schema. Problems:\n{errors}\n\n"
    "Reply again with only the corrected JSON object, covering everything the first message asked for."
)


class LlmClient(ABC):
    """One LLM provider. `complete_json` returns a validated Pydantic model, with one repair round."""

    def __init__(
        self, connection: LlmConnection, settings: LlmSettings, sleep: Callable[[float], None] = time.sleep
    ) -> None:
        self.connection = connection
        self.name = f"{connection.provider_id}/{connection.model}"
        self._settings = settings
        self._sleep = sleep
        self._http = httpx.Client(
            base_url=connection.base_url.rstrip("/"),
            timeout=httpx.Timeout(settings.timeout_s, connect=settings.connect_timeout_s),
            headers=self._headers(),
        )
        # After a 429 every thread waits until this monotonic time, so parallel requests back off together.
        self._not_before = 0.0
        self._lock = threading.Lock()

    def complete_json(self, system: str, user: str, schema_model: type[T]) -> T:
        """Ask for JSON matching schema_model. An invalid reply is sent back once with the validation errors."""
        schema = provider_schema(schema_model)
        messages = [ChatMessage(role=ChatRole.USER, content=user)]
        raw = self._complete(system, messages, schema, schema_model.__name__)
        try:
            return schema_model.model_validate_json(_json_object(raw))
        except ValidationError as e:
            logger.warning(f"{self.name}: reply had {e.error_count()} schema errors; asking for a repair")
            errors = _describe_errors(e)
        messages += [
            ChatMessage(role=ChatRole.ASSISTANT, content=raw),
            ChatMessage(role=ChatRole.USER, content=_REPAIR_PROMPT.format(errors=errors)),
        ]
        raw = self._complete(system, messages, schema, schema_model.__name__)
        try:
            return schema_model.model_validate_json(_json_object(raw))
        except ValidationError as e:
            logger.warning(f"{self.name}: repaired reply still had {e.error_count()} schema errors")
            raise AppError(ErrorCode.LLM_OUTPUT_INVALID) from None

    def health(self) -> HealthStatus:
        """ok when the provider answers and has the configured model."""
        try:
            available = self.check_model()
        except AppError:
            return HealthStatus.UNAVAILABLE
        return HealthStatus.OK if available else HealthStatus.UNAVAILABLE

    @abstractmethod
    def check_model(self) -> bool:
        """True when the provider answers and serves the configured model. Raises AppError when unreachable."""

    @abstractmethod
    def models(self) -> list[str]:
        """Model names the provider lists."""

    @abstractmethod
    def _complete(self, system: str, messages: list[ChatMessage], schema: dict[str, Any], name: str) -> str:
        """One request constrained to the JSON schema; returns the answer's JSON text."""

    def _headers(self) -> dict[str, str]:
        return {"content-type": "application/json"}

    def _key(self) -> str:
        if self.connection.api_key is None:
            raise AppError(ErrorCode.LLM_KEY_MISSING)
        return self.connection.api_key.get_secret_value()

    def _request(
        self, method: str, path: str, body: dict[str, Any] | None = None, passthrough: frozenset[int] = frozenset()
    ) -> httpx.Response:
        """Send with retries on 429, 529 and 5xx. Statuses in passthrough are returned to the caller."""
        attempts = self._settings.max_attempts
        for attempt in range(attempts):
            self._wait_turn()
            try:
                response = self._http.request(method, path, json=body)
            except httpx.ConnectError:
                logger.warning(f"{self.name}: connection refused")
                raise AppError(ErrorCode.LLM_UNAVAILABLE) from None
            except httpx.TimeoutException:
                logger.warning(f"{self.name}: timed out")
                raise AppError(ErrorCode.LLM_TIMEOUT) from None
            except httpx.TransportError as e:
                logger.warning(f"{self.name}: transport error {type(e).__name__} (attempt {attempt + 1})")
                if attempt + 1 == attempts:
                    raise AppError(ErrorCode.LLM_UNAVAILABLE) from None
                self._defer(self._backoff(attempt))
                continue
            status = response.status_code
            if status < 400 or status in passthrough:
                return response
            if status in _RETRYABLE:
                waited = _retry_after(response)
                delay = self._backoff(attempt) if waited is None else waited
                logger.warning(f"{self.name}: HTTP {status} (attempt {attempt + 1}), waiting {delay:.1f}s")
                if attempt + 1 == attempts or delay > self._settings.max_wait_s:
                    code = ErrorCode.LLM_RATE_LIMITED if status in _RATE_LIMITED else ErrorCode.LLM_REQUEST_FAILED
                    raise AppError(code)
                self._defer(delay)
                continue
            logger.warning(f"{self.name}: HTTP {status}")
            raise AppError(_status_code(status))
        raise AppError(ErrorCode.LLM_REQUEST_FAILED)

    def _backoff(self, attempt: int) -> float:
        return float(min(self._settings.backoff_max_s, self._settings.backoff_base_s * 2**attempt))

    def _defer(self, delay: float) -> None:
        """No request from any thread before `delay` seconds from now."""
        with self._lock:
            self._not_before = max(self._not_before, time.monotonic() + delay)

    def _wait_turn(self) -> None:
        with self._lock:
            wait = self._not_before - time.monotonic()
        if wait > 0:
            self._sleep(wait)


def provider_schema(model: type[BaseModel]) -> dict[str, Any]:
    """The model's JSON schema in the subset every provider accepts: refs inlined, no titles, defaults or string
    limits, every object closed with all its properties required (OpenAI strict mode needs both)."""
    schema = model.model_json_schema()
    defs = schema.pop("$defs", {})
    # The class docstring is for developers, not the model.
    schema.pop("description", None)
    return _tidy(_inline(schema, defs))


def _inline(node: Any, defs: dict[str, Any]) -> Any:
    if isinstance(node, dict):
        if "$ref" in node:
            target = copy.deepcopy(defs[node["$ref"].split("/")[-1]])
            siblings = {k: v for k, v in node.items() if k != "$ref"}
            return _inline({**target, **siblings}, defs)
        return {k: _inline(v, defs) for k, v in node.items()}
    if isinstance(node, list):
        return [_inline(v, defs) for v in node]
    return node


def _tidy(schema: dict[str, Any]) -> dict[str, Any]:
    out = {k: v for k, v in schema.items() if k not in _NOT_SENT}
    if "properties" in out:
        out["properties"] = {name: _tidy(sub) for name, sub in out["properties"].items()}
        out["required"] = list(out["properties"])
        out["additionalProperties"] = False
    if isinstance(out.get("items"), dict):
        out["items"] = _tidy(out["items"])
    for key in ("anyOf", "allOf", "oneOf"):
        if key in out:
            out[key] = [_tidy(sub) for sub in out[key]]
    return out


def _json_object(raw: str) -> str:
    """The outermost {...} of a reply, dropping code fences or text a model put around it."""
    start, end = raw.find("{"), raw.rfind("}")
    return raw[start : end + 1] if 0 <= start < end else raw


def _describe_errors(error: ValidationError) -> str:
    """Validation problems without the input values."""
    lines = []
    for item in error.errors(include_input=False, include_url=False)[:20]:
        where = ".".join(str(part) for part in item["loc"]) or "(top level)"
        lines.append(f"- {where}: {item['msg']}")
    return "\n".join(lines)


def _retry_after(response: httpx.Response) -> float | None:
    """Seconds from a Retry-After header in seconds or HTTP-date form."""
    value = response.headers.get("retry-after")
    if not value:
        return None
    try:
        return max(0.0, float(value))
    except ValueError:
        pass
    try:
        when = email.utils.parsedate_to_datetime(value)
    except (TypeError, ValueError):
        return None
    return max(0.0, when.timestamp() - time.time())


def _status_code(status: int) -> ErrorCode:
    if status in (401, 403):
        return ErrorCode.LLM_AUTH_FAILED
    if status == 404:
        return ErrorCode.LLM_MODEL_NOT_FOUND
    return ErrorCode.LLM_REQUEST_FAILED
