import { CoreError } from "@erase/core";

/** One path segment: letters, digits, `.`, `_`, `-`, space; no leading dot-only names, no trailing dot or space. */
const SEGMENT_RE = /^[A-Za-z0-9_][A-Za-z0-9._ -]{0,119}$/;
const SOURCE_ID_RE = /^[a-z][a-z0-9]{0,19}$/;
const PLATFORM_ACCOUNT_ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
/** `<sourceId>-<accountId>`, the name of an account's folder. */
const ACCOUNT_KEY_RE = /^[a-z][a-z0-9]{0,19}-[A-Za-z0-9_-]{1,40}$/;
const SECRET_NAME_RE = /^[A-Za-z0-9._:-]{1,80}$/;
/** What the app itself names keys: preset names with spaces and `@` (`Custom @ api.example.com`, `LM Studio`), a host's port or brackets. */
const SECRET_LABEL_RE = /^[A-Za-z0-9._:@ [\]-]{1,200}$/;
const MAX_PATH = 400;

function invalid(what: string): never {
  throw new CoreError("project_invalid", `invalid ${what}`);
}

/**
 * Checks a path inside the app's data folder: relative, `/`-separated, no `..`, no empty or hidden
 * segments, no drive letters, backslashes or control characters. Returns it unchanged.
 */
export function validateDataPath(path: string): string {
  if (typeof path !== "string" || path.length === 0 || path.length > MAX_PATH) invalid("file path");
  const segments = path.split("/");
  for (const segment of segments) {
    if (!SEGMENT_RE.test(segment) || segment.endsWith(".") || segment.endsWith(" ")) invalid("file path");
  }
  return path;
}

/** The key of an account: platform plus that platform's account id. Several accounts can live side by side. */
export function accountKey(sourceId: string, accountId: string): string {
  if (!SOURCE_ID_RE.test(sourceId)) invalid("source id");
  if (!PLATFORM_ACCOUNT_ID_RE.test(accountId)) invalid("account id");
  return `${sourceId}-${accountId}`;
}

/** `accounts/<sourceId>-<accountId>` */
export function accountDir(key: string): string {
  if (!ACCOUNT_KEY_RE.test(key)) invalid("account key");
  return `accounts/${key}`;
}

export function accountFile(key: string, name: string): string {
  return validateDataPath(`${accountDir(key)}/${name}`);
}

/**
 * Returns the key to use in the keychain for a secret's name. A plain name (`llm.openai.key`) is used as it is. The app's own
 * preset names (`Custom @ api.example.com`) are mapped: every character outside the plain set becomes `~<hex>`, so the key is
 * only letters, digits and `._:-~`, no two names share a key (a plain name never holds `~`), and no path or control
 * character, `..`, Unicode or edge space can get through.
 */
export function validateSecretName(name: string): string {
  if (typeof name === "string" && SECRET_NAME_RE.test(name)) return name;
  if (typeof name !== "string" || !SECRET_LABEL_RE.test(name) || name.includes("..") || name !== name.trim()) invalid("secret name");
  return name.replace(/[^A-Za-z0-9._:-]/g, (c) => `~${c.charCodeAt(0).toString(16).padStart(2, "0")}`);
}

export function isAccountKey(value: string): boolean {
  return ACCOUNT_KEY_RE.test(value);
}
