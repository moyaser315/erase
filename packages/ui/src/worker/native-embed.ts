import { CoreError, type NativeEmbed } from "@erase/core";
import { EMBED_REF, sharedSidecar } from "../features/delete/browser/client.ts";
import type { SidecarEvent } from "../features/delete/browser/protocol.ts";
import type { Platform } from "../platform/types.ts";

/** One request's longest wait: loading the model (about a second) plus one batch, with plenty of room. */
const REQUEST_TIMEOUT_MS = 120_000;
let nextRef = 1;

/** Base64 of little-endian float32 to a `Float32Array`. */
export function decodeVectors(base64: string): Float32Array {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const view = new DataView(bytes.buffer);
  const out = new Float32Array(bytes.length / 4);
  for (let i = 0; i < out.length; i++) out[i] = view.getFloat32(i * 4, true);
  return out;
}

/**
 * Reads texts with the helper's native model runtime (desktop). `undefined` on platforms without the helper.
 * Errors carry a code only; the worker then reads in-page.
 */
export function nativeEmbedVia(platform: Platform): NativeEmbed | undefined {
  const native = platform.nativeEmbedding;
  if (platform.sidecar === undefined || native === undefined) return undefined;
  return async (texts, kind, signal) => {
    signal?.throwIfAborted();
    const [client, paths] = await Promise.all([sharedSidecar(platform), native.paths()]);
    const ref = `${EMBED_REF}${nextRef++}`;
    const answer = new Promise<Float32Array>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | null = null;
      const finish = (action: () => void): void => {
        if (timer !== null) clearTimeout(timer);
        off();
        offExit();
        signal?.removeEventListener("abort", onAbort);
        action();
      };
      const onAbort = (): void => finish(() => reject(signal?.reason ?? new Error("cancelled")));
      const off = client.on((event: SidecarEvent) => {
        if (!("ref" in event) || event.ref !== ref) return;
        if (event.type === "embed-result") {
          const vectors = decodeVectors(event.vectors);
          if (event.count !== texts.length || vectors.length !== event.count * event.dim) {
            return finish(() => reject(new CoreError("embed_native_failed", "the helper answered with the wrong size")));
          }
          return finish(() => resolve(vectors));
        }
        if (event.type === "error") return finish(() => reject(new CoreError("embed_native_failed", event.code)));
      });
      const offExit = client.onExit(() => finish(() => reject(new CoreError("embed_native_failed", "the helper stopped"))));
      timer = setTimeout(() => finish(() => reject(new CoreError("embed_native_failed", "timed out"))), REQUEST_TIMEOUT_MS);
      signal?.addEventListener("abort", onAbort, { once: true });
    });
    await client.send({ type: "embed", ref, kind, texts, modelDir: paths.modelDir, ortDir: paths.ortDir });
    return answer;
  };
}
