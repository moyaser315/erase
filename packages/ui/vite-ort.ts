import { createReadStream, existsSync } from "node:fs";
import { join } from "node:path";
import type { Plugin } from "vite";

/**
 * Dev server only: serves ONNX Runtime's files under `/ort/` from the public folder as they are.
 * transformers.js loads `/ort/*.mjs` with a dynamic `import()`. The dev server rewrites that to `?import` and then
 * refuses it, because files in `public/` may not be imported as source. This answers those requests first.
 * Builds copy `public/` unchanged, so they don't need it.
 */
export function serveOrtFiles(): Plugin {
  return {
    name: "erase-ort-files",
    apply: "serve",
    configureServer(server) {
      const dir = join(server.config.publicDir, "ort");
      server.middlewares.use((req, res, next) => {
        const path = (req.url ?? "").split("?")[0] ?? "";
        // One file name, no folders: nothing outside public/ort can be reached.
        const match = /^\/ort\/([\w.-]+)\.(mjs|wasm)$/.exec(path);
        const file = match ? join(dir, `${match[1]}.${match[2]}`) : null;
        if (!match || !file || !existsSync(file)) return next();
        // The server's own headers too: the runtime starts its threads as workers from this .mjs, and a worker is
        // only cross-origin isolated (so it can share memory) when its script carries the COOP/COEP headers.
        for (const [name, value] of Object.entries(server.config.server.headers ?? {})) {
          if (value !== undefined) res.setHeader(name, value);
        }
        res.setHeader("Content-Type", match[2] === "wasm" ? "application/wasm" : "text/javascript");
        res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
        createReadStream(file).pipe(res);
      });
    },
  };
}
