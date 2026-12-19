import { writeFileSync } from "node:fs";
import { join } from "node:path";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig, type Plugin } from "vite";
import { serveOrtFiles } from "@erase/ui/vite";
import { contentSecurityPolicy, headersFile, isolationHeaders } from "./src/csp.ts";

/** Adds the strict CSP meta tag (dev gets the relaxed one Vite needs) and writes `dist/_headers`. */
function csp(): Plugin {
  let dev = true;
  let outDir = "dist";
  return {
    name: "erase-csp",
    configResolved(config) {
      dev = config.command === "serve";
      outDir = join(config.root, config.build.outDir);
    },
    transformIndexHtml: {
      order: "pre",
      handler: (html) =>
        html.replace(
          /<!-- The Content-Security-Policy[^>]*-->/,
          `<meta http-equiv="Content-Security-Policy" content="${contentSecurityPolicy({ dev })}" />`,
        ),
    },
    closeBundle() {
      if (!dev) writeFileSync(join(outDir, "_headers"), headersFile());
    },
  };
}

// Cross-origin isolation (COOP/COEP) gives SharedArrayBuffer, which multi-threaded ONNX Runtime needs
// (about 12.5 s against 67-100 s single-threaded in the M0 spike). Static hosts get the same headers from dist/_headers.
export default defineConfig({
  plugins: [react(), tailwindcss(), csp(), serveOrtFiles()],
  worker: { format: "es" },
  clearScreen: false,
  build: { target: "es2022" },
  optimizeDeps: { exclude: ["@huggingface/transformers", "onnxruntime-web"] },
  server: { port: 5190, strictPort: true, headers: isolationHeaders({ dev: true }) },
  preview: { port: 5191, strictPort: true, headers: isolationHeaders() },
});
