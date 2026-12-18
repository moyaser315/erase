import { archiveFingerprint, type SourceArchive } from "@erase/core";

/** What the app shows about an archive before any model has run. Contains no post text. */
export interface ArchiveSummary {
  /** Platform id from the source registry ("x"). */
  sourceId: string;
  /** The platform's own account id. */
  accountId: string;
  /** Handle without `@`, empty when the archive has none. */
  handle: string;
  displayName: string | null;
  createdAt: string | null;
  postCount: number;
  /** Own posts by kind. */
  originalCount: number;
  replyCount: number;
  repostCount: number;
  likeCount: number;
  firstYear: number | null;
  lastYear: number | null;
  /** First to last year, every year included. */
  years: number[];
  postsPerYear: Record<string, number>;
  fingerprint: string;
}

export function summarizeArchive(archive: SourceArchive, sourceId = archive.sourceId): ArchiveSummary {
  const postsPerYear: Record<string, number> = {};
  let originalCount = 0;
  let replyCount = 0;
  let repostCount = 0;
  for (const post of archive.posts) {
    const year = post.created_at.slice(0, 4);
    postsPerYear[year] = (postsPerYear[year] ?? 0) + 1;
    if (post.kind === "reply") replyCount++;
    else if (post.kind === "repost") repostCount++;
    else originalCount++;
  }
  const first = archive.posts[0] ? Number(archive.posts[0].created_at.slice(0, 4)) : null;
  const last = archive.posts.length > 0 ? Number(archive.posts[archive.posts.length - 1]!.created_at.slice(0, 4)) : null;
  const years: number[] = [];
  if (first !== null && last !== null) for (let y = first; y <= last; y++) years.push(y);
  return {
    sourceId,
    accountId: archive.account?.id ?? "",
    handle: archive.account?.handle ?? "",
    displayName: archive.account?.name ?? null,
    createdAt: archive.account?.createdAt ?? null,
    postCount: archive.posts.length,
    originalCount,
    replyCount,
    repostCount,
    likeCount: archive.likes.length,
    firstYear: first,
    lastYear: last,
    years,
    postsPerYear,
    fingerprint: archiveFingerprint(archive.posts),
  };
}
