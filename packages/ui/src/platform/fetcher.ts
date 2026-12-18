import { CoreError, guardFetcher, originOf, type Fetcher, type FetchResponse, type Origin } from "@erase/core";
import type { FetcherOptions } from "./types.ts";

/**
 * Builds the guarded fetcher a platform returns from `fetcher(allowed)`. `raw` sends one request and
 * never follows redirects. With `followRedirects`, a 3xx with a `Location` is followed (GET only),
 * and every hop goes through `guardFetcher` again, so a redirect to a host outside `allowed` fails.
 */
export function makeFetcher(raw: Fetcher, allowed: readonly Origin[], options: FetcherOptions = {}): Fetcher {
  const maxHops = options.followRedirects ?? 0;
  if (maxHops <= 0) return guardFetcher(raw, allowed);
  return async (request) => {
    let url = request.url;
    for (let hop = 0; hop <= maxHops; hop++) {
      let redirect: FetchResponse | null = null;
      const capture: Fetcher = async (req) => {
        const response = await raw(req);
        if (response.status >= 300 && response.status < 400) redirect = response;
        return response;
      };
      try {
        return await guardFetcher(capture, allowed)({ ...request, url });
      } catch (error) {
        const hopRedirect = redirect as FetchResponse | null;
        if (!(error instanceof CoreError) || error.code !== "network_redirect" || hopRedirect === null) throw error;
        if (request.method !== "GET") throw error;
        const location = hopRedirect.headers["location"];
        if (location === undefined) throw error;
        const next = new URL(location, url).toString();
        originOf(next); // refuses non-http(s) targets before the next hop's own check
        url = next;
      }
    }
    throw new CoreError("network_redirect", "too many redirects");
  };
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** The origins of `allowed` that are on this computer. The in-memory platform reaches nothing else. */
export function localOnly(allowed: readonly Origin[]): Origin[] {
  return allowed.filter((origin) => {
    try {
      return LOCAL_HOSTS.has(new URL(origin).hostname);
    } catch {
      return false;
    }
  });
}
