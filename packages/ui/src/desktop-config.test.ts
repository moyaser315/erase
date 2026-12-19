// @vitest-environment node
// Keeps the desktop app's native allowlist in step with the hosts the core and the model download use.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { CLOUD_LLM_ORIGINS, LOCAL_LLM_ORIGINS } from "@erase/core";
import { X_ORIGINS } from "@erase/source-x";
import { describe, expect, it } from "vitest";
import { MODEL_ORIGINS } from "./model/download.ts";

const root = fileURLToPath(new URL("../../../apps/desktop/src-tauri/", import.meta.url));
const capability = JSON.parse(readFileSync(`${root}capabilities/default.json`, "utf8")) as { permissions: Array<string | { identifier: string; allow?: Array<{ url?: string }> }> };
const conf = JSON.parse(readFileSync(`${root}tauri.conf.json`, "utf8")) as {
  identifier: string;
  plugins: { http: { scopeRedirects: boolean } };
  app: { security: { csp: string; headers: Record<string, string> } };
};

describe("desktop app configuration", () => {
  it("allows exactly the hosts the app is meant to reach", () => {
    const http = capability.permissions.find((p) => typeof p === "object" && p.identifier === "http:default");
    const urls = (typeof http === "object" ? http.allow : [])!.map((a) => a.url).sort();
    const expected = [...X_ORIGINS, ...LOCAL_LLM_ORIGINS, ...CLOUD_LLM_ORIGINS, ...MODEL_ORIGINS].map((o) => `${o}/*`).sort();
    expect(urls).toEqual(expected);
  });

  it("follows redirects only inside the scope", () => {
    expect(conf.plugins.http.scopeRedirects).toBe(true);
  });

  it("grants only the four keychain permissions, never the default set", () => {
    const keyring = capability.permissions.filter((p) => typeof p === "string" && p.startsWith("keyring-store:"));
    expect(keyring.sort()).toEqual([
      "keyring-store:allow-delete-passwords",
      "keyring-store:allow-get-passwords",
      "keyring-store:allow-password-exists",
      "keyring-store:allow-set-passwords",
    ]);
  });

  it("has a strict CSP and cross-origin isolation headers", () => {
    const csp = conf.app.security.csp;
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self' 'wasm-unsafe-eval'");
    expect(csp).toContain("worker-src 'self' blob:");
    expect(csp).not.toMatch(/script-src[^;]*'unsafe-(inline|eval)'/);
    expect(csp).not.toContain("*");
    expect(conf.app.security.headers).toEqual({
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "require-corp",
    });
    expect(conf.identifier).toBe("app.erase.desktop");
  });
});
