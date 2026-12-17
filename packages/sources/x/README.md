# @erase/source-x

Everything specific to X (Twitter), behind `SourceDefinition` from `@erase/core`:

| File | What it does |
|---|---|
| `src/archive.ts` | Reads an X archive (zip or folder) into normalized posts |
| `src/ids.ts` | `isXId`, `isXHandle`, `parseXDate`, `postUrl` |
| `src/export.ts`, `src/export-formats.ts` | Filtered archive and backup in X's own format |
| `src/cleanup/` | OAuth, API client, prices and limits, the API deletion backend and runner |
| `src/guide.ts`, `src/origins.ts` | Export instructions, allowed hosts and origins |
| `src/source.ts` | `xSource`: puts it all together |

```
pnpm -F @erase/source-x test
pnpm -F @erase/source-x typecheck
```

## How to add a source

1. Copy `packages/sources/_template/` to `packages/sources/<id>/` and rename the package to `@erase/source-<id>`.
2. Write the importer: `detect(paths)` looks at file names only, `parse(input, limits)` returns a `SourceArchive`
   (`sourceId`, `account {id, handle, name?}`, normalized `posts`, `likes`, `deleted`, `warnings`). Check input
   limits and throw `CoreError("archive_invalid" | "archive_too_large")`; never copy emails or other private fields.
3. Fill in `ids`, `links` (only build links from validated ids and handles), `kinds`, `hosts` and the `guide`.
4. Add cleanup methods (`api`, `browser`, `export` or `manual`). Each automated one gives `plan()` (dry run),
   `estimate()` and a backend or runner that uses core's generic engine (`DeletionRunner`, `ApiPacer`, `DeletionQueue`).
   Rules for every method: dry run by default, typed confirmation, published rate limits, settings may only lower them.
5. Add `exports` if the platform has its own archive format to write back.
6. Add synthetic fixtures (never a real export) and tests with Arabic, Arabizi and mixed text.
7. Register it: add the package to `packages/ui` dependencies, to `sourceRegistry` in
   `packages/ui/src/sources/engine.ts`, and a UI descriptor in `packages/ui/src/sources/registry.ts` (icon, accent).
   Add its hosts to the desktop allowlist (`apps/desktop` capability) and to the network rules in `README.md`.

Skeleton:

```ts
import type { SourceDefinition } from "@erase/core";

export const mySource: SourceDefinition = {
  id: "mysource",
  name: "My Source",
  hosts: ["mysource.example"],
  importer: { detect, parse, guide },
  ids: { isItemId, isHandle },
  links: { itemUrl, profileUrl },
  kinds: { post: "post", reply: "reply", repost: "share" },
  cleanup: [],
  exports: [],
};
```
