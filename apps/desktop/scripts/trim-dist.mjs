// Vite copies the ONNX Runtime wasm that transformers.js names as its default into dist/assets, but the app
// always loads it from /ort/ (wasmPaths), so the hashed copy is dead weight (27 MB). Remove it.
import { readdirSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const assets = resolve(dirname(fileURLToPath(import.meta.url)), "../dist/assets");
for (const file of readdirSync(assets)) {
  if (/^ort-wasm-.*\.wasm$/.test(file)) {
    rmSync(join(assets, file));
    console.log("removed", file);
  }
}
