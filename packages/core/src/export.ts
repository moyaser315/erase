import { unescapeEntities } from "./text.ts";
import type { Post } from "./types.ts";

export interface CsvOptions {
  /** Primary category per post (same order as `posts`), -1 for none. */
  primary: ArrayLike<number>;
  /** Display label per category id. */
  labels?: readonly string[];
  /** Link to a post (the source's `links.itemUrl`), or null; the `url` column is empty when it returns null. */
  itemUrl?: (post: Post) => string | null;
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
        csvField(options.itemUrl?.(p) ?? "", escape),
        del.has(p.id) ? "true" : "false",
      ].join(","),
    );
  });
  return "﻿" + lines.join("\r\n") + "\r\n";
}

export interface MarkdownOptions {
  /** Posts to include (default all). Reposts are never included. */
  ids?: Iterable<string>;
  /** Link to a post, or null for none. Only https links from the source ever end up in the file. */
  itemUrl?: (post: Post) => string | null;
  /** Text of that link. Default "View original". */
  linkLabel?: string;
  title?: string;
}

/**
 * Markdown of kept posts, with self-reply threads joined under their first post (oldest first).
 * Text has HTML entities unescaped, then is escaped so it shows as written (`markdownText`).
 * The only links are the post links `itemUrl` returns.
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
    const url = options.itemUrl?.(root) ?? null;
    if (url) out.push(`[${markdownText(options.linkLabel ?? "View original")}](${url})`, "");
    out.push("---", "");
  }
  return out.join("\n");
}
