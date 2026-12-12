export type CoreErrorCode =
  | "archive_invalid"
  | "archive_no_tweets"
  | "archive_too_large"
  | "cluster_too_large"
  | "project_invalid"
  | "worker_message_invalid";

/** A failure the app can show by its code; `message` never holds post text. */
export class CoreError extends Error {
  readonly code: CoreErrorCode;

  constructor(code: CoreErrorCode, message: string) {
    super(message);
    this.name = "CoreError";
    this.code = code;
  }
}
