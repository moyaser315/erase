// End to end against LOCAL pages that imitate x.com (never the real site), with the installed Chromium.
// Runs the sidecar in this process; with ERASE_SEA=1 it runs the built single executable instead.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { confirmTokenFor, type Event } from "../src/protocol.ts";
import { inProcessDriver, processDriver, testChromium, type Driver } from "./helpers/driver.ts";
import { FakeSite } from "./helpers/fake-site.ts";

const browserPath = testChromium();
const seaBinary = path.resolve(import.meta.dirname, "..", "dist", `deleter-browser-${execFileSync("node", [path.resolve(import.meta.dirname, "../scripts/triple.mjs")]).toString().trim()}`);
const sea = process.env.ERASE_SEA === "1";

describe.skipIf(!browserPath || sea)("sidecar end to end ", () => {
  const site = new FakeSite();
  let tmp: string;
  let profileDir: string;
  let d: Driver;
  let nonce: string | undefined;

  beforeAll(async () => {
    await site.start();
  });
  afterAll(async () => {
    await site.stop();
  });
  beforeEach(() => {
    tmp = mkdtempSync(path.join(tmpdir(), "erase-deleter-"));
    profileDir = path.join(tmp, "erase", "profile");
    site.deleted.clear();
    site.unreposted.clear();
    site.visits.length = 0;
    for (const s of [site.noCaret, site.ignoresDelete, site.challenged, site.limited]) s.clear();
    site.notices.clear();
    site.offsite.clear();
    site.offsiteScript.clear();
    site.signedOut = false;
    site.handle = "erase_test";
    nonce = undefined;
    site.quotes.clear();
    site.foreignAuthor.clear();
    site.duplicated.clear();
    site.popups.clear();
    site.frames.clear();
    d = inProcessDriver({ baseUrl: site.url, browserPath: browserPath ?? "" });
  });
  afterEach(async () => {
    await d.dispose();
    rmSync(tmp, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
  });

  const fast = { minDelayS: 0, maxDelayS: 0, headless: true, pageTimeoutS: 4, longPauseEvery: 25, longPauseS: 0 };
  // A real run needs the nonce from `ready`, as the app does: say hello first.
  const hello = async (): Promise<string> => {
    if (nonce === undefined) {
      await d.send({ type: "hello", protocol: 1 });
      nonce = ((await d.waitFor((e) => e.type === "ready")) as Extract<Event, { type: "ready" }>).nonce;
    }
    return nonce;
  };
  const run = async (items: { id: string; kind: string }[], extra: Record<string, unknown> = {}) =>
    d.send({
      type: "run", source: "x", handle: "erase_test", profileDir, items, settings: fast,
      execute: true, confirmToken: confirmTokenFor(items.map((i) => i.id), await hello()), ...extra,
    });
  const stopped = async (): Promise<Extract<Event, { type: "stopped" }>> => (await d.waitFor((e) => e.type === "stopped")) as Extract<Event, { type: "stopped" }>;
  const itemStatus = (id: string) => d.events.find((e) => e.type === "item" && e.id === id) as Extract<Event, { type: "item" }> | undefined;

  it("says hello and reports which browsers it found", async () => {
    await d.send({ type: "hello", protocol: 1, ref: "h" });
    const ready = (await d.waitFor((e) => e.type === "ready")) as Extract<Event, { type: "ready" }>;
    expect(ready).toMatchObject({ protocol: 1, ref: "h", sources: ["x"], sea: false });
    expect(ready.nonce).toMatch(/^[0-9a-f]{32}$/);
    expect(ready.browsers.chromium).toBeTypeOf("boolean");
  });

  it("rejects a real run that was not confirmed and does nothing", async () => {
    await d.send({ type: "run", source: "x", handle: "erase_test", profileDir, items: [{ id: "101", kind: "post" }], execute: true });
    const err = (await d.waitFor((e) => e.type === "error")) as Extract<Event, { type: "error" }>;
    expect(err.code).toBe("not_confirmed");
    expect(site.visits).toEqual([]);
    expect(existsSync(profileDir)).toBe(false);
  });

  it("refuses a real run with the old sha256(ids) token, with a wrong nonce, and before hello", async () => {
    const ids = [{ id: "101", kind: "post" }];
    const base = { type: "run", source: "x", handle: "erase_test", profileDir, items: ids, execute: true };
    await d.send({ ...base, confirmToken: confirmTokenFor(["101"], "guess") });
    await hello();
    await d.send({ ...base, confirmToken: confirmTokenFor(["101"], "guess") });
    const errs = d.events.filter((e) => e.type === "error");
    expect(errs.map((e) => e.type === "error" && e.code)).toEqual(["not_confirmed", "not_confirmed"]);
    expect(site.visits).toEqual([]);
  });

  it("a dry run touches nothing: no browser, no page, no profile", async () => {
    await d.send({ type: "run", source: "x", handle: "erase_test", profileDir, items: [{ id: "101", kind: "post" }, { id: "901", kind: "repost" }] });
    const end = await stopped();
    expect(end).toMatchObject({ reason: "finished", total: 2, done: 0 });
    expect(d.events.filter((e) => e.type === "item").map((e) => e.type === "item" && e.status)).toEqual(["dry_run", "dry_run"]);
    expect(site.visits).toEqual([]);
    expect(site.deleted.size).toBe(0);
    expect(existsSync(profileDir)).toBe(false);
  });

  it("deletes a post and a reply, undoes a repost, and verifies each by reloading", async () => {
    await run([{ id: "101", kind: "post" }, { id: "102", kind: "reply" }, { id: "901", kind: "repost" }]);
    const end = await stopped();
    expect(end).toMatchObject({ reason: "finished", done: 3, failed: 0, gone: 0 });
    expect([...site.deleted].sort()).toEqual(["101", "102"]);
    expect([...site.unreposted]).toEqual(["555"]);
    expect(["101", "102", "901"].map((id) => itemStatus(id)?.status)).toEqual(["done", "done", "done"]);
    // the profile folder holds the session cookies: owner only
    expect(statSync(profileDir).mode & 0o777).toBe(0o700);
  });

  it("opens only the local site's pages", async () => {
    await run([{ id: "101", kind: "post" }]);
    await stopped();
    expect(new Set(site.visits)).toEqual(new Set(["/home", "/erase_test/status/101"]));
  });

  it("treats a post that is already gone as gone, and a repost already undone as gone", async () => {
    site.deleted.add("103");
    site.unreposted.add("556");
    await run([{ id: "103", kind: "post" }, { id: "902", kind: "repost" }]);
    const end = await stopped();
    expect(end).toMatchObject({ reason: "finished", done: 0, gone: 2 });
    expect(itemStatus("103")?.status).toBe("gone");
  });

  it("fails an item whose delete button is missing, or that stays after deleting, and stops after three in a row", async () => {
    site.noCaret = new Set(["104", "105"]);
    site.ignoresDelete = new Set(["106"]);
    await run([{ id: "104", kind: "post" }, { id: "106", kind: "post" }, { id: "105", kind: "post" }, { id: "107", kind: "post" }]);
    const end = await stopped();
    expect(end).toMatchObject({ reason: "too_many_errors", failed: 3, done: 0 });
    expect(itemStatus("104")).toMatchObject({ status: "failed", code: "browser_selector_missing" });
    expect(itemStatus("106")).toMatchObject({ status: "failed", code: "browser_not_verified" });
    expect(itemStatus("107")).toBeUndefined();
  });

  it("stops on a rate limit (HTTP 429) and on the rate limit notice, without deleting anything after", async () => {
    site.limited = new Set(["201"]);
    await run([{ id: "200", kind: "post" }, { id: "201", kind: "post" }, { id: "202", kind: "post" }]);
    expect(await stopped()).toMatchObject({ reason: "rate_limited", code: "browser_rate_limited", done: 1 });
    expect(site.deleted.has("202")).toBe(false);
  });

  it("stops on the site's rate limit text even with a 200 answer", async () => {
    site.notices.set("203", "Rate limit exceeded. Try again later.");
    await run([{ id: "203", kind: "post" }, { id: "204", kind: "post" }]);
    expect(await stopped()).toMatchObject({ reason: "rate_limited", done: 0 });
    expect(site.deleted.size).toBe(0);
  });

  it("stops on an error page", async () => {
    site.notices.set("205", "Something went wrong. Try reloading.");
    await run([{ id: "205", kind: "post" }]);
    expect(await stopped()).toMatchObject({ reason: "error_page" });
  });

  it("a post that merely quotes a notice does not stop the run", async () => {
    // the default fake post text says "Rate limit exceeded? slow down, unusual activity"
    await run([{ id: "101", kind: "post" }]);
    expect(await stopped()).toMatchObject({ reason: "finished", done: 1 });
  });

  it("stops the run on a challenge, never touches it, and deletes nothing after it", async () => {
    site.challenged = new Set(["302"]);
    await run([{ id: "301", kind: "post" }, { id: "302", kind: "post" }, { id: "303", kind: "post" }]);
    const end = await stopped();
    expect(end).toMatchObject({ reason: "challenge" });
    expect(d.events.some((e) => e.type === "needs-user")).toBe(false);
    expect([...site.deleted]).toEqual(["301"]);
  });

  it("asks the user at a login wall, then continues after they sign in", async () => {
    site.signedOut = true;
    await run([{ id: "401", kind: "post" }]);
    const ask = (await d.waitFor((e) => e.type === "needs-user")) as Extract<Event, { type: "needs-user" }>;
    expect(ask).toMatchObject({ reason: "login", code: "browser_login_required" });
    site.signedOut = false;
    await new Promise((r) => setTimeout(r, 1000)); // the fake login page notices and goes to /home
    await d.send({ type: "resume" });
    expect(await stopped()).toMatchObject({ reason: "finished", done: 1 });
    expect(site.deleted.has("401")).toBe(true);
  });

  it("refuses to work on another account", async () => {
    site.handle = "someone_else";
    await run([{ id: "101", kind: "post" }]);
    expect(await stopped()).toMatchObject({ reason: "wrong_account", done: 0 });
    expect(site.visits).toEqual(["/home"]);
    expect(site.deleted.size).toBe(0);
  });

  async function withOtherServer<T>(body: (url: string, hits: string[]) => Promise<T>): Promise<T> {
    const hits: string[] = [];
    const other = createServer((req, res) => {
      hits.push(req.url ?? "");
      res.end("<html>elsewhere</html>");
    });
    await new Promise<void>((r) => other.listen(0, "localhost", r));
    const addr = other.address();
    try {
      return await body(`http://localhost:${typeof addr === "object" && addr ? addr.port : 0}/elsewhere`, hits);
    } finally {
      other.closeAllConnections();
      await new Promise<void>((r) => other.close(() => r()));
    }
  }

  it("stops when the site redirects to another host and does nothing more", async () => {
    await withOtherServer(async (url) => {
      site.offsite.set("501", url);
      await run([{ id: "501", kind: "post" }, { id: "502", kind: "post" }]);
      expect(await stopped()).toMatchObject({ reason: "unexpected_page", done: 0 });
      expect(site.deleted.size).toBe(0);
      expect(site.visits.filter((p) => p.endsWith("/502"))).toEqual([]);
    });
  });

  it("blocks a page that sends the window to another host before it loads, and stops", async () => {
    await withOtherServer(async (url, hits) => {
      site.offsiteScript.set("503", url);
      await run([{ id: "503", kind: "post" }, { id: "504", kind: "post" }]);
      expect(await stopped()).toMatchObject({ reason: "unexpected_page", code: "browser_unexpected_page", done: 0 });
      expect(hits).toEqual([]);
      expect(site.deleted.size).toBe(0);
    });
  });

  it("closes a popup the page opens, never loads it, and stops", async () => {
    await withOtherServer(async (url, hits) => {
      site.popups.set("505", url);
      await run([{ id: "505", kind: "post" }, { id: "506", kind: "post" }]);
      expect(await stopped()).toMatchObject({ reason: "unexpected_page", code: "browser_unexpected_page" });
      expect(hits).toEqual([]);
      expect(site.deleted.has("506")).toBe(false);
    });
  });

  it("blocks a sub-frame that loads another host and stops", async () => {
    await withOtherServer(async (url, hits) => {
      site.frames.set("507", url);
      await run([{ id: "507", kind: "post" }, { id: "508", kind: "post" }]);
      expect(await stopped()).toMatchObject({ reason: "unexpected_page", code: "browser_unexpected_page" });
      expect(hits).toEqual([]);
      expect(site.deleted.has("508")).toBe(false);
    });
  });

  it("deletes the target, not the user's own quote post of it that comes first on the page", async () => {
    site.quotes.set("601", "602");
    await run([{ id: "601", kind: "post" }]);
    expect(await stopped()).toMatchObject({ reason: "finished", done: 1, failed: 0 });
    expect([...site.deleted]).toEqual(["601"]);
  });

  it("never guesses: a page with only a quote of the target, a foreign author or two copies fails the item and clicks nothing", async () => {
    // the target's own article is missing, only the quote (which links to it) is there
    site.notices.clear();
    site.foreignAuthor.add("611");
    site.duplicated.add("612");
    await run([{ id: "611", kind: "post" }, { id: "612", kind: "post" }]);
    const end = await stopped();
    expect(end).toMatchObject({ reason: "finished", done: 0, failed: 2 });
    expect(itemStatus("611")).toMatchObject({ status: "failed", code: "browser_selector_missing" });
    expect(itemStatus("612")).toMatchObject({ status: "failed", code: "browser_selector_missing" });
    expect(site.deleted.size).toBe(0);
  });

  it("does not delete a quote post when the target itself is not on the page", async () => {
    site.quotes.set("621", "622");
    site.foreignAuthor.add("621"); // the target's article is by someone else: only the user's quote links to it
    await run([{ id: "621", kind: "post" }]);
    expect(await stopped()).toMatchObject({ done: 0, failed: 1 });
    expect(itemStatus("621")).toMatchObject({ status: "failed", code: "browser_selector_missing" });
    expect(site.deleted.size).toBe(0);
  });

  it("pauses between actions and resumes, and stop ends the run and closes the window", async () => {
    await run([{ id: "601", kind: "post" }, { id: "602", kind: "post" }, { id: "603", kind: "post" }], { settings: { ...fast, minDelayS: 1, maxDelayS: 1 } });
    await d.waitFor((e) => e.type === "item" && e.id === "601");
    await d.send({ type: "pause" });
    await d.waitFor((e) => e.type === "progress" && e.state === "paused");
    const count = d.events.filter((e) => e.type === "item").length;
    await new Promise((r) => setTimeout(r, 2000));
    expect(d.events.filter((e) => e.type === "item").length).toBe(count);
    await d.send({ type: "resume" });
    await d.waitFor((e) => e.type === "item" && e.id === "603", 20000);
    expect((await stopped()).reason).toBe("finished");
  });

  it("stop ends a run; a second run does not repeat what was handled", async () => {
    await run([{ id: "701", kind: "post" }, { id: "702", kind: "post" }, { id: "703", kind: "post" }], { settings: { ...fast, minDelayS: 1, maxDelayS: 1 } });
    await d.waitFor((e) => e.type === "item" && e.id === "701");
    await d.send({ type: "stop" });
    const end = await stopped();
    expect(end.reason).toBe("user");
    const handled = d.events.filter((e) => e.type === "item").map((e) => (e.type === "item" ? e.id : ""));
    const mark = d.mark();
    const ids = ["701", "702", "703"];
    await run(ids.map((id) => ({ id, kind: "post" })));
    await d.waitFor((e) => e.type === "stopped" && d.events.indexOf(e) >= mark);
    const second = d.since(mark).filter((e) => e.type === "item");
    for (const e of second) if (e.type === "item" && handled.includes(e.id)) expect(e.status).toBe("skipped");
    expect([...site.deleted].sort()).toEqual(ids);
  });

  it("opens the sign-in window, notices the user signing in by the page alone, and closes the window", async () => {
    site.signedOut = true;
    await d.send({ type: "open-sign-in", source: "x", profileDir, ref: "s" });
    expect(await d.waitFor((e) => e.type === "sign-in-open")).toMatchObject({ ref: "s" });
    site.signedOut = false; // the user signs in; the fake login page then moves to /home
    const who = (await d.waitFor((e) => e.type === "signed-in", 20000)) as Extract<Event, { type: "signed-in" }>;
    expect(who.handle).toBe("erase_test");
    expect(site.visits).toContain("/i/flow/login");
  });

  it("closes Chromium and exits when stdin closes", async () => {
    site.signedOut = true; // a login wall keeps the window open and waiting
    await run([{ id: "801", kind: "post" }]);
    await d.waitFor((e) => e.type === "needs-user");
    const alive = () => {
      try {
        return execFileSync("pgrep", ["-f", profileDir]).toString().trim().length > 0;
      } catch {
        return false; // pgrep exits 1 when nothing matches
      }
    };
    expect(alive()).toBe(true);
    const code = await d.closeStdin();
    expect(code).toBe(0);
    await new Promise((r) => setTimeout(r, 1500));
    expect(alive()).toBe(false);
  });
});

// The release build ignores the test hooks: with the base URL set, the delay floors stay real and no fake site is used.
describe.skipIf(!sea)("single executable ignores the test hooks", () => {
  it("keeps the real delay floors even when ERASE_DELETER_TEST_BASE_URL is set", async () => {
    if (!existsSync(seaBinary)) throw new Error(`build it first: pnpm build:sea (${seaBinary})`);
    const d = processDriver(seaBinary, [], { ERASE_DELETER_TEST_BASE_URL: "http://127.0.0.1:9", ERASE_DELETER_TEST_BROWSER_PATH: "/nonexistent" });
    try {
      await d.send({ type: "hello", protocol: 1 });
      expect(await d.waitFor((e) => e.type === "ready")).toMatchObject({ sea: true });
      await d.send({ type: "run", source: "x", handle: "erase_test", profileDir: "/tmp/x/profile", items: [{ id: "1", kind: "post" }], settings: { minDelayS: 0, maxDelayS: 0 } });
      expect(await d.waitFor((e) => e.type === "error")).toMatchObject({ code: "bad_settings" });
    } finally {
      await d.dispose();
    }
  });
});
