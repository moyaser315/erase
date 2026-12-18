import { PostCard, type PostCardOwner } from "../../components/index.ts";
import { MUTED, safeColor } from "../../theme/index.ts";
import { strings } from "./strings.ts";
import type { StoryData } from "./derive.ts";

/** Up to 12 longest eras, each with the post people liked most. */
export function Chapters({ data, owner, sourceId }: { data: StoryData; owner: PostCardOwner; sourceId?: string }) {
  if (data.chapters.length === 0) return null;
  const s = strings.chapters;
  return (
    <section aria-labelledby="story-chapters" data-testid="story-chapters">
      <h2 id="story-chapters" className="text-xl font-extrabold">
        {s.title}
      </h2>
      <p className="mb-4 text-fg-muted">{s.description}</p>
      <ol className="grid gap-4 min-[980px]:grid-cols-2">
        {data.chapters.map((chapter, index) => {
          const color = safeColor(data.colors[chapter.era.category] ?? MUTED);
          const name = data.lens.names[chapter.era.category] ?? "";
          return (
            <li
              key={`${chapter.era.start}-${chapter.era.category}`}
              data-testid="chapter"
              className="flex min-w-0 flex-col gap-3 rounded-card border border-line border-s-4 bg-surface p-4"
              style={{ borderInlineStartColor: color }}
            >
              <div>
                <div className="text-xs font-semibold uppercase tracking-wide text-fg-muted">{s.chapterTitle(index + 1)}</div>
                <h3 dir="auto" className="text-lg font-extrabold leading-tight">
                  {name}
                </h3>
                <div className="text-sm text-fg-muted">
                  {s.when(chapter.era.start, chapter.era.end, chapter.quarters)} · {s.share(chapter.era.share)}
                </div>
              </div>
              {chapter.post ? (
                <PostCard
                  post={chapter.post}
                  owner={owner}
                  {...(sourceId ? { sourceId } : {})}
                  category={{ name, color }}
                />
              ) : (
                <p className="text-sm text-fg-muted">{s.noPost}</p>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
