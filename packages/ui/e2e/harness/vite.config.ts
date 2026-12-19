import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

// The e2e harness: the whole app on the in-memory platform with a worker that can reach the network through the host
// proxy (for the fake AI), a fake sign-in listener, and a platform that persists across reloads. Only used by the e2e suite.
export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  plugins: [react(), tailwindcss()],
  worker: { format: "es" },
  clearScreen: false,
  server: {
    port: Number(process.env.E2E_HARNESS_PORT ?? 5196),
    strictPort: true,
    fs: { allow: [fileURLToPath(new URL("../../../..", import.meta.url))] },
  },
  optimizeDeps: { exclude: ["@huggingface/transformers", "onnxruntime-web"] },
});
