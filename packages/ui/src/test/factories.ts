import type { Post } from "@erase/core";

/** A post with sensible defaults, for tests. */
export function syntheticPost(overrides: Partial<Post> = {}): Post {
  return {
    id: "1700000000000000001",
    created_at: "2024-01-15T10:00:00Z",
    kind: "post",
    text: "hello world",
    clean_text: "hello world",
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
    ...overrides,
  };
}
