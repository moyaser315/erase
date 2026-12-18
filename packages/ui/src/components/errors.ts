import { CoreError, type CoreErrorCode } from "@erase/core";

/** What a button under an error does. The screen decides how: `retry` re-runs, `open-settings` goes to Settings. */
export type ErrorActionKind =
  | "retry"
  | "open-settings"
  | "choose-file"
  | "start-ollama"
  | "sign-in-x"
  | "connect-x"
  | "dismiss";

export interface ErrorAction {
  kind: ErrorActionKind;
  label: string;
}

export interface ErrorCopy {
  title: string;
  message: string;
  action?: ErrorAction;
}

const retry: ErrorAction = { kind: "retry", label: "Try again" };
const settings: ErrorAction = { kind: "open-settings", label: "Open settings" };
const chooseFile: ErrorAction = { kind: "choose-file", label: "Choose another file" };
const signIn: ErrorAction = { kind: "sign-in-x", label: "Sign in to X again" };

/** One table of plain-English copy for every `CoreErrorCode`. */
export const ERROR_COPY: Partial<Record<CoreErrorCode, ErrorCopy>> = {
  archive_invalid: {
    title: "That doesn't look like a supported archive",
    message: "Choose the .zip file the platform sent you, or the unzipped folder that contains a \"data\" folder.",
    action: chooseFile,
  },
  archive_no_tweets: {
    title: "No posts found in this archive",
    message: "The archive has no tweets file. Make sure you downloaded your full archive from X, not only part of it.",
    action: chooseFile,
  },
  archive_too_large: {
    title: "This file is too big",
    message: "The archive is larger than the app can safely read. Try the folder instead of the zip.",
    action: chooseFile,
  },
  category_name_format: { title: "That name can't be used", message: "Use letters and numbers, up to 60 characters." },
  category_name_invalid: { title: "That name can't be used", message: "Pick a different name for this topic." },
  cluster_too_large: {
    title: "Not enough memory to group your posts",
    message: "Close other apps and try again.",
    action: retry,
  },
  delete_already_running: { title: "A clean-up is already running", message: "Wait for it to finish, or stop it first." },
  delete_backup_failed: {
    title: "Couldn't save a backup first",
    message: "Nothing was deleted. Check that there's free space on this computer and try again.",
    action: retry,
  },
  delete_execute_required: { title: "Nothing was deleted", message: "This was a preview. Start the real run to delete posts." },
  delete_not_confirmed: { title: "The confirmation didn't match", message: "Type the exact words shown to start deleting. Nothing was deleted." },
  delete_nothing_to_do: { title: "Nothing to delete", message: "No posts are marked for deletion. Review your topics first." },
  delete_queue_invalid: { title: "The saved clean-up can't be read", message: "Start a new preview. Nothing was deleted by this error.", action: retry },
  delete_risk_not_accepted: { title: "Please accept the warning first", message: "The browser method needs your OK before it starts." },
  delete_selection_changed: {
    title: "Your selection changed",
    message: "The posts marked for deletion are different from the preview. Check the list again before starting.",
  },
  delete_selection_mismatch: { title: "This file is for a different archive", message: "Choose the selection that belongs to this account.", action: chooseFile },
  delete_settings_invalid: { title: "Those speed settings can't be used", message: "Deletion can only go slower than X's limits, never faster.", action: settings },
  delete_too_many_errors: {
    title: "Stopped after too many errors",
    message: "The run stopped on purpose so nothing goes wrong. You can resume it later.",
    action: retry,
  },
  delete_unexpected_error: { title: "Something unexpected stopped the clean-up", message: "No more posts were touched. You can resume.", action: retry },
  discovery_too_few_posts: {
    title: "Not enough posts to find topics",
    message: "Topics need a few hundred posts. You can still review and clean up your posts one by one.",
  },
  llm_auth_failed: { title: "The AI service didn't accept your key", message: "Check the key in Settings. It may have expired or been copied with a space.", action: settings },
  llm_base_url_invalid: { title: "That AI address isn't valid", message: "Use the address your AI service gave you, starting with https://.", action: settings },
  llm_key_missing: { title: "No key saved for this AI service", message: "Add your key in Settings to use it.", action: settings },
  llm_model_not_found: { title: "That AI model isn't available", message: "Pick another model in Settings, or download it through Ollama.", action: settings },
  llm_not_configured: { title: "AI topics aren't set up yet", message: "Set up an AI helper to name your topics, or skip it for basic topics.", action: settings },
  llm_output_invalid: { title: "The AI gave an answer we couldn't read", message: "This happens now and then. Try again, or choose another model.", action: retry },
  llm_post_missing: { title: "The AI skipped some posts", message: "We'll ask again for the missing ones.", action: retry },
  llm_rate_limited: { title: "The AI service asked us to slow down", message: "We'll wait and continue. You don't need to do anything.", action: retry },
  llm_response_too_large: { title: "The AI sent back far more than expected", message: "That usually means the model went off track. Try again, or choose another model in Settings.", action: retry },
  llm_request_failed: { title: "The AI service had a problem", message: "Try again in a moment.", action: retry },
  llm_timeout: { title: "The AI took too long to answer", message: "A smaller model is faster. You can change it in Settings.", action: retry },
  llm_unavailable: {
    title: "Can't reach the AI on this computer",
    message: "Ollama doesn't seem to be running. Start it, then try again.",
    action: { kind: "start-ollama", label: "I started Ollama" },
  },
  network_cancelled: { title: "Stopped", message: "You cancelled this step." },
  network_failed: { title: "Couldn't connect", message: "Check your internet connection and try again.", action: retry },
  network_host_not_allowed: { title: "That address is blocked", message: "For your safety, erase only talks to the services it needs." },
  network_redirect: { title: "The server sent us somewhere unexpected", message: "For your safety the request was stopped. Try again later.", action: retry },
  network_timeout: { title: "That took too long", message: "The connection may be slow. Try again.", action: retry },
  project_invalid: { title: "The saved review can't be read", message: "Your archive is safe. The app will start a fresh review.", action: retry },
  taxonomy_missing: { title: "Topics aren't ready yet", message: "Finish setting up AI topics first.", action: settings },
  worker_message_invalid: { title: "Something went wrong inside the app", message: "Restart erase and try again.", action: retry },
  x_credentials_missing: { title: "Connect your X account first", message: "Add your X developer app details to continue.", action: { kind: "connect-x", label: "Connect X" } },
  x_forbidden: { title: "X didn't allow that", message: "Your X developer app may need write permission.", action: { kind: "connect-x", label: "Check connection" } },
  x_id_invalid: { title: "A post id looks wrong", message: "That post was skipped. Nothing else was affected." },
  x_not_deleted: { title: "X says the post wasn't deleted", message: "It was left in your list so you can try again.", action: retry },
  x_owner_mismatch: { title: "This X account doesn't match your archive", message: "Sign in to the same account your archive came from.", action: signIn },
  x_payment_required: { title: "X needs a paid plan for this", message: "Your X developer plan doesn't include deleting posts. Use the browser method, or upgrade the plan." },
  x_repost_source_missing: { title: "Can't undo this repost automatically", message: "The original post is missing from your archive. Remove it from your profile on X." },
  x_request_rejected: { title: "X rejected the request", message: "Wait a little and try again.", action: retry },
  x_sign_in_failed: { title: "Sign-in with X didn't finish", message: "Try signing in again.", action: signIn },
  x_sign_in_required: { title: "Please sign in to X", message: "Your sign-in has ended.", action: signIn },
  x_sign_in_state_mismatch: { title: "Sign-in was stopped for your safety", message: "Start the sign-in again from this app.", action: signIn },
};

const FALLBACK: ErrorCopy = {
  title: "Something went wrong",
  message: "Nothing was lost. Try again, and if it keeps happening, restart erase.",
  action: retry,
};

/** The copy for any thrown value: a `CoreError` by code, anything else as a generic message (no raw text shown). */
export function describeError(error: unknown): ErrorCopy {
  if (error instanceof CoreError) return ERROR_COPY[error.code] ?? FALLBACK;
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code === "string" && Object.hasOwn(ERROR_COPY, code)) return ERROR_COPY[code as CoreErrorCode] ?? FALLBACK;
  return FALLBACK;
}
