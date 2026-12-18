import { SourceRegistry } from "@erase/core";
import { xSource } from "@erase/source-x";

/**
 * The sources the engine can read (workers, import). Adding a platform: add its package to this list and a
 * descriptor to `registry.ts`; nothing else in the app changes.
 */
export const sourceRegistry = new SourceRegistry([xSource]);
