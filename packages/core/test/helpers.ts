import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Post } from "../src/types.ts";

export const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
const BASIC = join(FIXTURES, "archive-basic");
const DATA_FILES = ["tweets.js", "tweets-part1.js", "like.js", "account.js", "deleted-tweets.js"];

/**
 * The hand-written archive as a path → contents map. Files are stored flat in the repo (the
 * root .gitignore ignores `data/` folders) and mapped to `<prefix>data/<name>` here.
 */
export function basicArchiveFiles(prefix = ""): Map<string, string> {
  const files = new Map<string, string>();
  for (const name of readdirSync(BASIC)) {
    if (DATA_FILES.includes(name)) files.set(`${prefix}data/${name}`, readFileSync(join(BASIC, name), "utf8"));
  }
  return files;
}

export function readFixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

export function readBasicFixture(name: string): Buffer {
  return readFileSync(join(BASIC, name));
}

let nextId = 1;

/** A normalized post with defaults, for tests that don't go through the parser. */
export function makePost(over: Partial<Post> = {}): Post {
  const id = over.id ?? String(1000 + nextId++);
  return {
    id,
    created_at: "2023-01-01T00:00:00Z",
    kind: "post",
    text: "",
    clean_text: "",
    x_lang: "en",
    lang_class: "latin",
    reply_to_id: null,
    reply_to_handle: null,
    repost_of_handle: null,
    likes: 0,
    reposts: 0,
    urls: [],
    mentions: [],
    hashtags: [],
    has_media: false,
    ...over,
  };
}

/** Row-major matrix from rows. */
export function matrix(rows: number[][]): Float32Array {
  return Float32Array.from(rows.flat());
}
