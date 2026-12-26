// Bundles src/main.ts + playwright-core into one CommonJS file (needed for Node SEA).
// playwright-core reads browsers.json / package.json / webp_codec.wasm from disk at runtime (relative to __dirname),
// which does not exist inside a single binary, so we inline them. Its browser download forks a script from disk, so we
// run that download in-process instead. Every patch fails loudly if a Playwright upgrade moves its target.
import { build } from "esbuild";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const pwRoot = path.dirname(require.resolve("playwright-core/package.json"));
const browsersJson = JSON.stringify(JSON.parse(readFileSync(path.join(pwRoot, "browsers.json"), "utf8")));
const pkgJson = JSON.stringify({ name: "playwright-core", version: JSON.parse(readFileSync(path.join(pwRoot, "package.json"), "utf8")).version });
const wasmB64 = readFileSync(path.join(pwRoot, "lib/webp_codec.wasm")).toString("base64");

function patch(src, from, to) {
  if (!src.includes(from)) throw new Error("patch target not found (Playwright changed?): " + from);
  if (src.split(from).length !== 2) throw new Error("patch target is not unique: " + from);
  return src.replace(from, () => to);
}

const inlinePlaywrightAssets = {
  name: "inline-playwright-assets",
  setup(b) {
    b.onLoad({ filter: /playwright-core[\\/]lib[\\/]coreBundle\.js$/ }, (args) => {
      let s = readFileSync(args.path, "utf8");
      s = patch(s, 'registry = new Registry(require(import_path19.default.join(packageRoot, "browsers.json")));', `registry = new Registry(${browsersJson});`);
      s = patch(s, 'packageJSON = require(import_path8.default.join(packageRoot, "package.json"));', `packageJSON = ${pkgJson};`);
      s = patch(s, 'import_fs.default.readFileSync(import_path2.default.join(__dirname, "webp_codec.wasm"))', `Buffer.from(${JSON.stringify(wasmB64)}, "base64")`);
      // The download runs in this process (a forked helper script does not exist inside a single executable) and
      // reports its progress to the sidecar.
      s = patch(
        s,
        'function downloadBrowserWithProgressBarOutOfProcess(title, browserDirectory, url3, zipPath, executablePath, socketTimeout) {\n  const cp = childProcess3.fork(libPath("entry", "oopBrowserDownload.js"));',
        'function downloadBrowserWithProgressBarOutOfProcess(title, browserDirectory, url3, zipPath, executablePath, socketTimeout) {\n  return __eraseDownloadInProcess(title, browserDirectory, url3, zipPath, executablePath, socketTimeout);\n  const cp = childProcess3.fork(libPath("entry", "oopBrowserDownload.js"));',
      );
      s = patch(
        s,
        "function runOopDownloadBrowserMain() {",
        `async function __eraseDownloadInProcess(title, browserDirectory, url3, zipPath, executablePath, socketTimeout) {
  try {
    await main({ title, browserDirectory, url: url3, zipPath, executablePath, socketTimeout, userAgent: getUserAgent() });
  } catch (error) {
    return { error };
  }
  if (!import_fs16.default.existsSync(browserDirectoryToMarkerFilePath(browserDirectory))) return { error: new Error("Download failure, the install marker is missing") };
  return { error: null };
}
function runOopDownloadBrowserMain() {`,
      );
      s = patch(s, 'process.send?.({ method: "progress", params: { done, total } });', 'globalThis.__eraseDownloadProgress?.(done, total);\n  process.send?.({ method: "progress", params: { done, total } });');
      return { contents: s, loader: "js" };
    });
  },
};

// The native model runtime (src/embed.ts). Its native files cannot live inside a single executable: they ship next
// to the app and load at run time through two hooks the sidecar sets once it knows their folder. sharp (images) is
// never used for text and is left out.
const nativeModelRuntime = {
  name: "native-model-runtime",
  setup(b) {
    b.onResolve({ filter: /^sharp$/ }, () => ({ path: "sharp", namespace: "erase-stub" }));
    b.onLoad({ filter: /.*/, namespace: "erase-stub" }, () => ({ contents: "module.exports = {};", loader: "js" }));
    b.onLoad({ filter: /onnxruntime-node[\\/]dist[\\/]binding\.js$/ }, (args) => {
      const s = readFileSync(args.path, "utf8");
      return {
        contents: patch(s, "require(`../bin/napi-v6/${process.platform}/${process.arch}/onnxruntime_binding.node`)", "globalThis.__eraseOrtBinding()"),
        loader: "js",
      };
    });
    b.onLoad({ filter: /@huggingface[\\/]transformers[\\/]dist[\\/]transformers\.node\.[cm]js$/ }, (args) => {
      const s = readFileSync(args.path, "utf8");
      return { contents: patch(s, 'var onnx_node_default = requireFromHere("onnxruntime-node");', "var onnx_node_default = globalThis.__eraseOnnxNode();"), loader: "js" };
    });
  },
};

await build({
  entryPoints: [path.join(root, "src/main.ts")],
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  outfile: path.join(root, "dist/bundle.cjs"),
  plugins: [inlinePlaywrightAssets, nativeModelRuntime],
  define: { __ERASE_BUNDLED__: "true" },
  external: ["electron", "chromium-bidi/*"],
  logLevel: "info",
});
