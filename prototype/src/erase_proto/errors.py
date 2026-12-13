from enum import Enum


class ErrorCode(str, Enum):
    """Fixed application error codes. The UI shows the code's message, never the exception text."""

    RESOURCES_NOT_FOUND = "resources_not_found"
    ARCHIVE_NOT_FOUND = "archive_not_found"
    ARCHIVE_HAS_NO_TWEETS = "archive_has_no_tweets"
    ARCHIVE_INVALID = "archive_invalid"
    ARCHIVE_TOO_LARGE = "archive_too_large"
    ARCHIVE_UNSAFE_FILE = "archive_unsafe_file"
    UPLOAD_NOT_A_ZIP = "upload_not_a_zip"
    UPLOAD_UNSAFE_PATH = "upload_unsafe_path"
    UPLOAD_SYMLINK = "upload_symlink"
    UPLOAD_TOO_MANY_MEMBERS = "upload_too_many_members"
    UPLOAD_TOO_LARGE = "upload_too_large"
    EXPORT_FILE_EXISTS = "export_file_exists"
    EMBEDDING_FAILED = "embedding_failed"
    PROJECT_FILE_INVALID = "project_file_invalid"
    PROJECT_PATH_INVALID = "project_path_invalid"
    PROJECT_OVERWRITE_UNCONFIRMED = "project_overwrite_unconfirmed"
    SECRET_STORE_UNAVAILABLE = "secret_store_unavailable"
    LLM_NOT_CONFIGURED = "llm_not_configured"
    LLM_BASE_URL_INVALID = "llm_base_url_invalid"
    LLM_KEY_MISSING = "llm_key_missing"
    LLM_UNAVAILABLE = "llm_unavailable"
    LLM_AUTH_FAILED = "llm_auth_failed"
    LLM_MODEL_NOT_FOUND = "llm_model_not_found"
    LLM_RATE_LIMITED = "llm_rate_limited"
    LLM_TIMEOUT = "llm_timeout"
    LLM_REQUEST_FAILED = "llm_request_failed"
    LLM_OUTPUT_INVALID = "llm_output_invalid"
    LLM_POST_MISSING = "llm_post_missing"
    DISCOVERY_TOO_FEW_POSTS = "discovery_too_few_posts"
    CATEGORY_NAME_INVALID = "category_name_invalid"
    CATEGORY_NAME_FORMAT = "category_name_format"
    TAXONOMY_MISSING = "taxonomy_missing"
    X_CREDENTIALS_MISSING = "x_credentials_missing"
    X_SIGN_IN_FAILED = "x_sign_in_failed"
    X_SIGN_IN_STATE_MISMATCH = "x_sign_in_state_mismatch"
    X_SIGN_IN_TIMEOUT = "x_sign_in_timeout"
    X_SIGN_IN_PORT_BUSY = "x_sign_in_port_busy"
    X_SIGN_IN_REQUIRED = "x_sign_in_required"
    X_OWNER_MISMATCH = "x_owner_mismatch"
    X_FORBIDDEN = "x_forbidden"
    X_REQUEST_REJECTED = "x_request_rejected"
    X_NOT_DELETED = "x_not_deleted"
    X_REPOST_SOURCE_MISSING = "x_repost_source_missing"
    X_PAYMENT_REQUIRED = "x_payment_required"
    DELETION_EXECUTE_REQUIRED = "deletion_execute_required"
    DELETION_NOT_CONFIRMED = "deletion_not_confirmed"
    DELETION_NOTHING_TO_DO = "deletion_nothing_to_do"
    DELETION_RISK_NOT_ACCEPTED = "deletion_risk_not_accepted"
    DELETION_TOO_MANY_ERRORS = "deletion_too_many_errors"
    SELECTION_INVALID = "selection_invalid"
    SELECTION_MISMATCH = "selection_mismatch"
    SELECTION_NO_ACCOUNT = "selection_no_account"
    ACCOUNT_ID_INVALID = "account_id_invalid"
    X_ID_INVALID = "x_id_invalid"
    DELETION_QUEUE_INVALID = "deletion_queue_invalid"
    DELETION_ALREADY_RUNNING = "deletion_already_running"
    DELETION_SELECTION_CHANGED = "deletion_selection_changed"
    DELETION_UNEXPECTED_ERROR = "deletion_unexpected_error"
    BROWSER_NOT_INSTALLED = "browser_not_installed"
    BROWSER_INSTALL_FAILED = "browser_install_failed"
    BROWSER_LAUNCH_FAILED = "browser_launch_failed"
    BROWSER_SELECTOR_MISSING = "browser_selector_missing"
    BROWSER_NOT_VERIFIED = "browser_not_verified"
    BROWSER_LOGIN_REQUIRED = "browser_login_required"
    BROWSER_CHALLENGE = "browser_challenge"
    BROWSER_RATE_LIMITED = "browser_rate_limited"
    BROWSER_ERROR_PAGE = "browser_error_page"


MESSAGES: dict[ErrorCode, str] = {
    ErrorCode.RESOURCES_NOT_FOUND: "The shared resources/ folder was not found. Set ERASE_PATHS__RESOURCES_DIR to it.",
    ErrorCode.ARCHIVE_NOT_FOUND: "That path is not an archive folder or zip.",
    ErrorCode.ARCHIVE_HAS_NO_TWEETS: "The archive has no data/tweets.js.",
    ErrorCode.ARCHIVE_INVALID: "The archive has a data file that could not be read.",
    ErrorCode.ARCHIVE_TOO_LARGE: "The archive's data files are larger than allowed, so it was not loaded.",
    ErrorCode.ARCHIVE_UNSAFE_FILE: "The archive folder has a link or special file where a data file should be, so it was not loaded.",
    ErrorCode.UPLOAD_NOT_A_ZIP: "The uploaded file is not a zip.",
    ErrorCode.UPLOAD_UNSAFE_PATH: "The zip has a file with an absolute path or a '..' part, so it was not extracted.",
    ErrorCode.UPLOAD_SYMLINK: "The zip has a symbolic link, so it was not extracted.",
    ErrorCode.UPLOAD_TOO_MANY_MEMBERS: "The zip has more files than allowed, so it was not extracted.",
    ErrorCode.UPLOAD_TOO_LARGE: "The archive's data files are larger than allowed, so they were not extracted.",
    ErrorCode.EXPORT_FILE_EXISTS: "A file with that name already exists. Confirm to replace it.",
    ErrorCode.EMBEDDING_FAILED: "Embedding failed. Check the model download and try again.",
    ErrorCode.PROJECT_FILE_INVALID: "The project file could not be read.",
    ErrorCode.PROJECT_PATH_INVALID: "Save the project as a .json file in the app's project folder shown by default.",
    ErrorCode.PROJECT_OVERWRITE_UNCONFIRMED: "A file that is not an erase project is already there. Confirm to replace it, or pick another name.",
    ErrorCode.SECRET_STORE_UNAVAILABLE: "The system keychain is not available.",
    ErrorCode.LLM_NOT_CONFIGURED: "Choose an AI provider, base URL and model on the AI settings page.",
    ErrorCode.LLM_BASE_URL_INVALID: "The base URL must start with https:// (http:// only for this machine) and must not contain a user name or password.",
    ErrorCode.LLM_KEY_MISSING: "This AI provider needs an API key. Add it on the AI settings page.",
    ErrorCode.LLM_UNAVAILABLE: "The AI provider could not be reached. Check that it is running and the base URL is right.",
    ErrorCode.LLM_AUTH_FAILED: "The AI provider rejected the API key.",
    ErrorCode.LLM_MODEL_NOT_FOUND: "The AI provider does not have that model. Check the name (for Ollama, run `ollama pull <model>`).",
    ErrorCode.LLM_RATE_LIMITED: "The AI provider is limiting requests. Wait a while, then run again; finished posts are kept.",
    ErrorCode.LLM_TIMEOUT: "The AI provider took too long to answer. Run again, or raise ERASE_LLM__TIMEOUT_S.",
    ErrorCode.LLM_REQUEST_FAILED: "The AI provider returned an error.",
    ErrorCode.LLM_OUTPUT_INVALID: "The AI model's answer did not match the expected format, even after a repair attempt.",
    ErrorCode.LLM_POST_MISSING: "The AI model did not return a label for this post.",
    ErrorCode.DISCOVERY_TOO_FEW_POSTS: "There are too few posts with a topic to discover categories.",
    ErrorCode.CATEGORY_NAME_INVALID: "A category name must be non-empty, unique and not 'No topic'.",
    ErrorCode.CATEGORY_NAME_FORMAT: "A category name must be one line of at most 60 characters, without brackets, parentheses or Markdown symbols.",
    ErrorCode.TAXONOMY_MISSING: "Discover AI categories first.",
    ErrorCode.X_CREDENTIALS_MISSING: "Enter your X developer app's client id first.",
    ErrorCode.X_SIGN_IN_FAILED: "Signing in with X failed. Check the client id (and secret for a web app), then try again.",
    ErrorCode.X_SIGN_IN_STATE_MISMATCH: "The sign-in answer did not match this sign-in attempt, so it was refused. Try again.",
    ErrorCode.X_SIGN_IN_TIMEOUT: "Timed out waiting for X to send you back after sign-in. Try again.",
    ErrorCode.X_SIGN_IN_PORT_BUSY: "The sign-in callback port is in use. Close the other program or set ERASE_X_API__CALLBACK_PORT (and the callback URL in your X app).",
    ErrorCode.X_SIGN_IN_REQUIRED: "Your X sign-in is missing, expired or was revoked. Sign in again, then resume.",
    ErrorCode.X_OWNER_MISMATCH: "The signed-in X account does not own this archive. Nothing was deleted.",
    ErrorCode.X_FORBIDDEN: "X refused to delete this (403). Check that your app has read and write permission.",
    ErrorCode.X_REQUEST_REJECTED: "X rejected the request for this post.",
    ErrorCode.X_NOT_DELETED: "X answered but did not delete the post.",
    ErrorCode.X_REPOST_SOURCE_MISSING: "X did not say which post this repost points to, so it could not be undone.",
    ErrorCode.X_PAYMENT_REQUIRED: "X refused the request for billing reasons. Check your credits and spending limit in the X developer console, then resume.",
    ErrorCode.DELETION_EXECUTE_REQUIRED: "This is a dry run. Turn on Execute to delete for real.",
    ErrorCode.DELETION_NOT_CONFIRMED: "The confirmation phrase does not match. Nothing was deleted.",
    ErrorCode.DELETION_NOTHING_TO_DO: "Nothing is left to delete.",
    ErrorCode.DELETION_RISK_NOT_ACCEPTED: "Read the browser method warning and tick the box first.",
    ErrorCode.DELETION_TOO_MANY_ERRORS: "Too many requests in a row failed, so the run stopped. Check the failed list, then resume.",
    ErrorCode.SELECTION_INVALID: "The selection file could not be read.",
    ErrorCode.SELECTION_MISMATCH: "The selection does not belong to this archive (other account or unknown posts).",
    ErrorCode.SELECTION_NO_ACCOUNT: "The archive has no account.js, so there is no selection file for the deleter: it needs the account id.",
    ErrorCode.ACCOUNT_ID_INVALID: "The archive's account id is not a valid X id, so the app keeps no files for it.",
    ErrorCode.X_ID_INVALID: "A post id, user id or handle is not valid, so nothing was sent for it.",
    ErrorCode.DELETION_QUEUE_INVALID: "The deletion queue or request log has an entry that is not valid, so the run did not start.",
    ErrorCode.DELETION_ALREADY_RUNNING: "A deletion run for this account is already going (another tab, window or the command line). Wait for it or stop it there.",
    ErrorCode.DELETION_SELECTION_CHANGED: "The selection changed after you typed the phrase. Check what will be deleted and type the phrase again.",
    ErrorCode.DELETION_UNEXPECTED_ERROR: "The run stopped on an unexpected error. Nothing more was sent; check the log, then resume.",
    ErrorCode.BROWSER_NOT_INSTALLED: "The browser for the browser method is not installed. Install it first.",
    ErrorCode.BROWSER_INSTALL_FAILED: "Installing the browser failed. Run `uv run playwright install chromium` in prototype/.",
    ErrorCode.BROWSER_LAUNCH_FAILED: "The browser could not be started.",
    ErrorCode.BROWSER_SELECTOR_MISSING: "The X page did not have the expected button or post. X may have changed its site.",
    ErrorCode.BROWSER_NOT_VERIFIED: "The post was still there after deleting it in the browser.",
    ErrorCode.BROWSER_LOGIN_REQUIRED: "X asks you to sign in. Sign in in the browser window, then press Resume.",
    ErrorCode.BROWSER_CHALLENGE: "X shows a check (CAPTCHA, verification, unusual activity or a locked account). Deal with it yourself in the browser window, then press Resume.",
    ErrorCode.BROWSER_RATE_LIMITED: "X is limiting your actions. The run stopped; wait before you press Resume.",
    ErrorCode.BROWSER_ERROR_PAGE: "X showed an error page. The run stopped; check the browser window, then press Resume.",
}


class AppError(Exception):
    """An application failure with a fixed code. `message` is safe to show to the user."""

    def __init__(self, code: ErrorCode) -> None:
        self.code = code
        super().__init__(code.value)

    @property
    def message(self) -> str:
        return MESSAGES[self.code]
