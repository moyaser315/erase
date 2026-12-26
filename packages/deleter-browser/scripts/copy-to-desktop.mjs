// Copies the built executable to where Tauri's externalBin looks for it: apps/desktop/src-tauri/binaries/.
import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const triple = execFileSync("node", [path.join(root, "scripts/triple.mjs")]).toString().trim();
const name = `deleter-browser-${triple}`;
const dest = path.resolve(root, "../../apps/desktop/src-tauri/binaries");
mkdirSync(dest, { recursive: true });
readFileSync(path.join(root, "dist", name)); // fails loudly if it was not built
copyFileSync(path.join(root, "dist", name), path.join(dest, name));
console.log(`copied ${name} to ${dest}`);
