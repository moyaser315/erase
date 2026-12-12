# @erase/core

The analysis core of erase.

## Tests

```sh
pnpm install
pnpm -F @erase/core test          # unit tests
pnpm -F @erase/core typecheck
pnpm -F @erase/core test:parity   # compares with fixtures/golden; skips when it's missing
ERASE_MODEL_TESTS=1 pnpm -F @erase/core test:parity   # also checks embeddings (downloads the model)
pnpm -F @erase/core bench         # clustering benchmark
```

## Embedding model in an app

`TransformersEmbedder` downloads `model_js` from Hugging Face at the commit pinned in `resources/defaults.json` (`model_js_revision`). Another model needs its own `revision`.

In a browser, ONNX Runtime's wasm files must come from the app itself; nothing is loaded from a CDN, and the embedder refuses to start without `environment.wasmPaths`. To ship them:

1. Copy `ort-wasm-simd-threaded*.mjs` and `ort-wasm-simd-threaded*.wasm` from `node_modules/onnxruntime-web/dist/` (the onnxruntime-web version `@huggingface/transformers` depends on) into a folder the app serves, for example `public/ort/`. Copy them at build time so they always match the installed version.
2. Serve `.wasm` as `application/wasm` from the same origin as the app.
3. Pass the folder's URL path:

```ts
new TransformersEmbedder({ environment: { wasmPaths: "/ort/" } });
// or, through the worker:
worker.postMessage({ id: 1, type: "analyze", input, options: { embedder: { environment: { wasmPaths: "/ort/" } } } });
```

The worker accepts only `dtype`, `device`, `batchSize` and a few cache settings from a message; `wasmPaths` there must be a path on the app's origin. The model, its revision and the download host can't be changed by a message.

## Limits and errors

`parseArchive(input, { maxUnpackedBytes, maxMembers })` refuses archives whose data files pass the caps (default 1 GiB, 100,000 zip members) before inflating anything. Clustering checks its n² distance matrix against `maxClusterBytes` (default 1 GiB, about 23,000 posts) before embedding. Failures are `CoreError` with a `code` (`archive_invalid`, `archive_no_tweets`, `archive_too_large`, `cluster_too_large`, `project_invalid`, `worker_message_invalid`) the app can show its own message for.

