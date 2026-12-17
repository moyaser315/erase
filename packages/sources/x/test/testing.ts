// Fixtures other packages' tests may use: the small hand-written X archive.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const BASIC = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "archive-basic");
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

export function readBasicFixture(name: string): Buffer {
  return readFileSync(join(BASIC, name));
}
