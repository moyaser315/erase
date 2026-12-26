// --sidecar-only stops after step 3 (CI builds the sidecar first, without signing secrets in the environment).
// One command for a working desktop build: pnpm build:desktop [--debug] [--target <triple>] [-- <extra tauri args>]
//   1. builds the browser-deletion sidecar (Node single executable) unless its inputs are unchanged,
//   2. strips it on macOS (154 MB -> 117 MB) and re-signs it with its entitlements,
//   3. puts it at src-tauri/binaries/deleter-browser-<target-triple>,
//   4. runs `tauri build`.
// Set NODE_OFFICIAL=/path/to/node (official nodejs.org build, >= 25.5) if `node` on PATH cannot build a SEA (Homebrew's cannot).
import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const sidecar = path.join(repo, "packages/deleter-browser");
const binaries = path.join(repo, "apps/desktop/src-tauri/binaries");

// pnpm passes a literal "--" through (pnpm build:desktop -- --bundles app); it is not a tauri argument.
const args = process.argv.slice(2).filter((a) => a !== "--");
const debug = args.includes("--debug");
const sidecarOnly = args.includes("--sidecar-only");
const forwarded = args.filter((a) => a !== "--debug" && a !== "--sidecar-only");
const targetAt = forwarded.indexOf("--target");
const requestedTarget = targetAt >= 0 ? forwarded[targetAt + 1] : undefined;

const hostTriple = (() => {
  let out;
  try {
    out = execFileSync("rustc", ["-vV"], { encoding: "utf8" });
  } catch {
    console.error("Rust is not on your PATH. Install it from https://rustup.rs, or add ~/.cargo/bin to PATH, then run this again.");
    process.exit(1);
  }
  const m = /^host: (.+)$/m.exec(out);
  if (!m) throw new Error("could not read the host triple from `rustc -vV`");
  return m[1].trim();
})();
const triple = requestedTarget ?? hostTriple;
if (requestedTarget === "universal-apple-darwin") throw new Error("a Node single executable cannot be made universal: build aarch64-apple-darwin and x86_64-apple-darwin separately");
if (requestedTarget && requestedTarget !== hostTriple) throw new Error(`the sidecar is built natively: run this on a ${requestedTarget} machine (host is ${hostTriple})`);
const isMac = triple.endsWith("apple-darwin");
const exe = triple.includes("windows") ? ".exe" : "";
const name = `deleter-browser-${triple}${exe}`;
const staged = path.join(binaries, name);
const stamp = path.join(binaries, `.${name}.hash`);

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

function inputHash() {
  const h = createHash("sha256");
  const files = [...walk(path.join(sidecar, "src")), ...walk(path.join(sidecar, "scripts")), path.join(sidecar, "entitlements.plist"), path.join(sidecar, "package.json")];
  // The helper bundles the core's model code for native reading.
  files.push(...walk(path.join(repo, "packages/core/src")));
  for (const f of files) h.update(path.relative(sidecar, f)).update(readFileSync(f));
  h.update(readFileSync(path.join(repo, "pnpm-lock.yaml"))); // dependency versions (playwright-core) change the bundle
  h.update(process.env.NODE_OFFICIAL ? execFileSync(process.env.NODE_OFFICIAL, ["-v"], { encoding: "utf8" }) : process.version);
  return h.digest("hex");
}

function run(cmd, cmdArgs, opts = {}) {
  console.log(`$ ${cmd} ${cmdArgs.join(" ")}`);
  const r = spawnSync(cmd, cmdArgs, { stdio: "inherit", cwd: repo, ...opts });
  if (r.status !== 0) throw new Error(`${cmd} ${cmdArgs[0] ?? ""} failed (${r.status})`);
}

const hash = inputHash();
if (existsSync(staged) && existsSync(stamp) && readFileSync(stamp, "utf8").trim() === hash) {
  console.log(`sidecar unchanged: reusing ${path.relative(repo, staged)} (${(statSync(staged).size / 1e6).toFixed(0)} MB)`);
} else {
  run("pnpm", ["-F", "@erase/deleter-browser", "build:sea"]);
  const built = path.join(sidecar, "dist", name);
  mkdirSync(binaries, { recursive: true });
  copyFileSync(built, staged);
  if (isMac) {
    // `strip -x` only drops local symbols; the embedded app blob is untouched. Stripping breaks the signature, so sign again.
    run("strip", ["-x", staged]);
    run("codesign", ["-s", "-", "--force", "--options", "runtime", "--entitlements", path.join(sidecar, "entitlements.plist"), staged]);
  }
  writeFileSync(stamp, hash + "\n");
  console.log(`sidecar staged: ${path.relative(repo, staged)} (${(statSync(staged).size / 1e6).toFixed(0)} MB)`);
}

if (sidecarOnly) process.exit(0);
// The app build stages the native model runtime (scripts/stage-onnxruntime.mjs) for this same target.
run("pnpm", ["-F", "@erase/desktop", "tauri", "build", ...(debug ? ["--debug"] : []), ...forwarded], { env: { ...process.env, ERASE_TARGET: triple } });
