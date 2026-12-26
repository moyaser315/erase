import { CoreError, prepareDeletionRun, systemClock, type RunProgress, type RunState } from "@erase/core";
import { countsFrom } from "../run/counts.ts";
import { START_VIEW, type MethodAdapter, type RunView, type StartContext, type StartedRun } from "../types.ts";
import { loadClientId, loadSession, tokenSaver } from "./session.ts";
import { fetcherFor, settingsOf } from "./signin.ts";

export const xApiAdapter: MethodAdapter = {
  id: "api",
  kind: "api",
  unavailable: () => null,
  start,
};

/** Runner status and wait to what the screen shows. A wait for X's limit is a normal state, not an error. */
export function phaseOf(progress: Pick<RunProgress, "status" | "waitingUntil">): RunView["phase"] {
  if (progress.status === "paused") return "paused";
  return progress.waitingUntil !== null ? "waiting-limit" : "running";
}

async function start(ctx: StartContext): Promise<StartedRun> {
  const { platform, account, queue, view, selection } = ctx;
  const [clientId, session] = await Promise.all([loadClientId(platform), loadSession(platform, account.key)]);
  if (clientId === null) throw new CoreError("x_credentials_missing", "no client id");
  if (session === null) throw new CoreError("x_sign_in_required", "not signed in");
  const create = ctx.method.createRunner;
  if (create === undefined) throw new CoreError("delete_unexpected_error", "this method cannot run");

  // Checks the phrase, the execute flag and the selection, writes the backup, queues the posts. Nothing is sent yet.
  const prepared = await prepareDeletionRun({
    selection,
    view,
    queue,
    method: "api",
    execute: ctx.execute,
    typedPhrase: ctx.typedPhrase,
    confirmedSelection: ctx.confirmedSelection,
    backup: ctx.backup,
  });
  const selected = prepared.selectedIds;
  let last: RunView = { ...START_VIEW, phase: "running", ...countsFrom(queue, selected) };
  const push = (patch: Partial<RunView>): void => {
    last = { ...last, ...patch };
    ctx.report(patch);
  };
  push(last);
  const settings = ctx.env.xSettings;
  let runner;
  try {
    runner = create.call(ctx.method, {
      prepared,
      view,
      clock: ctx.env.clock ?? systemClock,
      fetcher: fetcherFor(platform, settingsOf(ctx.env)),
      session: { credentials: { clientId }, token: session.token, onToken: tokenSaver(platform, account.key) },
      ...(settings === undefined ? {} : { settings }),
      ...(ctx.env.random === undefined ? {} : { random: ctx.env.random }),
      onProgress: (p) =>
        push({
          phase: phaseOf(p),
          done: p.done,
          gone: p.gone,
          failed: p.failed,
          remaining: p.remaining,
          etaS: p.etaS,
          spentUsd: p.spentUsd,
          waitingUntil: p.waitingUntil,
          stopCode: null,
        }),
    });
  } catch (error) {
    await prepared.release();
    throw error;
  }
  const active = runner;
  const finished = active.run().then((state: RunState): RunView => {
    const phase = state.status === "finished" ? "finished" : state.status === "stopped" ? "stopped" : "halted";
    push({ ...countsFrom(queue, selected), phase, stopCode: state.stopCode, waitingUntil: null, etaS: null });
    return last;
  });
  return { controls: { pause: () => active.pause(), resume: () => active.resume(), stop: () => active.cancel() }, finished };
}
