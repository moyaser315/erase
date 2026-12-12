from enum import Enum


class HealthStatus(str, Enum):
    """Result of a client's health check."""

    OK = "ok"
    UNAVAILABLE = "unavailable"
