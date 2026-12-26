import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  X_ORIGINS,
  XClient,
  beginSignIn,
  buildAuthorizeUrl,
  codeChallenge,
  fetcherFrom,
  resolveXApiSettings,
  type StepOutcome,
  type XToken,
} from "./core-and-x.ts";
import { FakeClock, makeClient, settingsFor, startFakeX, token, codeOf, type FakeX } from "./helpers.ts";

let clock: FakeClock;
let x: FakeX;

beforeEach(async () => {
  clock = new FakeClock();
  x = await startFakeX(clock);
});

afterEach(async () => {
  await x.stop();
});

describe("OAuth PKCE", () => {
  it("builds the consent URL with S256, the exact redirect URI and the scopes", async () => {
    const settings = resolveXApiSettings();
    const pending = await beginSignIn(settings, { clientId: "cid" });
    const url = new URL(pending.url);
    expect(`${url.origin}${url.pathname}`).toBe("https://x.com/i/oauth2/authorize");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      response_type: "code",
      client_id: "cid",
      redirect_uri: "http://127.0.0.1:53682/callback",
      scope: "tweet.read tweet.write users.read offline.access",
      state: pending.state,
      code_challenge_method: "S256",
    });
    expect(pending.url).toContain("scope=tweet.read%20tweet.write");
    expect(url.searchParams.get("code_challenge")).toBe(await codeChallenge(pending.verifier));
    expect(pending.verifier.length).toBeGreaterThanOrEqual(43);
    expect(pending.verifier.length).toBeLessThanOrEqual(128);
    expect(pending.verifier).toMatch(/^[A-Za-z0-9_-]+$/);
    expect((await beginSignIn(settings, { clientId: "cid" })).state).not.toBe(pending.state);
  });

  it("matches the RFC 7636 test vector", async () => {
    expect(await codeChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe(
      "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    );
  });

  it("needs the client id", () => {
    expect(() => buildAuthorizeUrl(resolveXApiSettings(), null, "s", "c")).toThrow(/client id/);
  });

  it("signs in: validates the redirect, exchanges the code once, saves the token first", async () => {
    const saved: XToken[] = [];
    const client = makeClient(x, clock, { token: null, saved });
    const pending = await client.startSignIn();
    const redirect = `${client.redirectUri}?code=the-code&state=${pending.state}`;
    const tok = await client.completeSignIn(redirect, pending);
    expect(tok).toEqual({ accessToken: "access-1", refreshToken: "refresh-1", expiresAt: clock.nowS + 7200 });
    expect(saved).toEqual([tok]);
    const [req] = x.requests;
    expect(x.requests).toHaveLength(1);
    expect(req?.path).toBe("/2/oauth2/token");
    expect(req?.headers["authorization"]).toBeUndefined(); // native app: no secret
    expect(req?.form).toMatchObject({
      grant_type: "authorization_code",
      code: "the-code",
      client_id: "cid",
      code_verifier: pending.verifier,
      redirect_uri: client.redirectUri,
    });
  });

  it("refuses a redirect with the wrong state, the wrong path, a denial or no code, without any request", async () => {
    const client = makeClient(x, clock, { token: null });
    const pending = await client.startSignIn();
    const base = client.redirectUri;
    const cases: Array<[string, string]> = [
      [`${base}?code=c&state=forged`, "x_sign_in_state_mismatch"],
      [`${base}?code=c`, "x_sign_in_state_mismatch"],
      [`http://127.0.0.1:53682/other?code=c&state=${pending.state}`, "x_sign_in_failed"],
      [`http://evil.example:53682/callback?code=c&state=${pending.state}`, "x_sign_in_failed"],
      [`${base}?error=access_denied&state=${pending.state}`, "x_sign_in_failed"],
      [`${base}?state=${pending.state}`, "x_sign_in_failed"],
      ["not a url", "x_sign_in_failed"],
    ];
    for (const [url, code] of cases) {
      expect(await codeOf(client.completeSignIn(url, pending)), url).toBe(code);
    }
    expect(x.requests).toEqual([]);
  });

  it("a rejected code is a sign-in failure with no secrets in the message", async () => {
    x.route = () => ({ status: 400, body: { error: "invalid_request" } });
    const client = makeClient(x, clock, { token: null });
    await expect(client.exchangeCode("the-code", "v".repeat(50))).rejects.toMatchObject({ code: "x_sign_in_failed" });
    await expect(client.exchangeCode("the-code", "v".repeat(50))).rejects.not.toThrow(/the-code/);
  });

  it("a web app sends its secret with Basic auth", async () => {
    const client = makeClient(x, clock, { credentials: { clientId: "cid", clientSecret: "shh" } });
    await client.exchangeCode("c", "v".repeat(50));
    expect(x.requests[0]?.headers["authorization"]).toBe(`Basic ${Buffer.from("cid:shh").toString("base64")}`);
  });

  it("refresh rotates the token; a refused or impossible refresh needs a sign-in", async () => {
    const saved: XToken[] = [];
    const client = makeClient(x, clock, { saved });
    const fresh = await client.refresh();
    expect(x.requests[0]?.form).toEqual({ grant_type: "refresh_token", refresh_token: "r1", client_id: "cid" });
    expect(fresh.refreshToken).toBe("refresh-1");
    expect(saved).toEqual([fresh]);
    x.route = () => ({ status: 400, body: { error: "invalid_request" } });
    await expect(client.refresh()).rejects.toMatchObject({ code: "x_sign_in_required" });
    await expect(makeClient(x, clock, { token: token({ refreshToken: null }) }).refresh()).rejects.toMatchObject({
      code: "x_sign_in_required",
    });
  });

  it("overlapping refreshes make one request, and the token is saved before it is used", async () => {
    const order: string[] = [];
    const client = new XClient({
      settings: settingsFor(x),
      fetcher: fetcherFrom(fetch),
      credentials: { clientId: "cid" },
      token: token({ expiresAt: clock.nowS }),
      clock,
      onToken: (t) => {
        order.push(`saved ${t.accessToken} after ${x.requests.length} requests`);
      },
    });
    const [a, b] = await Promise.all([client.refresh(), client.refresh()]);
    expect(a).toBe(b);
    expect(x.requests.map((r) => r.path)).toEqual(["/2/oauth2/token"]);
    await client.deletePost("101");
    expect(order).toEqual(["saved access-1 after 1 requests"]);
    expect(x.requests.at(-1)?.headers["authorization"]).toBe("Bearer access-1");
  });

  it("an expiring token is refreshed before the request", async () => {
    const client = makeClient(x, clock, { token: token({ expiresAt: clock.nowS + 30 }) }); // inside the 60 s margin
    expect((await client.deletePost("1700000000000000001")).outcome).toBe("ok");
    expect(x.requests.map((r) => r.path)).toEqual(["/2/oauth2/token", "/2/tweets/1700000000000000001"]);
    expect(x.requests[1]?.headers["authorization"]).toBe("Bearer access-1");
  });

  it("revoke posts the token and reports failure instead of throwing", async () => {
    const client = makeClient(x, clock, { credentials: { clientId: "cid", clientSecret: "shh" } });
    expect(await client.revoke("ref", "refresh_token")).toBe(true);
    expect(x.requests[0]).toMatchObject({
      path: "/2/oauth2/revoke",
      form: { token: "ref", token_type_hint: "refresh_token", client_id: "cid" },
    });
    x.route = () => ({ status: 503 });
    expect(await client.revoke("acc", "access_token")).toBe(false);
    expect(await makeClient(x, clock, { credentials: null }).revoke("acc", "access_token")).toBe(false);
  });
});

describe("requests", () => {
  it("me, delete, lookup, unrepost", async () => {
    x.sources = new Map([
      ["901", "555"],
      ["902", "556"],
    ]);
    const client = makeClient(x, clock);
    const me = await client.me();
    expect(me.user).toEqual({ id: "4242", username: "erase_test" });
    expect((await client.deletePost("101")).outcome).toBe("ok");
    const looked = await client.lookupReposts(["901", "902", "903"]);
    expect(looked.outcome).toBe("ok");
    expect([...looked.sourceIds]).toEqual([
      ["901", "555"],
      ["902", "556"],
    ]);
    expect(looked.foundIds).toEqual(["901", "902"]);
    expect(looked.billedItems).toBe(2);
    expect((await client.unrepost("4242", "555")).outcome).toBe("ok");
    expect(x.requests.map((r) => `${r.method} ${r.path}`)).toEqual([
      "GET /2/users/me",
      "DELETE /2/tweets/101",
      "GET /2/tweets",
      "DELETE /2/users/4242/retweets/555",
    ]);
    expect(x.requests[2]?.query).toEqual({ ids: "901,902,903", "tweet.fields": "referenced_tweets" });
    expect(x.requests.every((r) => r.headers["authorization"] === "Bearer a1")).toBe(true);
  });

  it("ids that are not X ids never reach a URL", async () => {
    const client = makeClient(x, clock);
    const calls = [
      () => client.deletePost("../2/users/me"),
      () => client.deletePost("101?x=1"),
      () => client.lookupReposts(["901", "9 02"]),
      () => client.unrepost("4242", "../../../tweets/999"),
      () => client.unrepost("42/42", "555"),
    ];
    for (const call of calls) expect(await codeOf(call())).toBe("x_id_invalid");
    expect(x.requests).toEqual([]);
    x.route = () => ({ body: { data: [{ id: "901", referenced_tweets: [{ type: "retweeted", id: "../9" }] }] } });
    const bad = await client.lookupReposts(["901"]);
    expect([bad.outcome, bad.error, bad.sourceIds.size]).toEqual(["failed", "x_request_rejected", 0]);
    x.route = () => ({ body: { data: { id: "42/../1", username: "erase_test" } } });
    const me = await client.me();
    expect([me.outcome, me.user]).toEqual(["failed", null]);
  });

  it("a 200 that did not delete is a failure", async () => {
    x.route = () => ({ body: { data: { deleted: false } } });
    const result = await makeClient(x, clock).deletePost("101");
    expect([result.outcome, result.error]).toEqual(["failed", "x_not_deleted"]);
    x.route = () => ({ body: { data: { retweeted: true } } });
    expect((await makeClient(x, clock).unrepost("4242", "555")).error).toBe("x_not_deleted");
  });

  it.each<[number, StepOutcome, string | null]>([
    [401, "unauthorized", null],
    [402, "blocked", "x_payment_required"],
    [403, "failed", "x_forbidden"],
    [404, "gone", null],
    [400, "failed", "x_request_rejected"],
    [503, "transient_error", null],
  ])("status %d", async (status, outcome, error) => {
    x.route = () => ({ status, body: { title: "x" } });
    const result = await makeClient(x, clock).deletePost("101");
    expect([result.outcome, result.error, result.httpStatus]).toEqual([outcome, error, status]);
  });

  it("429 carries the rate limit headers", async () => {
    x.route = () => ({
      status: 429,
      headers: { "x-rate-limit-remaining": "0", "x-rate-limit-reset": "1000900", "retry-after": "120" },
    });
    const result = await makeClient(x, clock).deletePost("101");
    expect(result.outcome).toBe("rate_limited");
    expect(result.rate).toEqual({ remaining: 0, reset_at: 1000900, retry_after_s: 120 });
  });

  it("reads the headers on every response", async () => {
    x.route = () => ({ body: { data: { deleted: true } }, headers: { "x-rate-limit-remaining": "49", "x-rate-limit-reset": "5" } });
    const result = await makeClient(x, clock).deletePost("101");
    expect(result.rate).toEqual({ remaining: 49, reset_at: 5, retry_after_s: null });
  });

  it("a closed port is a transient error", async () => {
    await x.stop();
    const result = await makeClient(x, clock).deletePost("101");
    expect([result.outcome, result.httpStatus]).toEqual(["transient_error", null]);
    x = await startFakeX(clock); // for afterEach
  });

  it("a redirect is refused, not followed", async () => {
    x.route = () => ({ status: 302, headers: { location: "https://example.com/" } });
    const result = await makeClient(x, clock).deletePost("101");
    expect([result.outcome, result.error]).toEqual(["failed", "x_request_rejected"]);
  });

  it("health sends nothing, and a request needs a sign-in", async () => {
    expect(makeClient(x, clock).health()).toBe("ok");
    expect(makeClient(x, clock, { token: null }).health()).toBe("unavailable");
    expect(makeClient(x, clock, { token: token({ refreshToken: null, expiresAt: clock.nowS - 1 }) }).health()).toBe("unavailable");
    expect(makeClient(x, clock, { credentials: null }).health()).toBe("unavailable");
    expect(await codeOf(makeClient(x, clock, { token: null }).deletePost("101"))).toBe("x_sign_in_required");
    expect(await codeOf(makeClient(x, clock, { credentials: null }).startSignIn())).toBe("x_credentials_missing");
    expect(x.requests).toEqual([]);
  });

  it("only reaches X's hosts: another origin is refused by the guard", async () => {
    expect(X_ORIGINS).toEqual(["https://api.x.com"]); // x.com pages open in the user's browser, never fetched
    const calls: string[] = [];
    const client = new XClient({
      settings: resolveXApiSettings(),
      fetcher: (r) => {
        calls.push(r.url);
        return Promise.resolve({ status: 200, headers: {}, text: () => Promise.resolve('{"data":{"deleted":true}}') });
      },
      credentials: { clientId: "cid" },
      token: token(),
      clock,
      onToken: () => undefined,
    });
    expect((await client.deletePost("101")).outcome).toBe("ok");
    expect(calls).toEqual(["https://api.x.com/2/tweets/101"]);
    expect(() => resolveXApiSettings({ apiBase: "https://evil.example" })).toThrow();
    expect(() => resolveXApiSettings({ apiBase: "http://api.x.com" })).toThrow();
  });
});
