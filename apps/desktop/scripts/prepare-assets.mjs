// Copies the ONNX Runtime wasm files the app loads into public/ort (served from the app, never downloaded).
import { cpSync, existsSync, mkdirSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const target = resolve(here, process.argv[2] ?? "../public/ort");
const core = realpathSync(resolve(here, "../../../packages/core"));
const transformers = realpathSync(join(core, "node_modules/@huggingface/transformers"));
const ort = realpathSync(join(transformers, "..", "..", "onnxruntime-web"));
// What transformers.js 4 loads for device "wasm" (seen in the M0 worker spike): the threaded asyncify build.
// The WebGPU (jsep), JSPI and plain builds are not shipped.
const WANTED = ["ort-wasm-simd-threaded.asyncify.mjs", "ort-wasm-simd-threaded.asyncify.wasm"];
rmSync(target, { recursive: true, force: true });
mkdirSync(target, { recursive: true });
for (const file of WANTED) {
  const from = join(ort, "dist", file);
  if (!existsSync(from)) throw new Error(`missing ${from}: onnxruntime-web changed its files, update WANTED`);
  cpSync(from, join(target, file));
}
console.log("ort files:", readdirSync(target).join(", "));
