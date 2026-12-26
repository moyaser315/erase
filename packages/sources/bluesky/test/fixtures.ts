import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "fixtures", "synthetic", "bluesky");

export function repoCar(): Uint8Array {
  return new Uint8Array(readFileSync(join(ROOT, "repo.car")));
}
export function edgeCar(name: string): Uint8Array {
  return new Uint8Array(readFileSync(join(ROOT, "edge", name)));
}
export const expected = JSON.parse(readFileSync(join(ROOT, "expected.json"), "utf8")) as {
  did: string;
  displayName: string;
  posts: Array<{ id: string; text: string; createdAt: string }>;
  replies: Array<{ id: string; text: string; parent: string }>;
  reposts: Array<{ id: string; subject: string }>;
  likes: Array<{ id: string; subject: string }>;
  counts: { posts: number; replies: number; reposts: number; likes: number; records: number };
};
