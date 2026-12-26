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

/** Per-post category list: `[category_id, similarity]`, best first. */
export type ScoreList = Array<[number, number]>;

/** scipy-format linkage: `n - 1` rows of `[a, b, distance, size]`, row-major. */
export interface Linkage {
  n: number;
  z: Float64Array;
}
