export type CoreErrorCode =
  | "archive_invalid"
  | "archive_unrecognized"
  | "archive_no_tweets"
  | "archive_too_large"
  | "category_name_format"
  | "category_name_invalid"
  | "cluster_too_large"
  | "delete_already_running"
  | "delete_backup_failed"
  | "delete_execute_required"
  | "delete_not_confirmed"
  | "delete_nothing_to_do"
  | "delete_queue_invalid"
  | "delete_risk_not_accepted"
  | "delete_selection_changed"
  | "delete_selection_mismatch"
  | "delete_settings_invalid"
  | "delete_too_many_errors"
  | "delete_unexpected_error"
  | "discovery_too_few_posts"
  | "embed_native_failed"
  | "embed_native_invalid"
  | "embed_native_unavailable"
  | "llm_auth_failed"
  | "llm_base_url_invalid"
  | "llm_key_missing"
  | "llm_model_not_found"
  | "llm_not_configured"
  | "llm_output_invalid"
  | "llm_post_missing"
  | "llm_rate_limited"
  | "llm_request_failed"
  | "llm_response_too_large"
  | "llm_timeout"
  | "llm_unavailable"
  | "network_cancelled"
  | "network_failed"
  | "network_host_not_allowed"
  | "network_redirect"
  | "network_timeout"
  | "project_invalid"
  | "source_unknown"
  | "taxonomy_missing"
  | "worker_busy"
  | "worker_message_invalid"
  | "x_credentials_missing"
  | "x_forbidden"
  | "x_id_invalid"
  | "x_not_deleted"
  | "x_owner_mismatch"
  | "x_payment_required"
  | "x_repost_source_missing"
  | "x_request_rejected"
  | "x_sign_in_failed"
  | "x_sign_in_required"
  | "x_sign_in_state_mismatch";

/** A failure the app can show by its code; `message` never holds post text. */
export class CoreError extends Error {
  readonly code: CoreErrorCode;

  constructor(code: CoreErrorCode, message: string) {
    super(message);
    this.name = "CoreError";
    this.code = code;
  }
}
