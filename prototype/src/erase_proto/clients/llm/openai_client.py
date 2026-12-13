import json
import logging
from typing import Any

from pydantic import ValidationError

from erase_proto.clients.llm.base import LlmClient
from erase_proto.errors import AppError, ErrorCode
from erase_proto.schemas.llm import ChatMessage, ModelList, OpenAiChatResponse

logger = logging.getLogger(__name__)

_SCHEMA_IN_PROMPT = "\n\nReply with only a JSON object that matches this JSON schema:\n{schema}"


class OpenAiCompatibleClient(LlmClient):
    """POST {base_url}/chat/completions with a strict json_schema response format. Servers that reject it get
    json_object mode with the schema in the system prompt (remembered for this client)."""

    _json_schema_supported = True

    def check_model(self) -> bool:
        """True when the server answers and lists the model."""
        return self.connection.model in self.models()

    def models(self) -> list[str]:
        """Models the server lists (GET /models)."""
        response = self._request("GET", "/models")
        try:
            return [m.id for m in ModelList.model_validate_json(response.content).data]
        except ValidationError:
            logger.warning(f"{self.name}: unexpected /models response")
            raise AppError(ErrorCode.LLM_REQUEST_FAILED) from None

    def _headers(self) -> dict[str, str]:
        headers = super()._headers()
        if self.connection.api_key is not None:
            headers["authorization"] = f"Bearer {self._key()}"
        return headers

    def _complete(self, system: str, messages: list[ChatMessage], schema: dict[str, Any], name: str) -> str:
        if self._json_schema_supported:
            response_format = {"type": "json_schema", "json_schema": {"name": name, "schema": schema, "strict": True}}
            response = self._request(
                "POST", "/chat/completions", self._body(system, messages, response_format), frozenset({400})
            )
            if response.status_code != 400:
                return self._content(response.content)
            if not _rejects_json_schema(response.text):
                logger.warning(f"{self.name}: HTTP 400")
                raise AppError(ErrorCode.LLM_REQUEST_FAILED)
            logger.info(f"{self.name}: json_schema not supported, using json_object")
            self._json_schema_supported = False
        prompt = system + _SCHEMA_IN_PROMPT.format(schema=json.dumps(schema, ensure_ascii=False))
        response = self._request("POST", "/chat/completions", self._body(prompt, messages, {"type": "json_object"}))
        return self._content(response.content)

    def _body(self, system: str, messages: list[ChatMessage], response_format: dict[str, Any]) -> dict[str, Any]:
        return {
            "model": self.connection.model,
            "temperature": self._settings.temperature,
            "response_format": response_format,
            "messages": [{"role": "system", "content": system}, *(m.model_dump(mode="json") for m in messages)],
        }

    def _content(self, body: bytes) -> str:
        try:
            content = OpenAiChatResponse.model_validate_json(body).choices[0].message.content
        except ValidationError:
            logger.warning(f"{self.name}: unexpected /chat/completions response")
            raise AppError(ErrorCode.LLM_REQUEST_FAILED) from None
        return content or ""


def _rejects_json_schema(error_body: str) -> bool:
    """True when a 400 is about the response format rather than something else in the request."""
    text = error_body.lower()
    return "response_format" in text or "json_schema" in text
