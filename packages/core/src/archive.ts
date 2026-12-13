import { unzipSync } from "fflate";
import { CoreError } from "./errors.ts";
import { cleanText, langClass, REPOST_RE } from "./text.ts";
import type { Account, Archive, DeletedPost, Like, Post, PostKind, RawTweet } from "./types.ts";
import { compareIds, isXHandle, isXId, parseXDate, utf8Decode, webUrl } from "./util.ts";

/**
 * Archive input: the zip file's bytes, or a map of archive paths to file contents
 * (e.g. from a browser folder upload, using `webkitRelativePath`).
 */
export type ArchiveInput =
  | Uint8Array
  | ArrayBuffer
  | Map<string, string | Uint8Array>
  | Record<string, string | Uint8Array>;

/** Caps on what an archive may make the parser read (spec §1, input safety). */
export interface ArchiveLimits {
  /** Most bytes the data files read may hold in total. Default 1 GiB. */
  maxUnpackedBytes?: number;
  /** Most members a zip may have. Default 100,000. */
  maxMembers?: number;
}

const DEFAULT_LIMITS: Required<ArchiveLimits> = { maxUnpackedBytes: 1024 * 1024 * 1024, maxMembers: 100_000 };

type FileKind = "tweets" | "like" | "account" | "deleted-tweets";

// Older archives name the tweet files `tweet.js` / `tweet-partN.js`.
const DATA_FILE_RE = /^(.*?)(?:^|\/)data\/(tweets?|like|account|deleted-tweets)(?:-part(\d+))?\.js$/;

interface DataFile {
  path: string;
  prefix: string;
  kind: FileKind;
  part: number;
}

function classify(path: string): DataFile | null {
  const p = path.replace(/\\/g, "/").replace(/^\.?\//, "");
  const m = DATA_FILE_RE.exec(p);
  if (!m) return null;
  const kind = (m[2] === "tweet" ? "tweets" : m[2]) as FileKind;
  return { path: p, prefix: m[1] ?? "", kind, part: m[3] ? Number(m[3]) : 0 };
}

/** Parse a `window.YTD.<name>.partN = [...]` file: everything after the first `=` is JSON. */
export function parseYtd(content: string): unknown[] {
  const s = content.charCodeAt(0) === 0xfeff ? content.slice(1) : content;
  const eq = s.indexOf("=");
  if (eq < 0) throw new CoreError("archive_invalid", "not a window.YTD archive file (no '=')");
  const json = s.slice(eq + 1).replace(/;\s*$/, "");
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new CoreError("archive_invalid", "archive file is not valid JSON after '='");
  }
  if (!Array.isArray(parsed)) throw new CoreError("archive_invalid", "archive file does not contain a JSON array");
  return parsed;
}

function tooLarge(what: string): CoreError {
  return new CoreError("archive_too_large", `the archive's ${what} more than allowed`);
}

/** Extract only the data files we need (never media) into a path → text map, within the limits. */
function collectFiles(input: ArchiveInput, limits: Required<ArchiveLimits>): Map<string, string> {
  const out = new Map<string, string>();
  let bytes = 0;
  if (input instanceof Uint8Array || input instanceof ArrayBuffer) {
    let members = 0;
    let files: Record<string, Uint8Array>;
    try {
      // Declared sizes are checked before anything is inflated; fflate never writes past the declared size.
      files = unzipSync(input instanceof Uint8Array ? input : new Uint8Array(input), {
        filter: (f) => {
          if (++members > limits.maxMembers) throw tooLarge("zip has");
          if (classify(f.name) === null) return false;
          bytes += f.originalSize;
          if (bytes > limits.maxUnpackedBytes) throw tooLarge("data files hold");
          return true;
        },
      });
    } catch (err) {
      if (err instanceof CoreError) throw err;
      throw new CoreError("archive_invalid", "the zip could not be read");
    }
    for (const [name, data] of Object.entries(files)) out.set(name, utf8Decode(data));
    return out;
  }
  const entries = input instanceof Map ? input.entries() : Object.entries(input);
  for (const [name, data] of entries) {
    if (classify(name) === null) continue;
    if (typeof data !== "string" && !(data instanceof Uint8Array)) {
      throw new CoreError("archive_invalid", "a data file is neither text nor bytes");
    }
    bytes += data.length;
    if (bytes > limits.maxUnpackedBytes) throw tooLarge("data files hold");
    out.set(name, typeof data === "string" ? data : utf8Decode(data));
  }
  return out;
}

type Obj = Record<string, unknown>;

function asObj(v: unknown): Obj {
  return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {};
}
function asArr(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}
function str(v: unknown): string | null {
  return typeof v === "string" ? v : typeof v === "number" ? String(v) : null;
}
function int(v: unknown): number {
  if (v === undefined || v === null || v === "") return 0;
  if (typeof v === "number" && Number.isFinite(v)) return Math.trunc(v);
  if (typeof v === "string" && /^[-+]?\d+$/.test(v.trim())) return Number.parseInt(v, 10);
  throw new CoreError("archive_invalid", "a tweet has a count that is not a number");
}

function invalid(what: string): never {
  throw new CoreError("archive_invalid", `a tweet has ${what}`);
}

/** Normalize one tweet object (the value inside `{ "tweet": ... }`). Throws `archive_invalid` on malformed ids or dates. */
export function normalizeTweet(tweet: unknown): Post {
  const t = asObj(tweet);
  if (!isXId(t.id_str)) invalid("a malformed id_str");
  const text = str(t.full_text) ?? "";
  // Empty strings count as missing.
  const replyRaw = t.in_reply_to_status_id_str;
  const replyToId = replyRaw === undefined || replyRaw === null || replyRaw === "" ? null : replyRaw;
  if (replyToId !== null && !isXId(replyToId)) invalid("a malformed in_reply_to_status_id_str");
  const createdAt = parseXDate(str(t.created_at) ?? "");
  if (createdAt === null) invalid("a malformed created_at");
  const rt = REPOST_RE.exec(text);
  const kind: PostKind = rt ? "repost" : replyToId ? "reply" : "post";
  const entities = asObj(t.entities);
  const mentions = asArr(entities.user_mentions).map((m) => str(asObj(m).screen_name) ?? "");
  // The first mention of a repost is the original author; fall back to the text.
  const repostOf = kind === "repost" ? (mentions.length > 0 ? mentions[0]! : (rt?.[1] ?? null)) : null;
  const clean = cleanText(text, kind);
  const media = asObj(t.extended_entities).media;
  return {
    id: t.id_str,
    created_at: createdAt,
    kind,
    text,
    clean_text: clean,
    x_lang: str(t.lang) ?? "und",
    lang_class: langClass(clean),
    reply_to_id: replyToId,
    reply_to_handle: str(t.in_reply_to_screen_name) || null,
    repost_of_handle: repostOf,
    likes: int(t.favorite_count),
    reposts: int(t.retweet_count),
    urls: asArr(entities.urls)
      .map((u) => webUrl(str(asObj(u).expanded_url) || str(asObj(u).url) || ""))
      .filter((u): u is string => u !== null),
    mentions,
    hashtags: asArr(entities.hashtags).map((h) => str(asObj(h).text) ?? ""),
    has_media: Array.isArray(media) && media.length > 0,
  };
}

/** Sort posts by created_at, then id as a number. */
export function sortPosts<T extends Post>(posts: T[]): T[] {
  return posts.sort((a, b) =>
    a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : compareIds(a.id, b.id),
  );
}

function normalizeAccount(items: unknown[]): Account | null {
  const a = asObj(asObj(items[0]).account);
  if (Object.keys(a).length === 0) return null;
  const accountId = str(a.accountId);
  if (!isXId(accountId)) throw new CoreError("archive_invalid", "the account has a malformed accountId");
  if (!isXHandle(a.username)) throw new CoreError("archive_invalid", "the account has a malformed username");
  // Whitelist: `email` (and anything else) is never copied.
  return {
    account_id: accountId,
    username: a.username,
    display_name: str(a.accountDisplayName),
    created_at: str(a.createdAt),
    created_via: str(a.createdVia),
  };
}

function normalizeLike(item: unknown): Like | null {
  const l = asObj(asObj(item).like);
  const id = str(l.tweetId);
  if (id === null) return null;
  return { tweet_id: id, full_text: str(l.fullText), expanded_url: webUrl(str(l.expandedUrl)) };
}

/**
 * Parse an X archive (zip bytes or a path → contents map).
 * Reads `data/tweets.js` and every `data/tweets-partN.js`, likes, account and deleted tweets.
 * Throws a `CoreError`: `archive_too_large` past the limits, `archive_no_tweets`, or `archive_invalid`
 * for malformed files, ids, handles or dates.
 */
export function parseArchive(input: ArchiveInput, limits: ArchiveLimits = {}): Archive {
  const files = collectFiles(input, { ...DEFAULT_LIMITS, ...limits });
  const classified = [...files.keys()].map((p) => ({ ...classify(p)!, original: p }));
  const tweetFiles = classified.filter((f) => f.kind === "tweets");
  if (tweetFiles.length === 0) throw new CoreError("archive_no_tweets", "no data/tweets.js found in the archive");
  // If the input holds more than one archive root, use the shallowest one with tweets.
  const root = tweetFiles.map((f) => f.prefix).sort((a, b) => a.length - b.length || (a < b ? -1 : 1))[0]!;
  const ofKind = (kind: FileKind) =>
    classified.filter((f) => f.kind === kind && f.prefix === root).sort((a, b) => a.part - b.part);
  const read = (f: { original: string }) => parseYtd(files.get(f.original)!);
  const rel = (f: DataFile) => f.path.slice(root.length).replace(/^\//, "");

  const rawTweets: RawTweet[] = [];
  const posts: Post[] = [];
  const usedTweetFiles: string[] = [];
  for (const f of ofKind("tweets")) {
    usedTweetFiles.push(rel(f));
    read(f).forEach((wrapper, index) => {
      const post = normalizeTweet(asObj(wrapper).tweet);
      rawTweets.push({ file: rel(f), index, id: post.id, wrapper });
      posts.push(post);
    });
  }

  const likes: Like[] = [];
  for (const f of ofKind("like")) {
    for (const item of read(f)) {
      const like = normalizeLike(item);
      if (like) likes.push(like);
    }
  }

  const accountFile = ofKind("account")[0];
  const account = accountFile ? normalizeAccount(read(accountFile)) : null;

  const deleted: DeletedPost[] = [];
  for (const f of ofKind("deleted-tweets")) {
    for (const item of read(f)) {
      const t = asObj(asObj(item).tweet);
      deleted.push({ ...normalizeTweet(t), deleted_at: str(t.deleted_at) });
    }
  }

  return {
    posts: sortPosts(posts),
    rawTweets,
    likes,
    account,
    deleted: sortPosts(deleted),
    tweetFiles: usedTweetFiles,
  };
}

/**
 * Browser helper: read files from a folder upload (`<input webkitdirectory>`) into an
 * archive input map, reading only the data files that are needed.
 */
export async function readFileList(
  files: Iterable<{ name: string; size?: number; webkitRelativePath?: string; text(): Promise<string> }>,
  limits: ArchiveLimits = {},
): Promise<Map<string, string>> {
  const { maxUnpackedBytes } = { ...DEFAULT_LIMITS, ...limits };
  const out = new Map<string, string>();
  let bytes = 0;
  for (const f of files) {
    const path = f.webkitRelativePath || f.name;
    if (classify(path) === null) continue;
    bytes += f.size ?? 0;
    if (bytes > maxUnpackedBytes) throw tooLarge("data files hold");
    out.set(path, await f.text());
  }
  return out;
}
