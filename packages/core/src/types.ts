export type PostKind = "post" | "reply" | "repost";
export type LangClass = "arabic" | "arabizi" | "latin" | "none";

/** Normalized post. Field names and order follow the shared spec exactly. */
export interface Post {
  id: string;
  /** UTC, `YYYY-MM-DDTHH:MM:SSZ` */
  created_at: string;
  kind: PostKind;
  text: string;
  clean_text: string;
  x_lang: string;
  lang_class: LangClass;
  reply_to_id: string | null;
  reply_to_handle: string | null;
  repost_of_handle: string | null;
  likes: number;
  reposts: number;
  urls: string[];
  mentions: string[];
  hashtags: string[];
  has_media: boolean;
}

export interface DeletedPost extends Post {
  /** As given in the archive. */
  deleted_at: string | null;
}

export interface Like {
  tweet_id: string;
  full_text: string | null;
  expanded_url: string | null;
}

/** Account info. `email` is never read or kept. */
export interface Account {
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

export interface Archive {
  /** Normalized posts, sorted by created_at, then id. */
  posts: Post[];
  /** Original wrappers in original file order (part0, part1, ...). */
  rawTweets: RawTweet[];
  likes: Like[];
  account: Account | null;
  deleted: DeletedPost[];
  /** Tweet files that were read, in order. */
  tweetFiles: string[];
}

/** Per-post category list: `[category_id, similarity]`, best first. */
export type ScoreList = Array<[number, number]>;

/** scipy-format linkage: `n - 1` rows of `[a, b, distance, size]`, row-major. */
export interface Linkage {
  n: number;
  z: Float64Array;
}
