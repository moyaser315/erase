import { sourceHosts } from "../sources/registry.ts";

/** Docs and install pages the guides link to, besides each platform's own hosts (from the source registry). */
const DOCS_HOSTS = ["ollama.com", "lmstudio.ai", "github.com"];

/** True only for `https://` links to an allowed host, without credentials or a custom port. */
export function isAllowedExternalUrl(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  return (
    parsed.protocol === "https:" &&
    (DOCS_HOSTS.includes(parsed.hostname) || sourceHosts().includes(parsed.hostname)) &&
    parsed.username === "" &&
    parsed.password === "" &&
    parsed.port === ""
  );
}
