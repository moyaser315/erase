// The sources core tests read archives with. Core's own code knows none; tests bring X in as a fixture source
// by relative path (a package dependency would make a cycle between the two packages).
import { xSource } from "../../sources/x/src/index.ts";
import { SourceRegistry } from "../src/sources/registry.ts";

export { parseArchive } from "../../sources/x/src/index.ts";
export const testSources = new SourceRegistry([xSource]);
