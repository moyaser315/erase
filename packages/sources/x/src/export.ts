import { zipSync } from "fflate";
import { isoSeconds, utf8Encode, type PostKind } from "@erase/core";
import type { XArchive } from "./types.ts";

/**
 * Filtered archive (spec §8): `window.YTD.tweets.part0 = ` followed by the selected original
 * `{ "tweet": {...} }` wrappers, untouched, in original file order, as 2-space-indented JSON with
 * non-ASCII characters unescaped (byte-identical to Python `json.dumps(obj, indent=2,
 * ensure_ascii=False)`). No trailing newline. Encode with `utf8Encode` to write it.
 */
export function exportFilteredArchive(archive: XArchive, ids: Iterable<string>): string {
  const keep = new Set(ids);
  const wrappers = archive.raw.rawTweets.filter((t) => keep.has(t.id)).map((t) => t.wrapper);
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
export function buildSelection(archive: XArchive, ids: Iterable<string>, generatedAt: Date = new Date()): SelectionFile {
  const keep = new Set(ids);
  const byId = new Map(archive.posts.map((p) => [p.id, p]));
  const items: SelectionItem[] = [];
  for (const raw of archive.raw.rawTweets) {
    if (!keep.has(raw.id)) continue;
    const post = byId.get(raw.id);
    if (!post) continue;
    items.push({ id: post.id, kind: post.kind, repost_of_handle: post.repost_of_handle });
  }
  return {
    version: 1,
    account_id: archive.raw.account?.account_id ?? null,
    username: archive.raw.account?.username ?? null,
    generated_at: isoSeconds(generatedAt),
    items,
  };
}

export function selectionToJson(selection: SelectionFile): string {
  return JSON.stringify(selection, null, 2);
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
export function exportBackup(archive: XArchive, options: BackupOptions = {}): Uint8Array {
  const ids = options.ids ? new Set(options.ids) : new Set(archive.raw.rawTweets.map((t) => t.id));
  const files: Record<string, Uint8Array> = {
    "data/tweets.js": utf8Encode(exportFilteredArchive(archive, ids)),
    "erase-backup.json": utf8Encode(
      JSON.stringify(
        {
          version: 1,
          generated_at: isoSeconds(options.generatedAt ?? new Date()),
          post_count: archive.raw.rawTweets.filter((t) => ids.has(t.id)).length,
          source_files: archive.raw.tweetFiles,
        },
        null,
        2,
      ),
    ),
  };
  if (archive.raw.account) {
    const a = archive.raw.account;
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
