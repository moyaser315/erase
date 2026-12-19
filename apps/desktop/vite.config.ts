import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";
import { serveOrtFiles } from "@erase/ui/vite";

// Threaded WASM (about 7x faster embedding) needs a cross-origin isolated page. The packaged app gets these
// headers from `app.security.headers` in tauri.conf.json; this config adds them to `vite` and `vite preview`.
const isolation = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
};
const host = process.env.TAURI_DEV_HOST;

export default defineConfig({
  plugins: [react(), tailwindcss(), serveOrtFiles()],
  worker: { format: "es" },
  clearScreen: false,
  build: { target: "es2022" },
  optimizeDeps: { exclude: ["@huggingface/transformers", "onnxruntime-web"] },
  server: {
    port: 1421,
    strictPort: true,
    host: host || false,
    headers: isolation,
    hmr: host ? { protocol: "ws", host, port: 1422 } : undefined,
    watch: { ignored: ["**/src-tauri/**"] },
  },
  preview: { port: 1421, strictPort: true, headers: isolation },
});
