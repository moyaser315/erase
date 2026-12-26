import { ShieldCheck } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  confirmationPhrase,
  DeletionQueue,
  retryFailed,
  selectionHash,
  type ArchiveView,
  type CleanupMethod,
  type DeleteSelection,
  type IdCheck,
  type Post,
  type QueueEntry,
  type SourceArchive,
  type SourceDefinition,
} from "@erase/core";
import { Button, ErrorMessage, Input, Switch, type ErrorActionKind } from "../../components/index.ts";
import { useServices, type AccountRef } from "../../state/index.ts";
import { DryRunList } from "./DryRunList.tsx";
import { Report } from "./Report.tsx";
import { RunPanel } from "./RunPanel.tsx";
import { isActive, runSlot, setAwake, startRun, useRunSlot } from "./run/registry.ts";
import { PlatformQueueStorage, writeBackup } from "./storage.ts";
import { strings } from "./strings.ts";
import type { DeleteEnv, MethodAdapter } from "./types.ts";

export interface RunFlowProps {
  account: AccountRef;
  source: SourceDefinition;
  method: CleanupMethod;
  adapter: MethodAdapter;
  archive: SourceArchive;
  selection: DeleteSelection;
  view: ArchiveView;
  env: DeleteEnv;
  /** The user ticked the browser warning (always `false` for the API). */
  riskAccepted: boolean;
  /** Sign in again (after an expired or refused sign-in). */
  onSignInAgain(): void;
  onDisconnect(): void;
  onFinished?(): void;
}

const REVOKE_URL = "https://x.com/settings/connected_apps";

/**
 * Dry run list, typed confirmation, backup, background run and report, for any method. Nothing is sent until the
 * execute switch is on and the exact phrase is typed; the core checks both again and the UI has no other way in.
 */
export function RunFlow(props: RunFlowProps) {
  const { account, source, method, adapter, archive, selection, view, env } = props;
  const services = useServices();
  const platform = services.platform;
  const store = useMemo(() => runSlot(platform, account.key, adapter.id), [platform, account.key, adapter.id]);
  const slot = useRunSlot(store);
  const now = useMemo(() => env.clock?.now.bind(env.clock) ?? Date.now, [env.clock]);
  const isId: IdCheck = useCallback((v: unknown): v is string => typeof v === "string" && source.ids.isItemId(v), [source]);

  const [entries, setEntries] = useState<QueueEntry[] | null>(null);
  const [stage, setStage] = useState<"review" | "confirm">("review");
  const [execute, setExecute] = useState(false);
  const [typed, setTyped] = useState("");
  const [hash, setHash] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [closed, setClosed] = useState(false);
  const [staleLock, setStaleLock] = useState(false);

  const openQueue = useCallback(
    () => DeletionQueue.open(new PlatformQueueStorage(platform, account.key, adapter.id, { onStaleTakeover: () => setStaleLock(true) }), now, isId),
    [platform, account.key, adapter.id, now, isId],
  );
  const refresh = useCallback(async () => setEntries((await openQueue()).entries()), [openQueue]);
  const phase = slot.view?.phase ?? null;
  useEffect(() => {
    void refresh().catch(() => setEntries([]));
  }, [refresh, phase]);

  const plan = useMemo(() => (entries === null ? null : method.plan?.({ selection, view, entries, settings: env.xSettings }) ?? null), [entries, method, selection, view, env.xSettings]);
  const posts = useMemo(() => new Map<string, Post>(archive.posts.map((p) => [p.id, p])), [archive]);

  // The phrase is typed for this exact selection: when it changes, the confirmation starts over.
  useEffect(() => {
    let alive = true;
    setHash(null);
    void selectionHash(selection).then((h) => alive && setHash(h));
    setExecute(false);
    setTyped("");
    return () => {
      alive = false;
    };
  }, [selection]);

  const total = plan?.steps.length ?? 0;
  const phrase = confirmationPhrase(total);
  const canStart = execute && typed.trim() === phrase && hash !== null && total > 0 && !starting;

  const begin = async (): Promise<void> => {
    if (!canStart || hash === null) return;
    setStarting(true);
    setClosed(false);
    try {
      const queue = await openQueue();
      await startRun({
        services,
        store,
        adapter,
        context: {
          platform,
          account,
          source,
          method,
          archive,
          selection,
          view,
          queue,
          execute,
          typedPhrase: typed,
          confirmedSelection: hash,
          riskAccepted: props.riskAccepted,
          backup: async ({ ids }) => {
            await writeBackup(platform, account.key, source, archive, ids, now());
          },
          env,
          now,
        },
      });
    } finally {
      setStarting(false);
      setExecute(false);
      setTyped("");
    }
  };

  const onAction = (kind: ErrorActionKind): void => {
    if (kind === "sign-in-x" || kind === "connect-x") props.onSignInAgain();
    else if (kind === "retry") store.setState({ error: null });
  };

  const done = slot.view;
  const active = isActive(done);

  if (active && done !== null) {
    return (
      <div className="flex flex-col gap-4">
        {staleLock ? <p className="text-sm text-fg-muted" data-testid="lock-takeover">{strings.confirm.staleLock}</p> : null}
        <RunPanel
          view={done}
          controls={slot.controls}
          awake={slot.awake}
          onAwake={(on) => void setAwake(platform, store, on)}
          now={now}
        />
      </div>
    );
  }

  if (done !== null && !closed) {
    return (
      <Report
        view={done}
        api={adapter.kind === "api"}
        onAction={onAction}
        onContinue={() => {
          store.setState({ view: null });
          setStage("review");
        }}
        onRetryFailed={() =>
          void (async () => {
            await retryFailed(selection, await openQueue());
            store.setState({ view: null });
            await refresh();
          })()
        }
        onDisconnect={props.onDisconnect}
        onRevoke={() => void platform.openExternal(REVOKE_URL).catch(() => {})}
        onClose={() => {
          setClosed(true);
          store.setState({ view: null });
          props.onFinished?.();
        }}
      />
    );
  }

  if (plan === null) return null;

  const finishedBefore = (entries ?? []).filter((e) => (e.state === "done" || e.state === "gone") && posts.has(e.id) && selection.items.some((i) => i.id === e.id)).length;
  const hasPending = (entries ?? []).some((e) => e.state === "pending" && selection.items.some((i) => i.id === e.id));
  const interrupted = finishedBefore > 0 && hasPending;
  const counts = plan.estimate.counts;

  return (
    <div className="flex flex-col gap-4" data-testid="run-flow">
      {slot.error !== null ? <ErrorMessage error={slot.error} onAction={onAction} /> : null}
      {staleLock ? <p className="rounded-card border border-accent/40 bg-accent/5 p-3 text-sm" data-testid="lock-takeover">{strings.confirm.staleLock}</p> : null}
      {interrupted ? (
        <div className="rounded-card border border-accent/40 bg-accent/5 p-4" data-testid="resume-banner">
          <div className="font-bold">{strings.confirm.resumeTitle}</div>
          <p className="text-sm text-fg-muted">{strings.confirm.resumeBody(finishedBefore, total)}</p>
          {stage === "review" ? (
            <Button className="mt-2" size="sm" onClick={() => setStage("confirm")} data-testid="resume-go">
              {strings.confirm.resume}
            </Button>
          ) : null}
        </div>
      ) : null}

      <div>
        <h4 className="text-lg font-bold">{strings.review.heading}</h4>
        <p className="text-sm text-fg-muted">{strings.review.intro}</p>
        <p className="mt-1 text-sm font-semibold" data-testid="review-counts">
          {total === 0 ? strings.review.empty : strings.review.counts(counts.posts, counts.replies, counts.reposts)}
        </p>
        {counts.alreadyFinished > 0 ? <p className="text-sm text-fg-muted">{strings.review.alreadyDone(counts.alreadyFinished)}</p> : null}
      </div>

      {total > 0 ? <DryRunList steps={plan.steps} posts={posts} owner={{ username: account.handle }} sourceId={source.id} /> : null}

      {total > 0 && stage === "review" ? (
        <div className="flex flex-col gap-2">
          <p className="flex items-start gap-2 text-sm text-fg-muted">
            <ShieldCheck className="mt-0.5 size-4 shrink-0 text-keep" aria-hidden /> {strings.review.backupNote}
          </p>
          <div>
            <Button onClick={() => setStage("confirm")} data-testid="to-confirm">
              {strings.review.next}
            </Button>
          </div>
        </div>
      ) : null}

      {total > 0 && stage === "confirm" ? (
        <div className="flex flex-col gap-3 rounded-card border border-danger/40 bg-danger/5 p-4" data-testid="confirm-panel">
          <h4 className="font-bold">{strings.confirm.heading}</h4>
          <p className="text-sm">{strings.confirm.intro}</p>
          <label className="flex items-center gap-3 text-sm font-semibold">
            <Switch checked={execute} onCheckedChange={setExecute} aria-label={strings.confirm.execute} data-testid="execute-switch" />
            {strings.confirm.execute}
          </label>
          {!execute ? <p className="text-sm text-fg-muted">{strings.confirm.executeOff}</p> : null}
          <label className="flex flex-col gap-1 text-sm font-semibold">
            {strings.confirm.typeLabel(phrase)}
            <Input
              dir="ltr"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              placeholder={strings.confirm.placeholder(phrase)}
              autoComplete="off"
              spellCheck={false}
              disabled={!execute}
              data-testid="confirm-input"
            />
          </label>
          <label className="flex items-center gap-3 text-sm">
            <Switch checked={slot.awake} onCheckedChange={(on) => void setAwake(platform, store, on)} aria-label={strings.confirm.keepAwake} data-testid="keep-awake-confirm" />
            {strings.confirm.keepAwake}
          </label>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => setStage("review")}>
              {strings.confirm.back}
            </Button>
            <Button onClick={() => void begin()} disabled={!canStart} className="bg-danger text-white hover:bg-danger/90" data-testid="start-delete">
              {strings.confirm.start(total)}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
