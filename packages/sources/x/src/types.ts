import type { SourceArchive } from "@erase/core";

/** X account info. `email` is never read or kept. */
export interface XAccount {
  account_id: string;
  username: string;
  display_name: string | null;
  created_at: string | null;
  created_via: string | null;
}

/** An original `{ "tweet": {...} }` wrapper object, kept untouched for exports. */
export interface RawTweet {
  /** Archive-relative path of the file it came from, e.g. `data/tweets-part1.js`. */
  file: string;
  /** Position inside that file. */
  index: number;
  id: string;
  wrapper: unknown;
}

/** What the X importer keeps in `SourceArchive.raw`, for the exporters. */
export interface XRaw {
  /** Original wrappers in original file order (part0, part1, ...). */
  rawTweets: RawTweet[];
  /** Tweet files that were read, in order. */
  tweetFiles: string[];
  account: XAccount | null;
}

export interface XArchive extends SourceArchive {
  sourceId: "x";
  raw: XRaw;
}
