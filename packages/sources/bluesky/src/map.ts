// Maps AT Protocol records (app.bsky.feed.post / repost / like, app.bsky.actor.profile) to erase's normalized
// shapes. Record shape problems skip that record with a note; they never throw: the network holds records written
// by many clients, and one odd record must not hide the rest.
import { cleanText, isoSeconds, langClass, utf8Encode, webUrl, type Like, type Post, type PostKind } from "@erase/core";
import { type Cbor, type CborMap, isMap } from "./cbor.ts";
import { isRecordKey, parseAtUri, postUrl, REPOST_PREFIX } from "./ids.ts";
import type { RepoRecord } from "./repo.ts";

export const POST = "app.bsky.feed.post";
export const REPOST = "app.bsky.feed.repost";
export const LIKE = "app.bsky.feed.like";
export const PROFILE = "app.bsky.actor.profile";
export const WANTED_COLLECTIONS: ReadonlySet<string> = new Set([POST, REPOST, LIKE, PROFILE]);

const MAX_TEXT = 100_000;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
const LANG_RE = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{1,8})*$/;

/** An RFC 3339 `createdAt` as UTC `YYYY-MM-DDTHH:MM:SSZ`, or null when it is not a real date. */
export function parseCreatedAt(v: unknown): string | null {
  if (typeof v !== "string" || v.length > 64) return null;
  const m = DATE_RE.exec(v);
  if (m === null) return null;
  const [y, mo, d, h, mi, s] = [m[1], m[2], m[3], m[4], m[5], m[6]].map(Number) as [number, number, number, number, number, number];
  if (mo < 1 || mo > 12 || d < 1 || h > 23 || mi > 59 || s > 59 || y < 1970) return null;
  if (d > new Date(Date.UTC(y, mo, 0)).getUTCDate()) return null;
  let offset = 0;
  const tz = m[7]!;
  if (tz !== "Z") {
    const oh = Number(tz.slice(1, 3));
    const om = Number(tz.slice(4, 6));
    if (oh > 23 || om > 59) return null;
    offset = (tz[0] === "-" ? -1 : 1) * (oh * 60 + om);
  }
  const ms = Date.UTC(y, mo - 1, d, h, mi, s) - offset * 60_000;
  const date = new Date(ms);
  return Number.isNaN(date.getTime()) || date.getUTCFullYear() > 9999 ? null : isoSeconds(date);
}

function str(v: Cbor | undefined): string | null {
  return typeof v === "string" ? v : null;
}

function strongRefUri(v: Cbor | undefined): string | null {
  return isMap(v) ? str(v.uri) : null;
}

interface Facets {
  urls: string[];
  mentions: string[];
  hashtags: string[];
}

/** Links, mentions and tags from rich-text facets. Offsets are UTF-8 byte positions in the text. */
function readFacets(text: string, facets: Cbor | undefined): Facets {
  const out: Facets = { urls: [], mentions: [], hashtags: [] };
  if (!Array.isArray(facets)) return out;
  const bytes = utf8Encode(text);
  for (const f of facets.slice(0, 1000)) {
    if (!isMap(f) || !Array.isArray(f.features)) continue;
    const idx = f.index;
    let slice: string | null = null;
    if (isMap(idx) && typeof idx.byteStart === "number" && typeof idx.byteEnd === "number") {
      const { byteStart: a, byteEnd: b } = idx;
      if (Number.isInteger(a) && Number.isInteger(b) && a >= 0 && a < b && b <= bytes.length) {
        slice = new TextDecoder().decode(bytes.subarray(a, b));
      }
    }
    for (const feat of f.features) {
      if (!isMap(feat)) continue;
      const type = feat.$type;
      if (type === "app.bsky.richtext.facet#link") {
        const u = webUrl(str(feat.uri));
        if (u !== null) out.urls.push(u);
      } else if (type === "app.bsky.richtext.facet#tag") {
        const t = str(feat.tag);
        if (t !== null) out.hashtags.push(t);
      } else if (type === "app.bsky.richtext.facet#mention" && slice !== null && slice.startsWith("@")) {
        out.mentions.push(slice.slice(1));
      }
    }
  }
  return out;
}

function hasMedia(embed: Cbor | undefined): boolean {
  if (!isMap(embed)) return false;
  const t = embed.$type;
  if (t === "app.bsky.embed.images" || t === "app.bsky.embed.video") return true;
  if (t === "app.bsky.embed.recordWithMedia") return hasMedia(embed.media);
  return false;
}

function externalUrl(embed: Cbor | undefined): string | null {
  if (!isMap(embed)) return null;
  if (embed.$type === "app.bsky.embed.external" && isMap(embed.external)) return webUrl(str(embed.external.uri));
  if (embed.$type === "app.bsky.embed.recordWithMedia") return externalUrl(embed.media);
  return null;
}

function lang(v: Cbor | undefined): string {
  if (Array.isArray(v) && typeof v[0] === "string" && LANG_RE.test(v[0])) return v[0].toLowerCase();
  return "und";
}

function unique(list: string[]): string[] {
  return [...new Set(list)];
}

/** A post or reply record, or null (with a reason) when it cannot be used. */
export function mapPost(rec: RepoRecord): { post: Post } | { skip: string } {
  const v: CborMap = rec.value;
  const text = str(v.text);
  if (text === null || text.length > MAX_TEXT) return { skip: "a post without readable text" };
  if (!isRecordKey(rec.rkey)) return { skip: "a post with an unusable id" };
  const createdAt = parseCreatedAt(v.createdAt);
  if (createdAt === null) return { skip: "a post without a valid date" };
  const parent = isMap(v.reply) ? parseAtUri(strongRefUri(v.reply.parent)) : null;
  const kind: PostKind = parent !== null ? "reply" : "post";
  const facets = readFacets(text, v.facets);
  const ext = externalUrl(v.embed);
  const clean = cleanText(text, kind);
  return {
    post: {
      id: rec.rkey,
      created_at: createdAt,
      kind,
      text,
      clean_text: clean,
      x_lang: lang(v.langs),
      lang_class: langClass(clean),
      reply_to_id: parent !== null && parent.collection === POST ? parent.rkey : null,
      reply_to_handle: parent !== null ? parent.authority : null,
      repost_of_handle: null,
      likes: 0,
      reposts: 0,
      urls: unique(ext === null ? facets.urls : [...facets.urls, ext]),
      mentions: unique(facets.mentions),
      hashtags: unique(facets.hashtags),
      has_media: hasMedia(v.embed),
    },
  };
}

/** A repost record. The text is the link to the original (the export holds nothing else about it). */
export function mapRepost(rec: RepoRecord): { post: Post } | { skip: string } {
  const createdAt = parseCreatedAt(rec.value.createdAt);
  if (createdAt === null) return { skip: "a repost without a valid date" };
  if (!isRecordKey(rec.rkey)) return { skip: "a repost with an unusable id" };
  const subject = parseAtUri(strongRefUri(rec.value.subject));
  if (subject === null) return { skip: "a repost of something unreadable" };
  const link = subject.collection === POST ? postUrl(subject.authority, subject.rkey) : null;
  const text = link ?? "";
  return {
    post: {
      id: REPOST_PREFIX + rec.rkey,
      created_at: createdAt,
      kind: "repost",
      text,
      clean_text: cleanText(text, "repost"),
      x_lang: "und",
      lang_class: "none",
      reply_to_id: null,
      reply_to_handle: null,
      repost_of_handle: subject.authority,
      likes: 0,
      reposts: 0,
      urls: link === null ? [] : [link],
      mentions: [],
      hashtags: [],
      has_media: false,
    },
  };
}

/** A like record: the liked post is identified by its AT-URI; its text is not in the export. */
export function mapLike(rec: RepoRecord): Like | null {
  const subject = parseAtUri(strongRefUri(rec.value.subject));
  if (subject === null) return null;
  const subjectUri = `at://${subject.authority}/${subject.collection}/${subject.rkey}`;
  return {
    tweet_id: subjectUri,
    full_text: null,
    expanded_url: subject.collection === POST ? postUrl(subject.authority, subject.rkey) : null,
  };
}

export interface Profile {
  name: string | null;
  createdAt: string | null;
}

export function mapProfile(rec: RepoRecord | undefined): Profile {
  if (rec === undefined) return { name: null, createdAt: null };
  const name = str(rec.value.displayName)?.trim();
  return { name: name ? name.slice(0, 640) : null, createdAt: parseCreatedAt(rec.value.createdAt) };
}
