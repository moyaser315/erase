from pathlib import Path
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, SecretStr

from erase_proto.enums.deletion import DeletionMethod, QueueState, RequestKind, RunStatus, StepOutcome
from erase_proto.enums.post import PostKind
from erase_proto.errors import ErrorCode
from erase_proto.schemas.validation import XHandle, XId


class XCredentials(BaseModel):
    """The user's X developer app. Native apps have only a client id; web apps also have a secret."""

    client_id: Annotated[SecretStr, Field(description="OAuth 2.0 client id")]
    client_secret: Annotated[SecretStr | None, Field(description="OAuth 2.0 client secret, web apps only")] = None


class XToken(BaseModel):
    """An OAuth 2.0 user token. Kept in the keychain only."""

    access_token: Annotated[SecretStr, Field(description="Bearer token, valid about 2 hours")]
    refresh_token: Annotated[SecretStr | None, Field(description="Refresh token (offline.access scope)")] = None
    expires_at: Annotated[float | None, Field(description="Expiry, seconds since the epoch")] = None


class XTokenResponse(BaseModel):
    """Answer of X's token endpoint."""

    model_config = ConfigDict(extra="ignore", hide_input_in_errors=True)

    access_token: Annotated[str, Field(description="Bearer token")]
    refresh_token: Annotated[str | None, Field(description="Refresh token")] = None
    expires_in: Annotated[float | None, Field(description="Seconds until the access token expires")] = None


class XUser(BaseModel):
    """The signed-in user from GET /2/users/me."""

    model_config = ConfigDict(extra="ignore")

    id: Annotated[XId, Field(description="User id")]
    username: Annotated[XHandle, Field(description="Handle without @")]


class XReferencedPost(BaseModel):
    """A post another post refers to."""

    model_config = ConfigDict(extra="ignore")

    type: Annotated[str, Field(description="retweeted, quoted or replied_to")]
    id: Annotated[XId, Field(description="Id of the referenced post")]


class XLookupPost(BaseModel):
    """One post from GET /2/tweets. Its text is never read."""

    model_config = ConfigDict(extra="ignore")

    id: Annotated[XId, Field(description="Post id")]
    referenced_tweets: Annotated[list[XReferencedPost], Field(description="Posts this one refers to")] = []


class XLookupResponse(BaseModel):
    """Answer of GET /2/tweets?ids=..."""

    model_config = ConfigDict(extra="ignore")

    data: Annotated[list[XLookupPost], Field(description="Posts found")] = []


class RateLimitInfo(BaseModel):
    """Rate limit headers of one response."""

    remaining: Annotated[int | None, Field(description="x-rate-limit-remaining")] = None
    reset_at: Annotated[float | None, Field(description="x-rate-limit-reset, seconds since the epoch")] = None
    retry_after_s: Annotated[float | None, Field(description="Retry-After in seconds")] = None


class XCallResult(BaseModel):
    """Outcome of one X API request."""

    outcome: Annotated[StepOutcome, Field(description="What the request came back with")]
    http_status: Annotated[int | None, Field(description="HTTP status; None on a network error")] = None
    error: Annotated[ErrorCode | None, Field(description="Code of a failure")] = None
    rate: Annotated[RateLimitInfo, Field(description="Rate limit headers")] = RateLimitInfo()
    billed_items: Annotated[int, Field(description="Posts returned by a lookup (billed per post)")] = 0
    user: Annotated[XUser | None, Field(description="The signed-in user, from me")] = None
    source_ids: Annotated[dict[XId, XId], Field(description="Repost id to the id of the post it reposts")] = {}
    found_ids: Annotated[list[XId], Field(description="Repost ids the lookup returned")] = []


class BrowserActionResult(BaseModel):
    """Outcome of one browser action on one post."""

    outcome: Annotated[StepOutcome, Field(description="ok, gone or failed")]
    error: Annotated[ErrorCode | None, Field(description="Code of a failure")] = None


class SignedInAccount(BaseModel):
    """Who is signed in: an id from the API, a handle from the website."""

    user_id: Annotated[XId | None, Field(description="X user id")] = None
    username: Annotated[XHandle | None, Field(description="Handle without @")] = None


class QueueEntry(BaseModel):
    """One post in the deletion queue. Each queue line is the full latest state of one entry. The post's kind is
    not kept here: it always comes from the archive."""

    model_config = ConfigDict(extra="forbid")

    id: Annotated[XId, Field(description="Post id")]
    state: Annotated[QueueState, Field(description="pending, done, gone or failed")] = QueueState.PENDING
    source_id: Annotated[XId | None, Field(description="For a repost: the reposted post's id, once looked up")] = None
    looked_up: Annotated[bool, Field(description="For a repost: the source lookup ran")] = False
    attempts: Annotated[int, Field(description="Requests or actions made for this post")] = 0
    error: Annotated[ErrorCode | None, Field(description="Code of the last failure")] = None
    updated_at: Annotated[str, Field(description="UTC time of the last change")] = ""


class RequestRecord(BaseModel):
    """One request or browser action that was made, for pacing across restarts and the spent total."""

    model_config = ConfigDict(extra="forbid")

    at: Annotated[float, Field(description="When it was sent, seconds since the epoch")]
    kind: Annotated[RequestKind, Field(description="Endpoint or browser action")]
    outcome: Annotated[StepOutcome, Field(description="What it came back with")]
    http_status: Annotated[int | None, Field(description="HTTP status")] = None
    rate: Annotated[RateLimitInfo, Field(description="Rate limit headers")] = RateLimitInfo()
    billed_items: Annotated[int, Field(description="Posts returned by a lookup")] = 0


class StepResult(BaseModel):
    """What one backend step did: the request outcome and the queue entries it changed."""

    outcome: Annotated[StepOutcome, Field(description="What the request came back with")]
    http_status: Annotated[int | None, Field(description="HTTP status")] = None
    error: Annotated[ErrorCode | None, Field(description="Code of a failure")] = None
    rate: Annotated[RateLimitInfo, Field(description="Rate limit headers")] = RateLimitInfo()
    billed_items: Annotated[int, Field(description="Posts returned by a lookup")] = 0
    updates: Annotated[list[QueueEntry], Field(description="Queue entries with their new state")] = []
    account: Annotated[SignedInAccount | None, Field(description="Who is signed in, for the ownership step")] = None


class DeletionCounts(BaseModel):
    """What a run still has to do."""

    posts: Annotated[int, Field(description="Posts to delete")]
    replies: Annotated[int, Field(description="Replies to delete")]
    reposts: Annotated[int, Field(description="Reposts to undo")]
    reposts_to_look_up: Annotated[int, Field(description="Reposts whose source id is still unknown")]
    skipped_deleted: Annotated[int, Field(description="Selected posts already in deleted-tweets.js")]
    already_finished: Annotated[int, Field(description="Selected posts done or gone in an earlier run")]

    @property
    def total(self) -> int:
        return self.posts + self.replies + self.reposts


class DeletionEstimate(BaseModel):
    """Cost and time of a run, shown before anything can run."""

    method: Annotated[DeletionMethod, Field(description="api or browser")]
    counts: Annotated[DeletionCounts, Field(description="What the run has to do")]
    requests: Annotated[dict[RequestKind, int], Field(description="Requests or actions per endpoint")]
    unit_prices: Annotated[
        dict[RequestKind, float], Field(description="Price per request; for lookups, per post returned")
    ]
    cost_low_usd: Annotated[float, Field(description="Cost when no lookup returns a billed post")]
    cost_high_usd: Annotated[float, Field(description="Cost when every repost lookup returns a billed post")]
    prices_verified: Annotated[str | None, Field(description="Date the prices were checked; None for browser")]
    pricing_url: Annotated[str | None, Field(description="X's pricing page; None for browser")]
    duration_s: Annotated[float, Field(description="Time the rate limits or pacing need, in seconds")]


class PlannedStep(BaseModel):
    """One line of the dry run: the post and what a real run would do for it."""

    id: Annotated[XId, Field(description="Post id")]
    kind: Annotated[PostKind, Field(description="post, reply or repost, from the archive")]
    text: Annotated[str, Field(description="The post's text from the archive, shown as plain text")]
    action: Annotated[str, Field(description="The request or browser steps")]


class DeletionPlan(BaseModel):
    """Dry run: the estimate plus the planned steps. Nothing is written or sent."""

    estimate: Annotated[DeletionEstimate, Field(description="Cost and time")]
    steps: Annotated[list[PlannedStep], Field(description="Planned steps in queue order")]


class PreparedRun(BaseModel):
    """A run that passed the safety checks and has its backup."""

    backup_dir: Annotated[Path, Field(description="Folder with the backup written before the first request")]
    pending: Annotated[int, Field(description="Posts the run will work on")]


class RunState(BaseModel):
    """Live state of a runner."""

    status: Annotated[RunStatus, Field(description="idle, running, finished, stopped or halted")] = RunStatus.IDLE
    stop_code: Annotated[ErrorCode | None, Field(description="Why a halted run stopped")] = None
    waiting_until: Annotated[float | None, Field(description="End of the current pacing wait")] = None


class FailedPost(BaseModel):
    """A selected post whose deletion failed, with the archive's kind and text."""

    id: Annotated[XId, Field(description="Post id")]
    kind: Annotated[PostKind, Field(description="post, reply or repost, from the archive")]
    text: Annotated[str, Field(description="The post's text from the archive, shown as plain text")]
    error: Annotated[ErrorCode | None, Field(description="Code of the last failure")]


class DeletionStatus(BaseModel):
    """Progress shown while and after a run."""

    counts: Annotated[dict[QueueState, int], Field(description="Queue entries per state")]
    spent_usd: Annotated[float, Field(description="Approximate cost of the requests made so far")]
    time_left_s: Annotated[float, Field(description="Time the rest needs at the current limits")]
    failed: Annotated[list[FailedPost], Field(description="Failed posts with their codes")]
