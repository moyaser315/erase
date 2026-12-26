// A strict DAG-CBOR decoder for untrusted input (https://atproto.com/specs/data-model).
// Accepts: unsigned/negative integers within 2^53, byte strings, UTF-8 text, arrays, maps with text keys,
// booleans, null, 64-bit floats and tag 42 (CID links). Rejects indefinite lengths, other tags, undefined,
// duplicate keys, invalid UTF-8, trailing bytes, nesting beyond MAX_DEPTH, and any length larger than the
// bytes that are left (so a tiny input can never ask for a huge allocation).
import { CoreError } from "@erase/core";

export const MAX_DEPTH = 32;

/** A link to another block. `key` is the CID's bytes as lowercase hex. */
export class CidLink {
  readonly bytes: Uint8Array;
  readonly key: string;
  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
    this.key = toHex(bytes);
  }
}

export type Cbor = null | boolean | number | string | Uint8Array | CidLink | Cbor[] | { [key: string]: Cbor };

const HEX = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, "0"));
export function toHex(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += HEX[b];
  return s;
}

const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function bad(what: string): never {
  throw new CoreError("archive_invalid", `a record is not valid DAG-CBOR: ${what}`);
}

class Reader {
  pos = 0;
  readonly buf: Uint8Array;
  constructor(buf: Uint8Array) {
    this.buf = buf;
  }

  byte(): number {
    if (this.pos >= this.buf.length) bad("it ends too early");
    return this.buf[this.pos++]!;
  }

  /** The argument of an initial byte (additional info `ai`). */
  arg(ai: number): number {
    if (ai < 24) return ai;
    const n = ai === 24 ? 1 : ai === 25 ? 2 : ai === 26 ? 4 : ai === 27 ? 8 : 0;
    if (n === 0) bad("it uses an indefinite or reserved length");
    if (this.pos + n > this.buf.length) bad("it ends too early");
    let hi = 0;
    let v = 0;
    for (let i = 0; i < n; i++) {
      const b = this.buf[this.pos++]!;
      if (n === 8 && i < 4) hi = hi * 256 + b;
      else v = v * 256 + b;
    }
    if (n === 8) {
      if (hi >= 0x200000) bad("it has a number beyond 2^53");
      return hi * 4294967296 + v;
    }
    return v;
  }

  take(n: number): Uint8Array {
    if (n > this.buf.length - this.pos) bad("a length is larger than the data");
    const out = this.buf.subarray(this.pos, this.pos + n);
    this.pos += n;
    return out;
  }

  value(depth: number): Cbor {
    if (depth > MAX_DEPTH) bad("it is nested too deeply");
    const ib = this.byte();
    const major = ib >> 5;
    const ai = ib & 31;
    switch (major) {
      case 0:
        return this.arg(ai);
      case 1:
        return -1 - this.arg(ai);
      case 2:
        return this.take(this.arg(ai)).slice();
      case 3: {
        const bytes = this.take(this.arg(ai));
        try {
          return utf8.decode(bytes);
        } catch {
          return bad("a text value is not valid UTF-8");
        }
      }
      case 4: {
        const n = this.arg(ai);
        if (n > this.buf.length - this.pos) bad("a list is longer than the data");
        const out: Cbor[] = [];
        for (let i = 0; i < n; i++) out.push(this.value(depth + 1));
        return out;
      }
      case 5: {
        const n = this.arg(ai);
        if (n > this.buf.length - this.pos) bad("a map is longer than the data");
        // No prototype: a key like "__proto__" or "constructor" is only data.
        const out = Object.create(null) as { [key: string]: Cbor };
        for (let i = 0; i < n; i++) {
          const k = this.value(depth + 1);
          if (typeof k !== "string") bad("a map has a key that is not text");
          if (Object.hasOwn(out, k)) bad("a map repeats a key");
          out[k] = this.value(depth + 1);
        }
        return out;
      }
      case 6: {
        if (this.arg(ai) !== 42) bad("it uses a tag other than a link");
        const inner = this.value(depth + 1);
        if (!(inner instanceof Uint8Array) || inner.length < 2 || inner[0] !== 0) bad("a link is malformed");
        return new CidLink(inner.subarray(1));
      }
      default: {
        if (ai === 20) return false;
        if (ai === 21) return true;
        if (ai === 22) return null;
        if (ai === 27) {
          if (this.pos + 8 > this.buf.length) bad("it ends too early");
          const f = new DataView(this.buf.buffer, this.buf.byteOffset + this.pos, 8).getFloat64(0);
          this.pos += 8;
          if (!Number.isFinite(f)) bad("it has a number that is not finite");
          return f;
        }
        return bad("it has a value type that is not allowed");
      }
    }
  }
}

/** Decode one DAG-CBOR value that fills `bytes` exactly. Throws `archive_invalid` on anything else. */
export function decodeCbor(bytes: Uint8Array): Cbor {
  const r = new Reader(bytes);
  const v = r.value(0);
  if (r.pos !== bytes.length) bad("it has extra bytes after the value");
  return v;
}

export type CborMap = { [key: string]: Cbor };
export function isMap(v: unknown): v is CborMap {
  return v !== null && typeof v === "object" && !Array.isArray(v) && !(v instanceof Uint8Array) && !(v instanceof CidLink);
}
