from enum import Enum


class DeletionMethod(str, Enum):
    """How posts are deleted: X's API with the user's own developer app, or the X website in a browser."""

    API = "api"
    BROWSER = "browser"


class QueueState(str, Enum):
    """State of one post in the deletion queue."""

    PENDING = "pending"
    DONE = "done"
    GONE = "gone"
    FAILED = "failed"


class RequestKind(str, Enum):
    """A paced request: one API endpoint, or one browser action. Each kind has its own rate window."""

    ME = "me"
    DELETE_POST = "delete_post"
    LOOKUP_REPOSTS = "lookup_reposts"
    UNREPOST = "unrepost"
    BROWSER_ACTION = "browser_action"


class StepOutcome(str, Enum):
    """What one request or browser action came back with."""

    OK = "ok"
    GONE = "gone"
    FAILED = "failed"
    RATE_LIMITED = "rate_limited"
    UNAUTHORIZED = "unauthorized"
    TRANSIENT_ERROR = "transient_error"
    BLOCKED = "blocked"


class RunStatus(str, Enum):
    """Where a deletion run is."""

    IDLE = "idle"
    RUNNING = "running"
    FINISHED = "finished"
    STOPPED = "stopped"
    HALTED = "halted"


class BrowserPageState(str, Enum):
    """What an X page shows after it loads, as far as the browser method can tell."""

    READY = "ready"
    GONE = "gone"
    LOGIN = "login"
    CHALLENGE = "challenge"
    RATE_LIMITED = "rate_limited"
    ERROR = "error"
