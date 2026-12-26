import { CoreError, SourceRegistry } from "@erase/core";
import { describe, expect, it } from "vitest";
import { blueskySource, carBytes, parseBlueskyExport, parseCreatedAt, readCar, decodeCbor } from "../../src/index.ts";
import { runSourceConformance } from "../conformance.ts";
import { edgeCar, expected, repoCar } from "../fixtures.ts";

const AR = "صباح الخير يا جماعة، النهاردة هنبدأ المشروع الجديد";
const ARZ = "ana mesh 3arf a3mel eh el yom da";
const MIXED = "النهاردة بتعلم TypeScript وبصراحة الـ generics مش سهلة";

runSourceConformance({
  source: blueskySource,
  validInput: () => repoCar(),
  detectPaths: ["did_plc_abc.car"],
  rejectPaths: ["data/tweets.js", "posts_1.json", "archive.zip"],
  handle: "synthetic-user.example.test",
  textSamples: [AR, ARZ, MIXED],
  invalidInputs: [
    { name: "a zip", input: () => edgeCar("not-a-car.car"), code: "archive_unrecognized" },
    { name: "a text file named .car", input: () => new Map([["x.car", "text"]]), code: "archive_invalid" },
  ],
});

describe("parse the synthetic export", () => {
  const archive = parseBlueskyExport(repoCar());
  const by = (k: string) => archive.posts.filter((p) => p.kind === k);

  it("finds every record", () => {
    expect(by("post")).toHaveLength(expected.counts.posts);
    expect(by("reply")).toHaveLength(expected.counts.replies);
    expect(by("repost")).toHaveLength(expected.counts.reposts);
    expect(archive.likes).toHaveLength(expected.counts.likes);
    expect(archive.deleted).toEqual([]);
    expect(archive.warnings).toEqual([]);
  });

  it("maps the account", () => {
    expect(archive.account).toEqual({ id: expected.did, handle: expected.did, name: expected.displayName, createdAt: "2023-04-30T12:00:00Z" });
  });

  it("maps posts, replies and reposts", () => {
    const post = expected.posts[0]!;
    const p = archive.posts.find((x) => x.id === post.id)!;
    expect(p.text).toBe(post.text);
    expect(p.created_at).toBe(post.createdAt.replace(/\.\d+Z$/, "Z"));
    expect(p.likes).toBe(0);
    const reply = archive.posts.find((x) => x.id === expected.replies[0]!.id)!;
    expect(reply.kind).toBe("reply");
    expect(reply.reply_to_id).toBe(expected.replies[0]!.parent.split("/").pop());
    const rp = archive.posts.find((x) => x.id === `repost:${expected.reposts[0]!.id}`)!;
    expect(rp.kind).toBe("repost");
    expect(rp.repost_of_handle).toMatch(/^did:plc:/);
    expect(rp.urls[0]).toMatch(/^https:\/\/bsky\.app\/profile\/did:plc:.+\/post\//);
  });

  it("keeps Arabic, Arabizi and mixed text and classifies them", () => {
    const cls = (t: string) => archive.posts.find((p) => p.text === t)?.lang_class;
    expect(cls(AR)).toBe("arabic");
    expect(cls(ARZ)).toBe("arabizi");
    expect(cls(MIXED)).toBeDefined();
    expect(archive.posts.some((p) => p.lang_class === "latin")).toBe(true);
  });

  it("reads facets by UTF-8 byte offsets", () => {
    const withTag = archive.posts.filter((p) => p.hashtags.includes("رمضان") || p.hashtags.includes("rust"));
    expect(withTag.length).toBeGreaterThan(0);
    const mention = archive.posts.find((p) => p.mentions.length > 0 && /[\u0600-\u06ff]/.test(p.text))!;
    expect(mention.mentions[0]).toMatch(/\.example\.test$/);
    expect(archive.posts.some((p) => p.urls.length > 0 && p.kind !== "repost")).toBe(true);
    expect(archive.posts.some((p) => p.has_media)).toBe(true);
  });

  it("is sorted by time then id, and deterministic", () => {
    const keys = archive.posts.map((p) => p.created_at + p.id);
    expect(keys).toEqual([...keys].sort());
    expect(parseBlueskyExport(repoCar())).toEqual(archive);
  });

  it("works through the registry with a name → bytes map, and a raw buffer", async () => {
    const reg = new SourceRegistry([blueskySource]);
    const a = await reg.parse(new Map([["did_plc_x.car", repoCar()]]));
    expect(a.posts).toHaveLength(archive.posts.length);
    expect((await reg.parse(repoCar(), { sourceId: "bluesky" })).posts).toHaveLength(archive.posts.length);
    expect(reg.detectInput(new Map([["a/b/did.car", repoCar()]])).id).toBe("bluesky");
  });

  it("builds links: posts link, reposts do not", () => {
    const acc = { handle: "synthetic-user.example.test" };
    expect(blueskySource.links.itemUrl({ id: "3kaaaaaaaaaaa" }, acc)).toBe("https://bsky.app/profile/synthetic-user.example.test/post/3kaaaaaaaaaaa");
    expect(blueskySource.links.itemUrl({ id: "3kaaaaaaaaaaa" }, { handle: expected.did })).toContain(`/profile/${expected.did}/post/`);
    expect(blueskySource.links.itemUrl({ id: "repost:3kaaaaaaaaaaa" }, acc)).toBeNull();
    expect(blueskySource.ids.isItemId("repost:3kaaaaaaaaaaa")).toBe(true);
  });

  it("offers an export and a manual cleanup guide, no API yet", () => {
    expect(blueskySource.cleanup.map((m) => m.kind)).toEqual(["export", "manual"]);
  });
});

describe("malformed exports are rejected with a CoreError", () => {
  const cases: Array<[string, string]> = [
    ["empty.car", "archive_unrecognized"],
    ["truncated-header.car", "archive_unrecognized"],
    ["truncated-block.car", "archive_invalid"],
    ["huge-varint.car", "archive_unrecognized"],
    ["header-too-large.car", "archive_unrecognized"],
    ["not-a-car.car", "archive_unrecognized"],
    ["bad-version.car", "archive_invalid"],
    ["no-roots.car", "archive_invalid"],
    ["two-roots.car", "archive_invalid"],
    ["root-block-missing.car", "archive_invalid"],
    ["missing-record.car", "archive_invalid"],
    ["missing-mst-node.car", "archive_invalid"],
    ["mst-cycle.car", "archive_invalid"],
    ["deep-nesting.car", "archive_invalid"],
    ["bad-utf8.car", "archive_invalid"],
    ["indefinite-length.car", "archive_invalid"],
    ["duplicate-keys.car", "archive_invalid"],
    ["huge-length.car", "archive_invalid"],
  ];
  for (const [name, code] of cases) {
    it(`${name} → ${code}`, () => {
      let err: unknown;
      try {
        parseBlueskyExport(edgeCar(name));
      } catch (e) {
        err = e;
      }
      expect(err).toBeInstanceOf(CoreError);
      expect((err as CoreError).code).toBe(code);
    });
  }

  it("rejects a huge varint and an oversized header from the CAR reader itself", () => {
    expect(() => readCar(edgeCar("huge-varint.car"))).toThrow(CoreError);
    expect(() => readCar(edgeCar("header-too-large.car"))).toThrow(CoreError);
    expect(() => readCar(edgeCar("empty.car"))).toThrow(CoreError);
  });

  it("enforces the size limit", () => {
    expect(() => parseBlueskyExport(repoCar(), { maxUnpackedBytes: 1000 })).toThrowError(expect.objectContaining({ code: "archive_too_large" }));
  });

  it("every prefix of a valid file is rejected or parses cleanly, never crashes", () => {
    const full = edgeCar("tiny-valid.car");
    for (let n = 0; n < full.length; n += 7) {
      try {
        parseBlueskyExport(full.subarray(0, n));
      } catch (e) {
        expect(e).toBeInstanceOf(CoreError);
      }
    }
  });
});

describe("odd records and prototype pollution", () => {
  it("bad date / missing text: the record is skipped with a warning (and an empty repo is an error)", () => {
    for (const name of ["bad-created-at.car", "missing-text.car"]) {
      let err: unknown;
      try {
        parseBlueskyExport(edgeCar(name));
      } catch (e) {
        err = e;
      }
      expect((err as CoreError).code).toBe("archive_no_tweets");
    }
  });

  it("keeps __proto__ and constructor keys as plain data and pollutes nothing", () => {
    const a = parseBlueskyExport(edgeCar("proto-keys.car"));
    expect(a.posts[0]!.text).toBe("pollution test");
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(Object.prototype, "polluted")).toBe(false);
    const decoded = decodeCbor(new Uint8Array([0xa1, 0x69, ...new TextEncoder().encode("__proto__"), 0xa1, 0x61, 0x61, 0xf5])) as Record<string, unknown>;
    expect(Object.getPrototypeOf(decoded)).toBeNull();
    expect(Object.keys(decoded)).toEqual(["__proto__"]);
    expect(({} as Record<string, unknown>).a).toBeUndefined();
  });

  it("tiny valid file parses", () => {
    const a = parseBlueskyExport(edgeCar("tiny-valid.car"));
    expect(a.posts.map((p) => p.text)).toEqual(["hello مرحبا ana 7abibi"]);
    expect(a.account?.name).toBe("Tiny");
  });

  it("carBytes picks the one .car and refuses several", () => {
    const b = repoCar();
    expect(carBytes(new Map<string, string | Uint8Array>([["a.CAR", b], ["notes.txt", "x"]]))).toBe(b);
    expect(() => carBytes(new Map([["a.car", b], ["b.car", b]]))).toThrow(CoreError);
    expect(() => carBytes({ "a.txt": "x" })).toThrow(CoreError);
  });

  it("parses dates strictly", () => {
    expect(parseCreatedAt("2024-03-05T10:15:30.123Z")).toBe("2024-03-05T10:15:30Z");
    expect(parseCreatedAt("2024-03-05T12:15:30+02:00")).toBe("2024-03-05T10:15:30Z");
    for (const bad of ["yesterday", "2024-02-30T00:00:00Z", "2024-13-01T00:00:00Z", "2024-03-05", "2024-03-05T25:00:00Z", 5, null]) {
      expect(parseCreatedAt(bad)).toBeNull();
    }
  });
});
