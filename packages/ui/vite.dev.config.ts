import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

// Dev entry: the whole UI in a normal browser with `memoryPlatform` and a bundled synthetic archive.
// The Vite dev server breaks ONNX Runtime's dynamic imports, so analysis in dev needs `pnpm -F @erase/ui build:dev`;
// screens that only need the project, store and fixtures work with the dev server.
const isolation = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
};

export default defineConfig({
  root: fileURLToPath(new URL("./dev", import.meta.url)),
  publicDir: fileURLToPath(new URL("./public", import.meta.url)),
  plugins: [react(), tailwindcss()],
  worker: { format: "es" },
  clearScreen: false,
  server: {
    port: 5180,
    strictPort: true,
    headers: isolation,
    fs: { allow: [fileURLToPath(new URL("../..", import.meta.url))] },
  },
  preview: { port: 5180, strictPort: true, headers: isolation },
  build: { outDir: fileURLToPath(new URL("./dist-dev", import.meta.url)), emptyOutDir: true, target: "es2022" },
  optimizeDeps: { exclude: ["@huggingface/transformers", "onnxruntime-web"] },
});
