import { describe, expect, it } from "vitest";
import { fakeZip } from "./onboarding-test-utils.tsx";
import { listZipNames, looksLikePhotos } from "./zip-names.ts";

describe("zip names", () => {
  it("lists the names in a zip, including Arabic ones", () => {
    expect(listZipNames(fakeZip(["data/tweets.js", "صور/صورة.jpg"]))).toEqual(["data/tweets.js", "صور/صورة.jpg"]);
  });

  it("returns nothing for bytes that are not a zip", () => {
    expect(listZipNames(new Uint8Array([1, 2, 3]))).toEqual([]);
    expect(listZipNames(new TextEncoder().encode("hello world, not a zip at all, sorry"))).toEqual([]);
  });

  it("recognizes a zip of photos but not an archive that holds media", () => {
    expect(looksLikePhotos(["IMG_1.jpg", "IMG_2.HEIC", "trip/IMG_3.png", "notes.txt"])).toBe(true);
    expect(looksLikePhotos(["data/tweets.js", "data/account.js", "assets/img1.jpg", "assets/img2.jpg", "assets/img3.jpg"])).toBe(false);
    expect(looksLikePhotos(["report.pdf", "invoice.docx"])).toBe(false);
    expect(looksLikePhotos([])).toBe(false);
  });
});
