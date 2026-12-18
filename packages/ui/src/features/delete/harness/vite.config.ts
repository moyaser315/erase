import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

// A page with only the delete section, a fake X API (in the page), a fake OAuth listener and a fake browser helper.
// Used by e2e/delete.spec.ts for screenshots; never part of the app.
export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  plugins: [react(), tailwindcss()],
  clearScreen: false,
  server: { port: 5192, strictPort: true, fs: { allow: [fileURLToPath(new URL("../../../../../..", import.meta.url))] } },
});
