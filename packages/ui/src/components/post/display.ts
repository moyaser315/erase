import { unescapeEntities, type Post } from "@erase/core";
import type { SourceUiDescriptor } from "../../sources/types.ts";

const TCO_RE = /https?:\/\/t\.co\/\S+/g;
const RT_PREFIX_RE = /^RT @\w{1,15}: /;
// Hashtags and mentions: not glued to a word (so `me@x.com` is not a mention).
const TAG_RE = /(?<![\p{L}\p{N}_&])([#@][\p{L}\p{N}_]+)/gu;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export type PostForCard = Pick<
  Post,
  | "id"
  | "created_at"
  | "kind"
  | "text"
  | "lang_class"
  | "reply_to_handle"
  | "repost_of_handle"
  | "likes"
  | "reposts"
  | "urls"
  | "has_media"
>;

/** The text as X shows it: entities decoded, `t.co` links and the repost prefix removed. */
export function displayText(post: Pick<Post, "text" | "kind">): string {
  let text = unescapeEntities(post.text);
  if (post.kind === "repost") text = text.replace(RT_PREFIX_RE, "");
  return text.replace(TCO_RE, "").trim();
}

export type TextPart = { text: string; tag: boolean };

/** Splits text into plain parts and `#hashtag` / `@mention` parts, for rendering as React text (never as HTML). */
export function splitTags(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let last = 0;
  for (const match of text.matchAll(TAG_RE)) {
    const index = match.index ?? 0;
    if (index > last) parts.push({ text: text.slice(last, index), tag: false });
    parts.push({ text: match[1]!, tag: true });
    last = index + match[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last), tag: false });
  return parts;
}

/** `15 Jan 2024` from a UTC timestamp. */
export function shortDate(iso: string): string {
  const month = MONTHS[Number(iso.slice(5, 7)) - 1] ?? "";
  return `${Number(iso.slice(8, 10))} ${month} ${iso.slice(0, 4)}`;
}

/** Up to three distinct link hosts without `www.`. */
export function linkHosts(urls: readonly string[], max = 3): string[] {
  const hosts: string[] = [];
  for (const url of urls) {
    let host = "";
    try {
      host = new URL(url).hostname.replace(/^www\./, "");
    } catch {
      continue;
    }
    if (host && !hosts.includes(host)) hosts.push(host);
  }
  return hosts.slice(0, max);
}

export function textDirection(post: Pick<Post, "lang_class">): "rtl" | "auto" {
  return post.lang_class === "arabic" ? "rtl" : "auto";
}

/** The link to the post on its platform, only when the owner's handle and the post id both validate. */
export function postLink(source: SourceUiDescriptor, ownerHandle: string, post: Pick<Post, "id">): string | null {
  return source.itemUrl(ownerHandle, post.id);
}
