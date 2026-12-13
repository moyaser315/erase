import json
import logging
from typing import Any

from pydantic import ValidationError

from erase_proto.clients.llm.base import LlmClient
from erase_proto.errors import AppError, ErrorCode
from erase_proto.schemas.llm import AnthropicMessageResponse, ChatMessage, ModelList

logger = logging.getLogger(__name__)

API_VERSION = "2023-06-01"


class AnthropicClient(LlmClient):
    """Anthropic Messages API. JSON comes back as the input of one forced tool; the system prompt is cached."""

    def check_model(self) -> bool:
        """True when a one-token request to the model succeeds."""
        body = {
            "model": self.connection.model,
            "max_tokens": 1,
            "messages": [{"role": "user", "content": "ping"}],
        }
        self._request("POST", "/v1/messages", body)
        return True

    def models(self) -> list[str]:
        """Models the account can use (GET /v1/models)."""
        response = self._request("GET", "/v1/models")
        try:
            return [m.id for m in ModelList.model_validate_json(response.content).data]
        except ValidationError:
            logger.warning(f"{self.name}: unexpected /v1/models response")
            raise AppError(ErrorCode.LLM_REQUEST_FAILED) from None

    def _headers(self) -> dict[str, str]:
        return {**super()._headers(), "x-api-key": self._key(), "anthropic-version": API_VERSION}

    def _complete(self, system: str, messages: list[ChatMessage], schema: dict[str, Any], name: str) -> str:
        body = {
            "model": self.connection.model,
            "max_tokens": self._settings.max_output_tokens,
            "temperature": self._settings.temperature,
            "system": [{"type": "text", "text": system, "cache_control": {"type": "ephemeral"}}],
            "messages": [m.model_dump(mode="json") for m in messages],
            "tools": [{"name": name, "description": "Record the answer.", "input_schema": schema}],
            "tool_choice": {"type": "tool", "name": name},
        }
        response = self._request("POST", "/v1/messages", body)
        try:
            blocks = AnthropicMessageResponse.model_validate_json(response.content).content
        except ValidationError:
            logger.warning(f"{self.name}: unexpected /v1/messages response")
            raise AppError(ErrorCode.LLM_REQUEST_FAILED) from None
        tool_input = next((b.input for b in blocks if b.type == "tool_use" and b.input is not None), None)
        # No tool call: an empty object fails validation and goes through the repair round.
        return json.dumps(tool_input if tool_input is not None else {}, ensure_ascii=False)
