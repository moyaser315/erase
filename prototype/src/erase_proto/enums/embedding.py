from enum import Enum


class EmbedderKind(str, Enum):
    """Which embedding client computes the vectors."""

    E5 = "e5"
    OFFLINE = "offline"
