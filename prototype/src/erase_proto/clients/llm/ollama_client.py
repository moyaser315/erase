import logging
from typing import Any

from pydantic import ValidationError

from erase_proto.clients.llm.base import LlmClient
from erase_proto.errors import AppError, ErrorCode
from erase_proto.schemas.llm import ChatMessage, OllamaChatResponse, OllamaTags

logger = logging.getLogger(__name__)


class OllamaClient(LlmClient):
    """Ollama's native API: POST /api/chat with a JSON-schema `format` and thinking off."""

    def check_model(self) -> bool:
        """True when Ollama answers and has the model pulled."""
        wanted = self.connection.model
        names = set(self.models())
        return wanted in names or f"{wanted}:latest" in names

    def models(self) -> list[str]:
        """Installed models (GET /api/tags)."""
        response = self._request("GET", "/api/tags")
        try:
            return [m.name for m in OllamaTags.model_validate_json(response.content).models]
        except ValidationError:
            logger.warning(f"{self.name}: unexpected /api/tags response")
            raise AppError(ErrorCode.LLM_REQUEST_FAILED) from None

    def _complete(self, system: str, messages: list[ChatMessage], schema: dict[str, Any], name: str) -> str:
        body = {
            "model": self.connection.model,
            "stream": False,
            # Thinking models such as qwen3 are many times slower with thinking on, for no gain here.
            "think": False,
            "format": schema,
            "options": {"temperature": self._settings.temperature, "num_ctx": self._settings.num_ctx},
            "messages": [{"role": "system", "content": system}, *(m.model_dump(mode="json") for m in messages)],
        }
        response = self._request("POST", "/api/chat", body)
        try:
            return OllamaChatResponse.model_validate_json(response.content).message.content
        except ValidationError:
            logger.warning(f"{self.name}: unexpected /api/chat response")
            raise AppError(ErrorCode.LLM_REQUEST_FAILED) from None
