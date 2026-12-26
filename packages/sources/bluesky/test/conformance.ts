// Reusable conformance suite for a `SourceDefinition`. Any source (X, Bluesky, later Instagram, ...) calls
// `runSourceConformance(...)` from its own test file; it checks the contract the engine and screens rely on.
import { CoreError, SourceRegistry, type ArchiveInput, type SourceDefinition } from "@erase/core";
import { describe, expect, it } from "vitest";

export interface ConformanceOptions {
  source: SourceDefinition;
  /** A valid export from this platform (synthetic only). */
  validInput: () => ArchiveInput;
  /** File names `detect` must accept, and names it must reject (other platforms' files). */
  detectPaths: readonly string[];
  rejectPaths?: readonly string[];
  /** Inputs `parse` must reject with a CoreError. */
  invalidInputs?: ReadonlyArray<{ name: string; input: () => ArchiveInput; code?: string }>;
  /** A valid handle for building links. */
  handle: string;
  /** Texts (Arabic, Arabizi, mixed) that must come through parsing unchanged, somewhere in `posts[].text`. */
  textSamples?: readonly string[];
}

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const POST_KEYS = ["id", "created_at", "kind", "text", "clean_text", "x_lang", "lang_class", "reply_to_id", "reply_to_handle", "repost_of_handle", "likes", "reposts", "urls", "mentions", "hashtags", "has_media"];

export function runSourceConformance(o: ConformanceOptions): void {
  const { source } = o;
  describe(`source conformance: ${source.id}`, () => {
    it("has a well-formed definition", () => {
      expect(source.id).toMatch(/^[a-z][a-z0-9-]*$/);
      expect(source.name.length).toBeGreaterThan(0);
      expect(source.hosts.length).toBeGreaterThan(0);
      for (const h of source.hosts) expect(h).toMatch(/^[a-z0-9.-]+\.[a-z]+$/);
      const guide = source.importer.guide;
      expect(guide.steps.length).toBeGreaterThan(0);
      if (guide.url !== null) {
        const u = new URL(guide.url);
        expect(u.protocol).toBe("https:");
        expect(source.hosts).toContain(u.hostname);
      }
      expect(Object.keys(source.kinds).sort()).toEqual(["post", "reply", "repost"]);
      for (const label of Object.values(source.kinds)) expect(label.length).toBeGreaterThan(0);
      const ids = source.cleanup.map((m) => m.id);
      expect(new Set(ids).size).toBe(ids.length);
      for (const m of source.cleanup) {
        expect(["api", "browser", "export", "manual"]).toContain(m.kind);
        expect(m.summary.length).toBeGreaterThan(0);
        if (m.kind === "api" || m.kind === "browser") expect(m.plan, `${m.id} needs a dry-run plan`).toBeTypeOf("function");
      }
      expect(new SourceRegistry([source]).get(source.id)).toBe(source);
    });

    it("detects by file names only", () => {
      expect(source.importer.detect(o.detectPaths)).toBe(true);
      expect(source.importer.detect([])).toBe(false);
      for (const p of o.rejectPaths ?? ["data/tweets.js", "posts_1.json"]) expect(source.importer.detect([p])).toBe(false);
    });

    it("parses a valid export into the normalized shape", async () => {
      const archive = await source.importer.parse(o.validInput());
      expect(archive.sourceId).toBe(source.id);
      expect(archive.posts.length).toBeGreaterThan(0);
      const seen = new Set<string>();
      let prev = "";
      for (const p of archive.posts) {
        expect(Object.keys(p)).toEqual(POST_KEYS);
        expect(p.created_at).toMatch(ISO);
        expect(p.created_at >= prev).toBe(true);
        prev = p.created_at;
        expect(seen.has(p.id)).toBe(false);
        seen.add(p.id);
        expect(source.ids.isItemId(p.id)).toBe(true);
        expect(Object.keys(source.kinds)).toContain(p.kind);
        expect(["arabic", "arabizi", "latin", "none"]).toContain(p.lang_class);
        expect(Number.isInteger(p.likes) && p.likes >= 0).toBe(true);
        expect(Number.isInteger(p.reposts) && p.reposts >= 0).toBe(true);
        for (const u of p.urls) expect(u).toMatch(/^https?:\/\//);
      }
      if (archive.account !== null) {
        expect(source.ids.isHandle(archive.account.handle)).toBe(true);
        expect(archive.account.id.length).toBeGreaterThan(0);
      }
      expect(archive.warnings.every((w) => typeof w === "string")).toBe(true);
      const texts = new Set(archive.posts.map((p) => p.text));
      for (const t of o.textSamples ?? []) expect(texts.has(t), `text kept intact: ${t}`).toBe(true);
    });

    it("builds links only from valid ids and handles, on its own hosts", async () => {
      const archive = await source.importer.parse(o.validInput());
      const withPost = archive.posts.find((p) => source.links.itemUrl(p, { handle: o.handle }) !== null);
      expect(withPost).toBeDefined();
      const url = source.links.itemUrl(withPost!, { handle: o.handle })!;
      expect(url.startsWith("https://")).toBe(true);
      expect(source.hosts).toContain(new URL(url).hostname);
      expect(source.links.itemUrl(withPost!, null)).toBeNull();
      expect(source.links.itemUrl({ id: "../x?y" }, { handle: o.handle })).toBeNull();
      expect(source.links.itemUrl(withPost!, { handle: "a/b ?#" })).toBeNull();
      expect(source.links.profileUrl(null)).toBeNull();
      expect(source.links.profileUrl("a b/../x")).toBeNull();
      const profile = source.links.profileUrl(o.handle);
      if (profile !== null) expect(source.hosts).toContain(new URL(profile).hostname);
      expect(source.ids.isHandle("a b")).toBe(false);
      expect(source.ids.isItemId("")).toBe(false);
      expect(source.ids.isItemId(null)).toBe(false);
    });

    it("rejects bad input with a CoreError", async () => {
      const cases = [
        { name: "empty bytes", input: () => new Uint8Array(0) as ArchiveInput },
        { name: "empty map", input: () => new Map<string, string>() as ArchiveInput },
        ...(o.invalidInputs ?? []),
      ];
      for (const c of cases) {
        const err = await Promise.resolve()
          .then(() => source.importer.parse(c.input()))
          .then(() => null, (e: unknown) => e);
        expect(err, c.name).toBeInstanceOf(CoreError);
        if ("code" in c && c.code !== undefined) expect((err as CoreError).code, c.name).toBe(c.code);
      }
    });
  });
}
