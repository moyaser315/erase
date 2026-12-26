import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArchive } from "../../sources.ts";
import { FakeEmbedder } from "../../../src/embed/index.ts";
import { embedArchive, type EmbeddedArchive } from "../../../src/pipeline.ts";
import { classificationSystem, NO_TOPIC, NO_TOPIC_DESCRIPTION, type Taxonomy } from "../../../src/index.ts";
import type { SourceArchive } from "../../../src/sources/types.ts";
import type { Post } from "../../../src/types.ts";
import { makePost } from "../../helpers.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");

/** The generated synthetic archive (Arabic, Arabizi, mixed and English posts). */
export function loadSynthetic(): SourceArchive {
  const dataDir = join(ROOT, "fixtures/synthetic/small/data");
  const files = new Map<string, string>();
  for (const f of readdirSync(dataDir)) if (f.endsWith(".js")) files.set(`data/${f}`, readFileSync(join(dataDir, f), "utf8"));
  return parseArchive(files);
}

export async function embedSynthetic(archive: SourceArchive): Promise<EmbeddedArchive> {
  return embedArchive(archive, { embedder: new FakeEmbedder() });
}

/** A taxonomy over the fake model's topics. */
export function taxonomyOf(names: string[], tweak: (descriptions: Map<string, string>) => void = () => {}): Taxonomy {
  const descriptions = new Map(names.map((n) => [n, `Posts about ${n.toLowerCase()}`]));
  tweak(descriptions);
  return {
    categories: [
      ...names.map((name) => ({ name, description: descriptions.get(name)!, group_ids: [], builtin: false })),
      { name: NO_TOPIC, description: NO_TOPIC_DESCRIPTION, group_ids: [], builtin: true },
    ],
    groups: [],
    provider: "",
    model: "",
  };
}

export const TAXONOMY_NAMES = ["AI and coding", "Football", "Faith", "University life", "Food", "Daily life and humor"];

/** A small archive of hand-written posts. */
export function archiveOf(posts: Post[], username: string | null = null): SourceArchive {
  return {
    sourceId: "x",
    posts,
    likes: [],
    account: username === null ? null : { id: "1", handle: username },
    deleted: [],
    warnings: [],
  };
}

export function post(id: string, text: string, over: Partial<Post> = {}): Post {
  return makePost({ id, text, clean_text: text, lang_class: "latin", ...over });
}

export { classificationSystem };
