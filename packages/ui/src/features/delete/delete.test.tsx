import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { confirmTokenFor } from "./browser/protocol.ts";
import { installLayoutMocks } from "../../areas/topics/jsdom-layout.ts";
import {
  ACCOUNT,
  ACCOUNT_ID,
  allFileText,
  ARABIC,
  ARABIZI,
  FakeXServer,
  IDS,
  makeRig,
  MIXED,
  renderDelete,
  snapshot,
  type Rig,
} from "./test-harness.tsx";

const SECRET_TOKEN = "seed-access-token-value";
let server: FakeXServer;

// jsdom has no layout: give the virtualized list a size so its rows exist.
beforeAll(() => installLayoutMocks());

beforeEach(async () => {
  server = new FakeXServer();
  await server.start();
});
afterEach(async () => {
  await server.stop();
});

function seedConnected(rig: Rig, userId = ACCOUNT_ID): void {
  rig.platform.memory.secrets.set("x-api:client-id", "client-id-0123456789abcdef");
  rig.platform.memory.secrets.set(
    `x-api:session:${ACCOUNT.key}`,
    JSON.stringify({ token: { accessToken: SECRET_TOKEN, refreshToken: "seed-refresh", expiresAt: null }, userId, username: "erase_test" }),
  );
}

async function openApi(): Promise<void> {
  await userEvent.click(await screen.findByTestId("method-api-choose"));
}

async function toConfirm(): Promise<void> {
  await userEvent.click(await screen.findByTestId("to-confirm"));
}

async function typeAndStart(phrase: string): Promise<void> {
  await userEvent.click(await screen.findByTestId("execute-switch"));
  await userEvent.type(screen.getByTestId("confirm-input"), phrase);
  await userEvent.click(screen.getByTestId("start-delete"));
}

describe("method cards", () => {
  it("shows cost, time, the price date and a pricing link for the API, side by side with the browser", async () => {
    const rig = makeRig(server);
    await renderDelete(rig);
    expect(await screen.findByTestId("method-api")).toBeInTheDocument();
    expect(screen.getByTestId("method-browser")).toBeInTheDocument();
    expect(screen.getByTestId("api-cost")).toHaveTextContent(/\$0\.0\d/);
    expect(screen.getByTestId("api-time")).toHaveTextContent(/minute|hour/);
    expect(screen.getByText(/Prices checked on 2026-12-13/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /See X's pricing/ }));
    expect(rig.platform.memory.opened).toContain("https://docs.x.com/x-api/getting-started/pricing");
  });

  it("shows the browser card as unavailable without a sidecar, with the reason", async () => {
    const rig = makeRig(server, { withSidecar: false });
    await renderDelete(rig);
    const card = await screen.findByTestId("method-browser");
    expect(within(card).getByText(/needs the erase desktop app/i)).toBeInTheDocument();
    expect(screen.getByTestId("method-browser-choose")).toBeDisabled();
  });

  it("asks to mark posts first when nothing is selected", async () => {
    const rig = makeRig(server);
    await renderDelete(rig, []);
    expect(await screen.findByText(/Nothing is marked for removal yet/)).toBeInTheDocument();
    expect(screen.queryByTestId("method-api")).not.toBeInTheDocument();
  });
});

describe("connect wizard", () => {
  it("walks the steps with copy buttons, takes a Client ID, signs in and checks the owner", async () => {
    const rig = makeRig(server);
    await renderDelete(rig);
    await openApi();
    expect(await screen.findByTestId("wizard-step")).toHaveTextContent("Step 1 of 5");
    await userEvent.click(screen.getByTestId("wizard-next"));
    await userEvent.click(screen.getByTestId("wizard-next"));
    expect(screen.getByTestId("copy-callback")).toHaveTextContent("http://127.0.0.1:53682/callback");
    expect(screen.getByTestId("copy-scopes")).toHaveTextContent("tweet.read tweet.write users.read offline.access");
    await userEvent.click(screen.getByTestId("wizard-next"));
    // The Client ID must look like one before Next works.
    await userEvent.type(screen.getByTestId("client-id"), "short");
    expect(screen.getByTestId("wizard-next")).toBeDisabled();
    await userEvent.clear(screen.getByTestId("client-id"));
    await userEvent.type(screen.getByTestId("client-id"), "clientIdForTests0123456789");
    await userEvent.click(screen.getByTestId("wizard-next"));
    await userEvent.click(screen.getByTestId("sign-in"));
    await waitFor(() => expect(rig.platform.memory.opened.length).toBe(1));
    const url = new URL(rig.platform.memory.opened[0]!);
    expect(url.host).toBe("x.com");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("redirect_uri")).toBe("http://127.0.0.1:53682/callback");
    await act(async () => rig.oauth.approve(rig.platform.memory.opened[0]!));
    expect(await screen.findByTestId("api-connected")).toHaveTextContent("Connected as @erase_test");
    expect(screen.getByTestId("owner-ok")).toHaveTextContent("the account your archive came from");
    // Tokens only in the keychain: never in any file.
    const stored = rig.platform.memory.secrets.get(`x-api:session:${ACCOUNT.key}`)!;
    expect(stored).toContain("accessToken");
    const token = (JSON.parse(stored) as { token: { accessToken: string; refreshToken: string } }).token;
    const files = allFileText(rig.platform);
    expect(files).not.toContain(token.accessToken);
    expect(files).not.toContain(token.refreshToken);
    expect(files).not.toContain("clientIdForTests0123456789");
    expect(rig.oauth.cancelled).toBeGreaterThan(0);
  });

  it("stops with a clear message when the signed-in account is not the archive's, and keeps no token", async () => {
    server.userId = "777";
    server.username = "someone_else";
    const rig = makeRig(server);
    rig.platform.memory.secrets.set("x-api:client-id", "clientIdForTests0123456789");
    await renderDelete(rig);
    await openApi();
    await userEvent.click(await screen.findByTestId("sign-in"));
    await waitFor(() => expect(rig.platform.memory.opened.length).toBe(1));
    await act(async () => rig.oauth.approve(rig.platform.memory.opened[0]!));
    const message = await screen.findByTestId("owner-mismatch");
    expect(message).toHaveTextContent("@someone_else");
    expect(message).toHaveTextContent("@erase_test");
    expect(rig.platform.memory.secrets.has(`x-api:session:${ACCOUNT.key}`)).toBe(false);
    expect(server.revoked).toBeGreaterThan(0);
    expect(screen.queryByTestId("run-flow")).not.toBeInTheDocument();
  });

  it("gives up waiting after the timeout and cancels the listener", async () => {
    const rig = makeRig(server);
    rig.platform.memory.secrets.set("x-api:client-id", "clientIdForTests0123456789");
    await renderDelete(rig);
    await openApi();
    await userEvent.click(await screen.findByTestId("sign-in"));
    expect(await screen.findByText(/took too long/)).toBeInTheDocument();
    expect(rig.oauth.cancelled).toBe(1);
  });

  it("refuses a redirect whose state does not match", async () => {
    const rig = makeRig(server);
    rig.platform.memory.secrets.set("x-api:client-id", "clientIdForTests0123456789");
    await renderDelete(rig);
    await openApi();
    await userEvent.click(await screen.findByTestId("sign-in"));
    await waitFor(() => expect(rig.oauth.onUrl).not.toBeNull());
    await act(async () => rig.oauth.onUrl?.("http://127.0.0.1:53682/callback?code=x&state=forged"));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Sign-in was stopped for your safety/);
    expect(rig.platform.memory.secrets.has(`x-api:session:${ACCOUNT.key}`)).toBe(false);
  });
});

describe("dry run and confirmation", () => {
  it("lists the exact posts as cards, Arabic, Arabizi and mixed included, and deletes nothing", async () => {
    const rig = makeRig(server);
    seedConnected(rig);
    await renderDelete(rig);
    await openApi();
    const list = await screen.findByTestId("dry-run-list");
    expect(await within(list).findByText(ARABIC)).toBeInTheDocument();
    expect(within(list).getByText(ARABIZI)).toBeInTheDocument();
    expect(within(list).getByText(MIXED)).toBeInTheDocument();
    expect(within(list).queryByText("I stay")).not.toBeInTheDocument();
    expect(within(list).getByText(ARABIC).closest("[dir]")?.getAttribute("dir")).toMatch(/rtl|auto/);
    expect(screen.getByTestId("review-counts")).toHaveTextContent("2 posts, 1 reply");
    expect(server.requests).toEqual([]);
  });

  it("does not start with the wrong phrase, with the switch off, or with extra words", async () => {
    const rig = makeRig(server);
    seedConnected(rig);
    await renderDelete(rig);
    await openApi();
    await toConfirm();
    // Execute off: the input and the button are locked.
    expect(screen.getByTestId("confirm-input")).toBeDisabled();
    expect(screen.getByTestId("start-delete")).toBeDisabled();
    await userEvent.click(screen.getByTestId("execute-switch"));
    for (const wrong of ["delete 2 posts", "delete 3 post", "Delete all", "delete 3 posts please"]) {
      await userEvent.clear(screen.getByTestId("confirm-input"));
      await userEvent.type(screen.getByTestId("confirm-input"), wrong);
      expect(screen.getByTestId("start-delete")).toBeDisabled();
    }
    await userEvent.clear(screen.getByTestId("confirm-input"));
    await userEvent.type(screen.getByTestId("confirm-input"), "delete 3 posts");
    expect(screen.getByTestId("start-delete")).toBeEnabled();
    // Switching execute off again locks it again.
    await userEvent.click(screen.getByTestId("execute-switch"));
    expect(screen.getByTestId("start-delete")).toBeDisabled();
    expect(server.requests).toEqual([]);
    expect([...rig.platform.memory.files.keys()].filter((k) => k.includes("/backups/"))).toEqual([]);
  });

  it("saves a backup first, deletes every post once, notifies and reports with the revoke link", async () => {
    const rig = makeRig(server);
    seedConnected(rig);
    await renderDelete(rig);
    await openApi();
    await toConfirm();
    await typeAndStart("delete 3 posts");
    expect(await screen.findByTestId("run-report", undefined, { timeout: 8000 })).toBeInTheDocument();
    expect([...server.deleted].sort()).toEqual([...IDS]);
    const backups = [...rig.platform.memory.files.keys()].filter((k) => k.startsWith(`accounts/${ACCOUNT.key}/backups/backup-`));
    expect(backups).toHaveLength(1);
    expect(rig.platform.memory.files.has(`accounts/${ACCOUNT.key}/delete/queue-api.jsonl`)).toBe(true);
    expect(screen.getByTestId("report-done")).toHaveTextContent("3 posts deleted");
    expect(rig.platform.memory.notifications.at(-1)?.title).toBe("erase is done");
    expect(rig.platform.memory.awake).toBe(false);
    await userEvent.click(screen.getByTestId("report-revoke"));
    expect(rig.platform.memory.opened.at(-1)).toBe("https://x.com/settings/connected_apps");
    // The access token never reaches a file or the project.
    expect(allFileText(rig.platform)).not.toContain(SECRET_TOKEN);
  });

  it("keeps the computer awake while it runs", async () => {
    const rig = makeRig(server);
    seedConnected(rig);
    rig.clock.hold = true;
    await renderDelete(rig);
    await openApi();
    await toConfirm();
    await typeAndStart("delete 3 posts");
    await screen.findByTestId("run-panel");
    await waitFor(() => expect(rig.platform.memory.awake).toBe(true));
    await userEvent.click(screen.getByTestId("run-stop"));
    await screen.findByTestId("run-report");
    expect(rig.platform.memory.awake).toBe(false);
  });
});

describe("running", () => {
  it("pauses and resumes without sending anything while paused", async () => {
    const rig = makeRig(server);
    seedConnected(rig);
    rig.clock.hold = true;
    await renderDelete(rig);
    await openApi();
    await toConfirm();
    await typeAndStart("delete 3 posts");
    await waitFor(() => expect(server.deleted.length).toBe(1));
    await userEvent.click(await screen.findByTestId("run-pause"));
    act(() => rig.clock.release());
    await waitFor(() => expect(screen.getByTestId("run-status")).toHaveTextContent(/Paused/));
    const before = server.deleted.length;
    await new Promise((r) => setTimeout(r, 100));
    expect(server.deleted.length).toBe(before);
    await userEvent.click(screen.getByTestId("run-resume"));
    expect(await screen.findByTestId("run-report", undefined, { timeout: 8000 })).toBeInTheDocument();
    expect([...server.deleted].sort()).toEqual([...IDS]);
  });

  it("shows a 429 as a normal wait with the time left, then goes on", async () => {
    const rig = makeRig(server);
    seedConnected(rig);
    server.rateLimit = { count: 1, retryAfterS: 660 };
    rig.clock.hold = true;
    await renderDelete(rig);
    await openApi();
    await toConfirm();
    await typeAndStart("delete 3 posts");
    await waitFor(() => expect(screen.getByTestId("run-status")).toHaveTextContent(/Waiting for X's limit to reset, 1\d minutes/), { timeout: 5000 });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    rig.clock.hold = false;
    act(() => rig.clock.release());
    expect(await screen.findByTestId("run-report", undefined, { timeout: 8000 })).toBeInTheDocument();
    expect([...server.deleted].sort()).toEqual([...IDS]);
  });

  it("asks to sign in again when X keeps refusing the token", async () => {
    const rig = makeRig(server);
    seedConnected(rig);
    server.unauthorized = true;
    await renderDelete(rig);
    await openApi();
    await toConfirm();
    await typeAndStart("delete 3 posts");
    const report = await screen.findByTestId("run-report", undefined, { timeout: 8000 });
    expect(within(report).getByRole("alert")).toHaveTextContent(/Please sign in to X/);
    expect(server.deleted).toEqual([]);
    await userEvent.click(within(report).getByRole("button", { name: "Sign in to X again" }));
    expect(await screen.findByTestId("api-wizard")).toBeInTheDocument();
    expect(rig.platform.memory.secrets.has(`x-api:session:${ACCOUNT.key}`)).toBe(false);
  });

  it("resumes after an app restart and deletes nothing twice", async () => {
    const rig = makeRig(server);
    seedConnected(rig);
    rig.clock.hold = true;
    const first = await renderDelete(rig);
    await openApi();
    await toConfirm();
    await typeAndStart("delete 3 posts");
    await waitFor(() => expect(server.deleted.length).toBe(1));
    await userEvent.click(await screen.findByTestId("run-stop"));
    await screen.findByTestId("run-report");
    const doneBefore = [...server.deleted];
    first.unmount();

    // A new app instance on the same files and keychain.
    const snap = snapshot(rig.platform);
    const rig2 = makeRig(server, { files: snap.files });
    for (const [k, v] of snap.secrets) rig2.platform.memory.secrets.set(k, v);
    await renderDelete(rig2);
    await openApi();
    expect(await screen.findByTestId("resume-banner")).toHaveTextContent("1 post was already deleted and 2 are left");
    expect(screen.getByTestId("review-counts")).toHaveTextContent("1 post, 1 reply");
    await toConfirm();
    // The phrase is for what is left, not for the original three.
    await userEvent.click(screen.getByTestId("execute-switch"));
    await userEvent.type(screen.getByTestId("confirm-input"), "delete 3 posts");
    expect(screen.getByTestId("start-delete")).toBeDisabled();
    await userEvent.clear(screen.getByTestId("confirm-input"));
    await userEvent.type(screen.getByTestId("confirm-input"), "delete 2 posts");
    await userEvent.click(screen.getByTestId("start-delete"));
    await screen.findByTestId("run-report", undefined, { timeout: 8000 });
    expect([...server.deleted].sort()).toEqual([...IDS]);
    expect(new Set(server.deleted).size).toBe(server.deleted.length);
    expect(doneBefore.length).toBe(1);
  });
});

describe("browser method", () => {
  it("needs the explicit opt-in before anything else is shown", async () => {
    const rig = makeRig(server);
    await renderDelete(rig);
    await userEvent.click(await screen.findByTestId("method-browser-choose"));
    expect(await screen.findByTestId("browser-warning")).toHaveTextContent(/against X's terms of service/);
    expect(screen.queryByTestId("browser-setup")).not.toBeInTheDocument();
    expect(screen.queryByTestId("run-flow")).not.toBeInTheDocument();
    expect(rig.sidecar.commands).toEqual([]);
    await userEvent.click(screen.getByTestId("browser-optin"));
    expect(await screen.findByTestId("browser-setup")).toBeInTheDocument();
  });

  it("signs in in the window, runs with the confirm token and the pace history, and records each item", async () => {
    const rig = makeRig(server);
    rig.sidecar.onRun = (command, emit) => {
      for (const item of command["items"] as Array<{ id: string; kind: string }>) emit({ type: "item", id: item.id, kind: item.kind, status: "done", at: 1_800_000_000 });
      emit({ type: "stopped", reason: "finished", total: 3, done: 3, gone: 0, failed: 0 });
    };
    await renderDelete(rig);
    await userEvent.click(await screen.findByTestId("method-browser-choose"));
    await userEvent.click(await screen.findByTestId("browser-optin"));
    await userEvent.click(await screen.findByTestId("open-sign-in"));
    expect(await screen.findByTestId("browser-signed-in")).toHaveTextContent("@erase_test");
    await toConfirm();
    await typeAndStart("delete 3 posts");
    expect(await screen.findByTestId("run-report", undefined, { timeout: 8000 })).toBeInTheDocument();
    const run = rig.sidecar.commands.find((c) => c["type"] === "run")!;
    expect(run["execute"]).toBe(true);
    expect(run["handle"]).toBe("erase_test");
    expect(String(run["confirmToken"])).toBe(await confirmTokenFor((run["items"] as Array<{ id: string }>).map((i) => i.id), "test-nonce-0123456789abcdef"));
    expect(String(run["confirmToken"])).toMatch(/^v2:3:[0-9a-f]{64}$/);
    expect(run["profileDir"]).toBe("/tmp/erase-test-profile");
    expect(rig.platform.memory.files.has(`accounts/${ACCOUNT.key}/delete/queue-browser.jsonl`)).toBe(true);
    expect(screen.getByTestId("report-done")).toHaveTextContent("3 posts deleted");
    // Never a password, cookie or code in any of our files.
    expect(allFileText(rig.platform)).not.toMatch(/password|cookie/i);
  });

  it("warns when the window is signed in as another account", async () => {
    const rig = makeRig(server);
    rig.sidecar.signInHandle = "someone_else";
    await renderDelete(rig);
    await userEvent.click(await screen.findByTestId("method-browser-choose"));
    await userEvent.click(await screen.findByTestId("browser-optin"));
    await userEvent.click(await screen.findByTestId("open-sign-in"));
    expect(await screen.findByTestId("browser-wrong-account")).toHaveTextContent("@someone_else");
    expect(screen.queryByTestId("run-flow")).not.toBeInTheDocument();
  });

  it("offers to download the browser only on a button press, with progress", async () => {
    const rig = makeRig(server);
    rig.sidecar.installed = false;
    await renderDelete(rig);
    await userEvent.click(await screen.findByTestId("method-browser-choose"));
    await userEvent.click(await screen.findByTestId("browser-optin"));
    const button = await screen.findByTestId("install-browser");
    expect(rig.sidecar.commands.some((c) => c["type"] === "install-browser")).toBe(false);
    expect(screen.getByText(/about 150 MB/)).toBeInTheDocument();
    await userEvent.click(button);
    expect(await screen.findByTestId("open-sign-in")).toBeInTheDocument();
    expect(rig.sidecar.commands.some((c) => c["type"] === "install-browser")).toBe(true);
  });

  it("after a challenge says to stop for today and never offers Continue", async () => {
    const rig = makeRig(server);
    rig.sidecar.onRun = (command, emit) => {
      const first = (command["items"] as Array<{ id: string; kind: string }>)[0]!;
      emit({ type: "item", id: first.id, kind: first.kind, status: "done", at: 1_800_000_000 });
      emit({ type: "stopped", reason: "challenge", code: "browser_challenge", total: 3, done: 1, gone: 0, failed: 0 });
    };
    await renderDelete(rig);
    await userEvent.click(await screen.findByTestId("method-browser-choose"));
    await userEvent.click(await screen.findByTestId("browser-optin"));
    await userEvent.click(await screen.findByTestId("open-sign-in"));
    await screen.findByTestId("browser-signed-in");
    await toConfirm();
    await typeAndStart("delete 3 posts");
    const report = await screen.findByTestId("run-report", undefined, { timeout: 8000 });
    expect(within(report).getByTestId("stop-reason")).toHaveTextContent(/Stop for today/);
    expect(within(report).getByTestId("stop-reason")).toHaveTextContent(/X API method/);
    expect(within(report).queryByTestId("report-continue")).not.toBeInTheDocument();
    expect(screen.queryByTestId("run-continue")).not.toBeInTheDocument();
  });

  it("shows login as a Continue state that resumes the same item", async () => {
    const rig = makeRig(server);
    rig.sidecar.onRun = (command, emit) => {
      emit({ type: "needs-user", reason: "login", code: "browser_login_required", itemId: (command["items"] as Array<{ id: string }>)[0]!.id });
    };
    await renderDelete(rig);
    await userEvent.click(await screen.findByTestId("method-browser-choose"));
    await userEvent.click(await screen.findByTestId("browser-optin"));
    await userEvent.click(await screen.findByTestId("open-sign-in"));
    await screen.findByTestId("browser-signed-in");
    await toConfirm();
    await typeAndStart("delete 3 posts");
    await userEvent.click(await screen.findByTestId("run-continue"));
    await waitFor(() => expect(rig.sidecar.commands.some((c) => c["type"] === "resume")).toBe(true));
    fireEvent.click(screen.getByTestId("run-stop"));
  });
});
