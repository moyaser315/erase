import { zipSync } from "fflate";
import { unescapeEntities } from "./text.ts";
import type { Archive, Post, PostKind } from "./types.ts";
import { isoSeconds, isXHandle, isXId, utf8Encode } from "./util.ts";

/**
 * Filtered archive (spec §8): `window.YTD.tweets.part0 = ` followed by the selected original
 * `{ "tweet": {...} }` wrappers, untouched, in original file order, as 2-space-indented JSON with
 * non-ASCII characters unescaped (byte-identical to Python `json.dumps(obj, indent=2,
 * ensure_ascii=False)`). No trailing newline. Encode with `utf8Encode` to write it.
 */
export function exportFilteredArchive(archive: Archive, ids: Iterable<string>): string {
  const keep = new Set(ids);
  const wrappers = archive.rawTweets.filter((t) => keep.has(t.id)).map((t) => t.wrapper);
  return "window.YTD.tweets.part0 = " + JSON.stringify(wrappers, null, 2);
}

export interface SelectionItem {
  id: string;
  kind: PostKind;
  repost_of_handle: string | null;
}

export interface SelectionFile {
  version: 1;
  account_id: string | null;
  username: string | null;
  generated_at: string;
  items: SelectionItem[];
}

/** Selection file for the deleter (spec §8), items in original file order. */
export function buildSelection(archive: Archive, ids: Iterable<string>, generatedAt: Date = new Date()): SelectionFile {
  const keep = new Set(ids);
  const byId = new Map(archive.posts.map((p) => [p.id, p]));
  const items: SelectionItem[] = [];
  for (const raw of archive.rawTweets) {
    if (!keep.has(raw.id)) continue;
    const post = byId.get(raw.id);
    if (!post) continue;
    items.push({ id: post.id, kind: post.kind, repost_of_handle: post.repost_of_handle });
  }
  return {
    version: 1,
    account_id: archive.account?.account_id ?? null,
    username: archive.account?.username ?? null,
    generated_at: isoSeconds(generatedAt),
    items,
  };
}

export function selectionToJson(selection: SelectionFile): string {
  return JSON.stringify(selection, null, 2);
}

export interface CsvOptions {
  /** Primary category per post (same order as `posts`), -1 for none. */
  primary: ArrayLike<number>;
  /** Display label per category id. */
  labels?: readonly string[];
  /** Account username for the post URL. */
  username: string;
  /** IDs marked for deletion. */
  deleteIds?: Iterable<string>;
  /**
   * Prefix text cells whose first non-whitespace character is `= + - @` (or a tab/CR) with `'`
   * so spreadsheet apps don't run them as formulas. Default true. Replies start with `@`, so this matters.
   */
  escapeFormulas?: boolean;
}

// Whitespace other than tab and CR may come before the formula character.
const CSV_FORMULA_RE = /^[^\S\t\r]*[=+\-@\t\r]/;

function csvField(value: string, escapeFormulas: boolean): string {
  let v = value;
  if (escapeFormulas && CSV_FORMULA_RE.test(v)) v = "'" + v;
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/** `https://x.com/<username>/status/<id>`, or null unless both are valid (so nothing else ends up in a link). */
export function postUrl(username: string | null | undefined, id: string): string | null {
  return isXHandle(username) && isXId(id) ? `https://x.com/${username}/status/${id}` : null;
}

const MD_INLINE_RE = /([\\`*_[\]<>|~&])/g;
const MD_LIST_NUMBER_RE = /^(\d+)([.)])/;
const MD_BLOCK_START_RE = /^([#+=-])/;

/**
 * Text that Markdown shows literally (spec §8): inline syntax and line-start block markers
 * escaped, indentation dropped. No post text can become a link, an image or HTML.
 */
export function markdownText(text: string): string {
  return text
    .replace(MD_INLINE_RE, "\\$1")
    .split("\n")
    .map((line) =>
      line
        .replace(/^[ \t]+/, "")
        .replace(MD_LIST_NUMBER_RE, "$1\\$2")
        .replace(MD_BLOCK_START_RE, "\\$1"),
    )
    .join("\n");
}

/**
 * CSV (spec §8): `id,created_at,kind,primary_category,label,text,url,delete`, UTF-8 with BOM so
 * Excel shows Arabic, CRLF line endings, minimal quoting (like Python's csv module).
 * `text` is the raw post text; `delete` is `true` / `false`.
 */
export function exportCsv(posts: readonly Post[], options: CsvOptions): string {
  const escape = options.escapeFormulas ?? true;
  const del = new Set(options.deleteIds ?? []);
  const lines = ["id,created_at,kind,primary_category,label,text,url,delete"];
  posts.forEach((p, i) => {
    const c = options.primary[i] ?? -1;
    const label = c >= 0 ? (options.labels?.[c] ?? "") : "";
    lines.push(
      [
        p.id,
        p.created_at,
        p.kind,
        String(c),
        csvField(label, escape),
        csvField(p.text, escape),
        csvField(postUrl(options.username, p.id) ?? "", escape),
        del.has(p.id) ? "true" : "false",
      ].join(","),
    );
  });
  return "﻿" + lines.join("\r\n") + "\r\n";
}

export interface MarkdownOptions {
  /** Posts to include (default all). Reposts are never included. */
  ids?: Iterable<string>;
  username?: string;
  title?: string;
}

/**
 * Markdown of kept posts, with self-reply threads joined under their first post (oldest first).
 * Text has X's HTML entities unescaped, then is escaped so it shows as written (`markdownText`).
 * The only links are https links to the posts on X.
 */
export function exportMarkdown(posts: readonly Post[], options: MarkdownOptions = {}): string {
  const include = options.ids ? new Set(options.ids) : null;
  const kept = posts.filter((p) => p.kind !== "repost" && (!include || include.has(p.id)));
  const keptIds = new Set(kept.map((p) => p.id));
  const children = new Map<string, Post[]>();
  const roots: Post[] = [];
  for (const p of kept) {
    if (p.reply_to_id && keptIds.has(p.reply_to_id)) {
      const list = children.get(p.reply_to_id) ?? [];
      list.push(p);
      children.set(p.reply_to_id, list);
    } else {
      roots.push(p);
    }
  }
  const out: string[] = [`# ${markdownText(options.title ?? "Posts")}`, ""];
  for (const root of roots) {
    const thread: Post[] = [];
    const stack = [root];
    while (stack.length > 0) {
      const p = stack.shift()!;
      thread.push(p);
      stack.unshift(...(children.get(p.id) ?? []));
    }
    out.push(`## ${root.created_at.slice(0, 10)}`, "");
    for (const p of thread) out.push(markdownText(unescapeEntities(p.text).trim()), "");
    const url = postUrl(options.username, root.id);
    if (url) out.push(`[View on X](${url})`, "");
    out.push("---", "");
  }
  return out.join("\n");
}

export interface BackupOptions {
  /** Posts to include (default all). */
  ids?: Iterable<string>;
  generatedAt?: Date;
}

/**
 * Backup zip that `parseArchive` can read again: `data/tweets.js` with the original wrappers
 * (original order, same format as the filtered archive), `data/account.js` without email, and
 * `erase-backup.json` with metadata.
 */
export function exportBackup(archive: Archive, options: BackupOptions = {}): Uint8Array {
  const ids = options.ids ? new Set(options.ids) : new Set(archive.rawTweets.map((t) => t.id));
  const files: Record<string, Uint8Array> = {
    "data/tweets.js": utf8Encode(exportFilteredArchive(archive, ids)),
    "erase-backup.json": utf8Encode(
      JSON.stringify(
        {
          version: 1,
          generated_at: isoSeconds(options.generatedAt ?? new Date()),
          post_count: archive.rawTweets.filter((t) => ids.has(t.id)).length,
          source_files: archive.tweetFiles,
        },
        null,
        2,
      ),
    ),
  };
  if (archive.account) {
    const a = archive.account;
    const account = [
      {
        account: {
          accountId: a.account_id,
          username: a.username,
          accountDisplayName: a.display_name,
          createdAt: a.created_at,
          createdVia: a.created_via,
        },
      },
    ];
    files["data/account.js"] = utf8Encode("window.YTD.account.part0 = " + JSON.stringify(account, null, 2));
  }
  return zipSync(files, { level: 6 });
}
