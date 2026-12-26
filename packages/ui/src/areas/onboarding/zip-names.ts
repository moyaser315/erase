/** Lists the file names inside a zip from its central directory, without unpacking anything. Returns [] for anything that is not a readable zip. */
export function listZipNames(bytes: Uint8Array, limit = 100_000): string[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const min = Math.max(0, bytes.length - 22 - 0xffff);
  let end = -1;
  for (let i = bytes.length - 22; i >= min; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end === -1) return [];
  const count = view.getUint16(end + 10, true);
  let offset = view.getUint32(end + 16, true);
  const decoder = new TextDecoder();
  const names: string[] = [];
  for (let i = 0; i < Math.min(count, limit); i++) {
    if (offset + 46 > bytes.length || view.getUint32(offset, true) !== 0x02014b50) break;
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    if (offset + 46 + nameLength > bytes.length) break;
    names.push(decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLength)));
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return names;
}

const IMAGE_RE = /\.(jpe?g|png|gif|heic|heif|webp|bmp|tiff?|raw|cr2|nef)$/i;

/** True when a zip has no `data/` folder and is mostly pictures (a photo export, not a platform archive). */
export function looksLikePhotos(names: readonly string[]): boolean {
  const files = names.filter((name) => !name.endsWith("/"));
  if (files.length === 0) return false;
  if (files.some((name) => /(^|\/)data\//.test(name))) return false;
  return files.filter((name) => IMAGE_RE.test(name)).length / files.length >= 0.6;
}
