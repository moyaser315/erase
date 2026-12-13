from erase_proto.clients.llm.anthropic_client import AnthropicClient
from erase_proto.clients.llm.base import LlmClient
from erase_proto.clients.llm.ollama_client import OllamaClient
from erase_proto.clients.llm.openai_client import OpenAiCompatibleClient
from erase_proto.enums.llm import ProviderKind
from erase_proto.schemas.llm import LlmConnection
from erase_proto.schemas.settings import LlmSettings

_CLIENTS: dict[ProviderKind, type[LlmClient]] = {
    ProviderKind.OLLAMA: OllamaClient,
    ProviderKind.OPENAI_COMPATIBLE: OpenAiCompatibleClient,
    ProviderKind.ANTHROPIC: AnthropicClient,
}


def build_llm_client(connection: LlmConnection, settings: LlmSettings) -> LlmClient:
    """The client for the connection's protocol."""
    return _CLIENTS[connection.kind](connection, settings)
