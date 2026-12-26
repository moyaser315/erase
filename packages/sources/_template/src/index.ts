// Skeleton of a source. Copy this folder to packages/sources/<id>/, rename the package, replace `template` and
// every TODO. Nothing here is registered or built until you add the package to the workspace and the registries.
import type { ArchiveInput, SourceArchive, SourceDefinition } from "@erase/core";

/** TODO: the export's file names that identify this platform (read file names only, never contents). */
function detect(paths: readonly string[]): boolean {
  return paths.some((p) => p.endsWith("TODO-marker-file.json"));
}

/** TODO: parse the export into normalized posts (see the Post shape in @erase/core). Throw CoreError("archive_invalid") on bad input. */
function parse(_input: ArchiveInput): SourceArchive {
  return { sourceId: "template", account: null, posts: [], likes: [], deleted: [], warnings: [] };
}

export const templateSource: SourceDefinition = {
  id: "template",
  name: "Template",
  hosts: ["template.example"],
  importer: {
    detect,
    parse,
    guide: {
      title: "Download your Template data",
      url: null,
      steps: ["TODO: the steps to request the export, in plain words."],
      waitTime: "TODO",
      fileHint: "TODO",
    },
  },
  ids: {
    isItemId: (id) => typeof id === "string" && id.length > 0,
    isHandle: (handle) => typeof handle === "string" && handle.length > 0,
  },
  links: {
    itemUrl: () => null,
    profileUrl: () => null,
  },
  kinds: { post: "post", reply: "reply", repost: "share" },
  cleanup: [],
  exports: [],
};
