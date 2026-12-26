// The Content-Security-Policy of the web app. The browser itself enforces `connect-src`, so the page (and its
// workers, which get the policy from the response headers) cannot send data anywhere else, and users can check it.
// Used by vite.config.ts (meta tag, dev/preview headers, `_headers` for the host) and by the tests.

/** Where the model comes from: Hugging Face and the CDN hosts it redirects to (same list as `MODEL_ORIGINS` in @erase/ui). */
export const MODEL_HOSTS: readonly string[] = [
  "https://huggingface.co",
  "https://us.aws.cdn.hf.co",
  "https://eu.aws.cdn.hf.co",
  "https://cdn-lfs.hf.co",
  "https://cdn-lfs-us-1.hf.co",
  "https://cdn-lfs-eu-1.hf.co",
  "https://cas-bridge.xethub.hf.co",
  "https://cdn-lfs.huggingface.co",
];

/** A model running on this computer: Ollama (needs `OLLAMA_ORIGINS`) and LM Studio. Nothing else. */
export const LOCAL_LLM_HOSTS: readonly string[] = [
  "http://localhost:11434",
  "http://127.0.0.1:11434",
  "http://localhost:1234",
  "http://127.0.0.1:1234",
];

export interface CspOptions {
  /** Vite's dev server needs inline scripts (React refresh) and a websocket. Never in a build. */
  dev?: boolean;
}

export function contentSecurityPolicy(options: CspOptions = {}): string {
  const dev = options.dev === true;
  const directives: Record<string, string[]> = {
    "default-src": ["'none'"],
    "script-src": dev ? ["'self'", "'unsafe-inline'", "'wasm-unsafe-eval'"] : ["'self'", "'wasm-unsafe-eval'"],
    "style-src": ["'self'", "'unsafe-inline'"],
    "img-src": ["'self'", "data:", "blob:"],
    "font-src": ["'self'", "data:"],
    "connect-src": ["'self'", ...MODEL_HOSTS, ...LOCAL_LLM_HOSTS, ...(dev ? ["ws://localhost:*", "ws://127.0.0.1:*"] : [])],
    "worker-src": ["'self'", "blob:"],
    "manifest-src": ["'self'"],
    "object-src": ["'none'"],
    "base-uri": ["'none'"],
    "form-action": ["'none'"],
  };
  return Object.entries(directives)
    .map(([name, values]) => `${name} ${values.join(" ")}`)
    .join("; ");
}

/** Headers that make the page cross-origin isolated (threaded ONNX) and carry the policy to the workers. */
export function isolationHeaders(options: CspOptions = {}): Record<string, string> {
  return {
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Embedder-Policy": "require-corp",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Content-Security-Policy": contentSecurityPolicy(options),
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
  };
}

/** Cloudflare Pages / Netlify `_headers` file. */
export function headersFile(): string {
  const lines = Object.entries(isolationHeaders()).map(([k, v]) => `  ${k}: ${v}`);
  return `/*\n${lines.join("\n")}\n`;
}
