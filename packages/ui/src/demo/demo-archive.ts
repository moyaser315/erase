import type { ArchivePick } from "../platform/types.ts";

// The small synthetic archive (made-up posts, no real data), bundled so "Try with a demo archive" works offline.
const files = import.meta.glob("../../../../fixtures/synthetic/small/data/*.js", {
  query: "?raw",
  import: "default",
}) as Record<string, () => Promise<string>>;

/** The bundled demo archive as a folder pick. */
export async function loadDemoArchive(): Promise<ArchivePick> {
  const map = new Map<string, string>();
  for (const [path, load] of Object.entries(files)) {
    map.set(`data/${path.split("/").pop()!}`, await load());
  }
  return { kind: "folder", name: "demo archive", files: map };
}
