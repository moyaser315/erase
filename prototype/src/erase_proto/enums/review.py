from enum import Enum


class Mark(str, Enum):
    """The user's decision for a post or a category."""

    KEEP = "keep"
    DELETE = "delete"
