import { CoreError, NO_RATE, prepareDeletionRun, type QueueEntry } from "@erase/core";
import { loadDeletionSpeed, toBrowserSettings } from "../../../areas/settings/deletion-speed.ts";
import { countsFrom } from "../run/counts.ts";
import { START_VIEW, type MethodAdapter, type RunView, type StartContext, type StartedRun } from "../types.ts";
import { strings } from "../strings.ts";
import { sharedSidecar } from "./client.ts";
import { resolveProfileDir } from "./connection.ts";
import { confirmTokenFor } from "./protocol.ts";

const DAY_S = 86_400;

export const browserAdapter: MethodAdapter = {
  id: "browser",
  kind: "browser",
  unavailable: (platform) => (platform.sidecar === undefined ? strings.browser.unavailableNoSidecar : null),
  start,
};

async function start(ctx: StartContext): Promise<StartedRun> {
  const { platform, queue, view, selection } = ctx;
  const prepared = await prepareDeletionRun({
    selection,
    view,
    queue,
    method: "browser",
    execute: ctx.execute,
    typedPhrase: ctx.typedPhrase,
    confirmedSelection: ctx.confirmedSelection,
    riskAccepted: ctx.riskAccepted,
    backup: ctx.backup,
  });
  const selected = prepared.selectedIds;
  let client;
  try {
    const profileDir = await resolveProfileDir(platform, ctx.env.profileDir);
    if (profileDir === null) throw new CoreError("delete_unexpected_error", "no profile folder");
    client = await sharedSidecar(platform);
    const pending = queue.entries().filter((e) => e.state === "pending" && selected.includes(e.id));
    const order = new Map(selected.map((id, i) => [id, i]));
    pending.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
    const items = pending.flatMap((e) => {
      const post = view.posts.get(e.id);
      return post === undefined ? [] : [{ id: e.id, kind: post.kind }];
    });
    const speed = await loadDeletionSpeed(platform.files);
    const history = queue
      .requests(ctx.now() / 1000 - DAY_S)
      .filter((r) => r.kind === "browser_action" && (r.outcome === "ok" || r.outcome === "gone"))
      .map((r) => r.at);
    return run({ ctx, client, items, selected, profileDir, speed, history, release: () => prepared.release() });
  } catch (error) {
    await prepared.release();
    throw error;
  }
}

function run(args: {
  ctx: StartContext;
  client: Awaited<ReturnType<typeof sharedSidecar>>;
  items: Array<{ id: string; kind: "post" | "reply" | "repost" }>;
  selected: readonly string[];
  profileDir: string;
  speed: Awaited<ReturnType<typeof loadDeletionSpeed>>;
  history: number[];
  release: () => Promise<void>;
}): StartedRun {
  const { ctx, client, items, selected } = args;
  const queue = ctx.queue;
  let last: RunView = { ...START_VIEW, phase: "running", ...countsFrom(queue, selected) };
  const push = (patch: Partial<RunView>): void => {
    last = { ...last, ...patch };
    ctx.report(patch);
  };
  // Queue writes happen in event order, and the end of the run waits for all of them.
  let chain: Promise<void> = Promise.resolve();
  const enqueue = (work: () => Promise<void>): void => {
    chain = chain.then(work).catch(() => {});
  };

  let settle: (view: RunView) => void = () => {};
  const finished = new Promise<RunView>((resolve) => {
    settle = resolve;
  });
  let over = false;
  let off: () => void = () => {};
  let watch: ReturnType<typeof setInterval> | null = null;
  const finish = async (phase: RunView["phase"], stopCode: string | null): Promise<void> => {
    if (over) return;
    over = true;
    off();
    if (watch !== null) clearInterval(watch);
    await args.release().catch(() => {});
    push({ ...countsFrom(queue, selected), phase, stopCode, waitingUntil: null, needsUser: null });
    settle(last);
  };

  off = client.on((event) => {
    switch (event.type) {
      case "item": {
        if (event.status !== "done" && event.status !== "gone" && event.status !== "failed") return;
        const { id, status, code, at } = event;
        enqueue(async () => {
          const entry: QueueEntry | undefined = queue.get(id);
          if (entry === undefined) return;
          await queue.save({ ...entry, state: status, error: status === "failed" ? (safeCode(code) ?? "browser_failed") : null, attempts: entry.attempts + 1 });
          await queue.logRequest({
            at,
            kind: "browser_action",
            outcome: status === "done" ? "ok" : status === "gone" ? "gone" : "failed",
            http_status: null,
            rate: NO_RATE,
            billed_items: 0,
          });
          push(countsFrom(queue, selected));
        });
        return;
      }
      case "progress": {
        const phase = event.state === "paused" ? "paused" : event.state === "waiting-user" ? "waiting-user" : event.state === "waiting-pace" ? "waiting-pace" : "running";
        push({
          phase,
          waitingUntil: event.state === "waiting-pace" && event.nextActionAt !== undefined ? event.nextActionAt / 1000 : null,
          ...(phase === "waiting-user" ? {} : { needsUser: null }),
        });
        return;
      }
      case "needs-user":
        push({ phase: "waiting-user", needsUser: event.reason });
        return;
      case "error":
        // A command error (not confirmed, no browser, ...): the run cannot go on.
        enqueue(() => finish("halted", event.code));
        return;
      case "stopped": {
        const reason = event.reason;
        enqueue(() => finish(reason === "finished" ? "finished" : reason === "user" ? "stopped" : "halted", reason === "finished" || reason === "user" ? null : reason));
        return;
      }
      default:
        return;
    }
  });
  // A sidecar that dies mid-run ends the run too.
  watch = setInterval(() => {
    if (!client.running) enqueue(() => finish("halted", "browser_failed"));
  }, 1000);

  void (async () => {
    try {
      await client.send({
        type: "run",
        source: ctx.source.id,
        handle: ctx.account.handle,
        profileDir: args.profileDir,
        preferChrome: true,
        items,
        settings: toBrowserSettings(args.speed),
        execute: ctx.execute,
        confirmToken: await confirmTokenFor(items.map((i) => i.id), client.ready.nonce),
        history: args.history,
      });
    } catch {
      enqueue(() => finish("halted", "browser_failed"));
    }
  })();

  return {
    controls: {
      pause: () => void client.send({ type: "pause" }),
      resume: () => void client.send({ type: "resume" }),
      stop: () => void client.send({ type: "stop" }),
    },
    finished,
  };
}

/** Queue error codes are `[a-z_]{1,60}`; anything else becomes a generic one. */
function safeCode(code: string | undefined): string | null {
  return code !== undefined && /^[a-z_]{1,60}$/.test(code) ? code : null;
}
