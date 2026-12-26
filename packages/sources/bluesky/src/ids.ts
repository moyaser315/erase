// Syntax checks from the AT Protocol specs (https://atproto.com/specs/did, /specs/handle, /specs/record-key,
// /specs/at-uri-scheme, /specs/nsid). Everything that ends up in a link goes through these first.

const DID_RE = /^did:[a-z]+:[A-Za-z0-9._:%-]{1,200}$/;
const HANDLE_RE = /^(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;
const RKEY_RE = /^[A-Za-z0-9._:~-]{1,512}$/;
const NSID_RE = /^[A-Za-z](?:[A-Za-z0-9-]{0,62})(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,62}))+$/;
/** Ids of reposts carry this prefix so the collection can be told from the id alone (`:` is allowed in record keys). */
export const REPOST_PREFIX = "repost:";

export function isDid(v: unknown): v is string {
  return typeof v === "string" && DID_RE.test(v);
}

/** A domain-name handle (`name.example.com`), without `@`. */
export function isDomainHandle(v: unknown): v is string {
  return typeof v === "string" && v.length <= 253 && HANDLE_RE.test(v);
}

/** What `SourceAccount.handle` may hold: a handle, or the DID when the export does not name the handle. */
export function isBlueskyHandle(v: unknown): v is string {
  return isDomainHandle(v) || isDid(v);
}

/** A record key (`.` and `..` are not allowed). */
export function isRecordKey(v: unknown): v is string {
  return typeof v === "string" && v !== "." && v !== ".." && RKEY_RE.test(v);
}

/** Id of a post or reply (its record key), or of a repost (`repost:` + its record key). */
export function isBlueskyItemId(v: unknown): v is string {
  if (typeof v !== "string") return false;
  return isRecordKey(v.startsWith(REPOST_PREFIX) ? v.slice(REPOST_PREFIX.length) : v);
}

export interface AtUri {
  authority: string;
  collection: string;
  rkey: string;
}

/** `at://<did or handle>/<collection>/<rkey>`, or null for anything else. */
export function parseAtUri(uri: unknown): AtUri | null {
  if (typeof uri !== "string" || uri.length > 8192) return null;
  const m = /^at:\/\/([^/?#]+)\/([^/?#]+)\/([^/?#]+)$/.exec(uri);
  if (m === null) return null;
  const [, authority, collection, rkey] = m as unknown as [string, string, string, string];
  if (!(isDid(authority) || isDomainHandle(authority)) || !NSID_RE.test(collection) || !isRecordKey(rkey)) return null;
  return { authority, collection, rkey };
}

export function postUrl(profile: string | null | undefined, rkey: string): string | null {
  return isBlueskyHandle(profile) && isRecordKey(rkey) ? `https://bsky.app/profile/${profile}/post/${rkey}` : null;
}

export function profileUrl(handle: string | null | undefined): string | null {
  return isBlueskyHandle(handle) ? `https://bsky.app/profile/${handle}` : null;
}
