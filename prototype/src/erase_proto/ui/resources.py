import streamlit as st

from erase_proto.clients.embedding_client import E5EmbeddingClient, EmbeddingClient, OfflineEmbeddingClient
from erase_proto.clients.llm.base import LlmClient
from erase_proto.clients.llm.factory import build_llm_client
from erase_proto.clients.x_browser_client import XBrowserClient
from erase_proto.clients.x_client import XClient
from erase_proto.clock import SystemClock
from erase_proto.config import Settings
from erase_proto.enums.embedding import EmbedderKind
from erase_proto.repositories.resource_repository import ResourceRepository
from erase_proto.schemas.analysis import FloatMatrix
from erase_proto.schemas.categories import TopicRules
from erase_proto.schemas.deletion import XToken
from erase_proto.schemas.llm import LlmConnection
from erase_proto.schemas.resources import BuiltinTopics
from erase_proto.schemas.text import Lexicon
from erase_proto.services.text_service import TextService
from erase_proto.services.topic_naming_service import TopicNamingService
from erase_proto.services.topic_rule_service import TopicRuleService
from erase_proto.services.workspace_service import WorkspaceService
from erase_proto.services.x_auth_service import XAuthService


@st.cache_resource
def settings() -> Settings:
    return Settings()


@st.cache_resource
def lexicon() -> Lexicon:
    return TextService.lexicon(ResourceRepository.load_word_lists(settings().paths.resources_dir))


@st.cache_resource
def topics() -> BuiltinTopics:
    return ResourceRepository.load_topics(settings().paths.resources_dir)


@st.cache_resource
def topic_vectors(kind: EmbedderKind) -> FloatMatrix:
    """Built-in topic vectors from the given embedder, computed once per session."""
    cache_dir = WorkspaceService.cache_dir(settings().paths)
    lines = TopicNamingService.line_vectors(embedding_client(kind), topics().topics, cache_dir)
    return TopicNamingService.topic_vectors(lines, topics().topics)


@st.cache_resource
def embedding_client(kind: EmbedderKind) -> EmbeddingClient:
    if kind == EmbedderKind.OFFLINE:
        return OfflineEmbeddingClient(settings().embedding.dim)
    return E5EmbeddingClient(settings().embedding)


@st.cache_resource
def topic_rules() -> TopicRules:
    return TopicRuleService.rules(ResourceRepository.load_no_topic_words(settings().paths.resources_dir))


@st.cache_resource
def llm_client(connection: LlmConnection) -> LlmClient:
    return build_llm_client(connection, settings().llm)


@st.cache_resource
def clock() -> SystemClock:
    return SystemClock()


@st.cache_resource
def x_client() -> XClient:
    """Built from the stored credentials and token; cleared when the user saves new credentials."""
    s = settings()

    def save_token(token: XToken) -> None:
        XAuthService.save_token(token, s.secrets)

    credentials = XAuthService.credentials(s.x_api, s.secrets)
    return XClient(s.x_api, credentials, XAuthService.token(s.secrets), clock(), save_token)


@st.cache_resource
def x_browser_client() -> XBrowserClient:
    s = settings()
    return XBrowserClient(s.browser_deletion, WorkspaceService.browser_profile_dir(s.paths))
