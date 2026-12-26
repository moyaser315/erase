import { unzipSync } from "fflate";
import { CoreError } from "../errors.ts";
import type { ArchiveInput } from "./types.ts";

/** Member names of a zip, or keys of a map or record: what `importer.detect` looks at. Inflates nothing. */
export function archivePaths(input: ArchiveInput, maxMembers = 100_000): string[] {
  if (input instanceof Uint8Array || input instanceof ArrayBuffer) {
    const names: string[] = [];
    try {
      unzipSync(input instanceof Uint8Array ? input : new Uint8Array(input), {
        filter: (f) => {
          if (names.length >= maxMembers) throw new CoreError("archive_too_large", "the archive's zip has more than allowed");
          names.push(f.name);
          return false;
        },
      });
    } catch (err) {
      if (err instanceof CoreError) throw err;
      throw new CoreError("archive_invalid", "the zip could not be read");
    }
    return names;
  }
  return input instanceof Map ? [...input.keys()] : Object.keys(input);
}
