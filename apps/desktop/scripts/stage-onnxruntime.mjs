// Copies the native ONNX Runtime files the helper reads posts with into src-tauri/binaries/onnxruntime/, which
// tauri.conf.json ships as the app resource folder `onnxruntime/` (the helper loads them from there). On macOS they
// are signed: with APPLE_SIGNING_IDENTITY when set (release, with the secure timestamp notarization needs), ad hoc
// otherwise. A target onnxruntime-node has no files for (Intel macOS) ships a placeholder: the helper then fails to
// load the runtime and the app reads posts in-page, as before.
//   node scripts/stage-onnxruntime.mjs [--target <triple>]   (or ERASE_TARGET=<triple>)
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../../..");
const target = path.join(repo, "apps/desktop/src-tauri/binaries/onnxruntime");

const args = process.argv.slice(2);
const at = args.indexOf("--target");
const triple = at >= 0 ? args[at + 1] : process.env.ERASE_TARGET || undefined; // ERASE_TARGET: set by build-desktop.mjs
const fromTriple = (t) => {
  const arch = t.startsWith("aarch64") ? "arm64" : t.startsWith("x86_64") ? "x64" : null;
  const os = t.includes("apple-darwin") ? "darwin" : t.includes("windows") ? "win32" : t.includes("linux") ? "linux" : null;
  if (arch === null || os === null) throw new Error(`unsupported target ${t}`);
  return { os, arch };
};
const { os, arch } = triple ? fromTriple(triple) : { os: process.platform, arch: process.arch };

const require = createRequire(path.join(repo, "packages/deleter-browser/package.json"));
const pkg = path.dirname(require.resolve("onnxruntime-node/package.json"));
const source = path.join(pkg, "bin/napi-v6", os, arch);
if (!existsSync(source)) {
  rmSync(target, { recursive: true, force: true });
  mkdirSync(target, { recursive: true });
  writeFileSync(path.join(target, "NONE.txt"), `onnxruntime-node has no native files for ${os}/${arch}: posts are read in-page.\n`);
  console.warn(`onnxruntime: no native files for ${os}/${arch}; this build reads posts in-page`);
  process.exit(0);
}

// macOS: the binding loads @rpath/libonnxruntime.1.dylib (the versioned copy is the same file, so it is left out).
const files = readdirSync(source).filter((f) => !(os === "darwin" && /^libonnxruntime\.\d+\.\d+\.\d+\.dylib$/.test(f)));
rmSync(target, { recursive: true, force: true });
mkdirSync(target, { recursive: true });
for (const file of files) copyFileSync(path.join(source, file), path.join(target, file));

if (os === "darwin" && process.platform === "darwin") {
  const identity = process.env.APPLE_SIGNING_IDENTITY || "-";
  const timestamp = identity === "-" ? "--timestamp=none" : "--timestamp";
  for (const file of files) execFileSync("codesign", ["-s", identity, "--force", "--options", "runtime", timestamp, path.join(target, file)], { stdio: "inherit" });
}
console.log(`onnxruntime (${os}/${arch}): ${files.join(", ")}`);
