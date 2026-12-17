import { CoreError } from "@erase/core";

/** An unsigned LEB128 varint (as used by CAR and CIDs), at most 8 bytes so the value is always a safe integer. */
export function readVarint(buf: Uint8Array, pos: number): { value: number; next: number } {
  let value = 0;
  let scale = 1;
  for (let i = 0; i < 8; i++) {
    const at = pos + i;
    if (at >= buf.length) throw new CoreError("archive_invalid", "the file ends in the middle of a number");
    const b = buf[at]!;
    value += (b & 0x7f) * scale;
    if ((b & 0x80) === 0) {
      // The shortest form only: a trailing zero byte would make two encodings of one number.
      if (i > 0 && b === 0) throw new CoreError("archive_invalid", "the file has a number written in a non-minimal way");
      return { value, next: at + 1 };
    }
    scale *= 128;
  }
  throw new CoreError("archive_invalid", "the file has a number that is too large");
}
