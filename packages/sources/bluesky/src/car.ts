// CAR v1 reader (https://ipld.io/specs/transport/car/carv1/, as used by https://atproto.com/specs/repository).
// Hashes are not verified: the file is the user's own export, read only to show their posts; nothing is trusted
// for any decision other than what to display.
import { CoreError } from "@erase/core";
import { CidLink, decodeCbor, isMap, toHex } from "./cbor.ts";
import { readVarint } from "./varint.ts";

export interface CarLimits {
  /** Largest header, in bytes. */
  maxHeaderBytes: number;
  /** Largest block, in bytes. */
  maxBlockBytes: number;
  maxBlocks: number;
}

export const DEFAULT_CAR_LIMITS: CarLimits = { maxHeaderBytes: 64 * 1024, maxBlockBytes: 8 * 1024 * 1024, maxBlocks: 5_000_000 };

export interface Car {
  /** Root CIDs as hex keys. */
  roots: string[];
  /** Blocks by CID hex key. The first copy of a duplicate wins. */
  blocks: Map<string, Uint8Array>;
}

function bad(what: string): never {
  throw new CoreError("archive_invalid", `the file is not a readable repository export: ${what}`);
}

/** Reads a CID (v0 or v1) at `pos` and returns its length, without keeping it. */
export function cidLength(buf: Uint8Array, pos: number): number {
  if (buf[pos] === 0x12 && buf[pos + 1] === 0x20) {
    if (pos + 34 > buf.length) bad("a block id is cut off");
    return 34;
  }
  let p = pos;
  const version = readVarint(buf, p);
  if (version.value !== 1) bad("a block id has an unknown version");
  p = readVarint(buf, version.next).next; // codec
  const code = readVarint(buf, p);
  const len = readVarint(buf, code.next);
  if (len.value > 64) bad("a block id has a hash that is too long");
  const end = len.next + len.value;
  if (end > buf.length) bad("a block id is cut off");
  return end - pos;
}

/** Magic check on the first bytes: header length, then a CBOR map with `roots` and `version`. */
export function looksLikeCar(bytes: Uint8Array): boolean {
  if (bytes.length < 12) return false;
  try {
    const { value, next } = readVarint(bytes, 0);
    if (value < 10 || value > 64 * 1024 || next + value > bytes.length) return false;
    return bytes[next] === 0xa2 && bytes[next + 1] === 0x65 && bytes[next + 2] === 0x72 /* "r" of roots */;
  } catch {
    return false;
  }
}

export function readCar(bytes: Uint8Array, limits: CarLimits = DEFAULT_CAR_LIMITS): Car {
  if (bytes.length === 0) bad("it is empty");
  const h = readVarint(bytes, 0);
  if (h.value === 0 || h.value > limits.maxHeaderBytes) bad("the header has an unexpected size");
  if (h.next + h.value > bytes.length) bad("the header is cut off");
  const header = decodeCbor(bytes.subarray(h.next, h.next + h.value));
  if (!isMap(header) || header.version !== 1) bad("it is not CAR version 1");
  const roots = header.roots;
  if (!Array.isArray(roots) || roots.length === 0) bad("it has no root");
  const rootKeys = roots.map((r) => {
    if (!(r instanceof CidLink)) bad("a root is not a block id");
    return r.key;
  });

  const blocks = new Map<string, Uint8Array>();
  let pos = h.next + h.value;
  while (pos < bytes.length) {
    const sec = readVarint(bytes, pos);
    if (sec.value === 0) bad("a block is empty");
    if (sec.value > limits.maxBlockBytes) bad("a block is larger than allowed");
    const end = sec.next + sec.value;
    if (end > bytes.length) bad("the last block is cut off");
    const cidLen = cidLength(bytes, sec.next);
    if (cidLen > sec.value) bad("a block id is longer than its block");
    const key = toHex(bytes.subarray(sec.next, sec.next + cidLen));
    if (!blocks.has(key)) {
      if (blocks.size >= limits.maxBlocks) throw new CoreError("archive_too_large", "the repository has more blocks than allowed");
      blocks.set(key, bytes.subarray(sec.next + cidLen, end));
    }
    pos = end;
  }
  return { roots: rootKeys, blocks };
}
