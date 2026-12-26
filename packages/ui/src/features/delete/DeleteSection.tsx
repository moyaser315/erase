import { archiveView, type CleanupMethod, type DeleteSelection, type QueueEntry, type SourceDefinition } from "@erase/core";
import { ExternalLink } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Card, EmptyState } from "../../components/index.ts";
import { DEFAULT_SPEED, loadDeletionSpeed, type DeletionSpeed } from "../../areas/settings/deletion-speed.ts";
import { sourceRegistry } from "../../sources/engine.ts";
import { useApp, useServices, type AccountRef } from "../../state/index.ts";
import { Switch } from "../../components/index.ts";
import { browserAdapter } from "./browser/adapter.ts";
import { browserMethod, BROWSER_SOURCES } from "./browser/method.ts";
import { BrowserSetup } from "./browser/Setup.tsx";
import { MethodCard } from "./MethodCard.tsx";
import { RunFlow } from "./RunFlow.tsx";
import { strings } from "./strings.ts";
import type { DeleteEnv, DeleteSelectionProps, MethodAdapter } from "./types.ts";
import { xApiAdapter } from "./x-api/adapter.ts";
import { clearSession, loadSession } from "./x-api/session.ts";
import { disconnectX } from "./x-api/signin.ts";
import { ApiSetup } from "./x-api/Wizard.tsx";

export interface DeleteSectionProps {
  account: AccountRef;
  selection: DeleteSelectionProps;
  /** Tests only: fake X endpoint, clock, profile folder. */
  env?: DeleteEnv;
}

const ADAPTERS: Record<string, MethodAdapter> = { api: xApiAdapter, browser: browserAdapter };

interface Offered {
  method: CleanupMethod;
  adapter: MethodAdapter;
}

/** The methods this source offers: its own `cleanup` entries that this app can drive, plus the browser where the helper supports it. */
function offered(source: SourceDefinition, speed: DeletionSpeed): Offered[] {
  const list: Offered[] = [];
  for (const method of source.cleanup) {
    const adapter = ADAPTERS[method.kind === "api" ? "api" : method.kind === "browser" ? "browser" : ""];
    if (adapter !== undefined && (method.kind === "api" || method.kind === "browser")) list.push({ method, adapter });
  }
  if (!list.some((o) => o.adapter.kind === "browser") && BROWSER_SOURCES.includes(source.id)) {
    list.push({ method: browserMethod(source.name, speed), adapter: browserAdapter });
  }
  return list.sort((a, b) => Number(b.adapter.kind === "api") - Number(a.adapter.kind === "api"));
}

const NO_ENV: DeleteEnv = {};

/** The delete part of Clean up: method cards, the guided setup, the dry run, the confirmation and the run. */
export function DeleteSection({ account, selection: marked, env = NO_ENV }: DeleteSectionProps) {
  const services = useServices();
  const platform = services.platform;
  const analysis = useApp((s) => s.analysis);
  const archive = analysis?.archive ?? null;
  const source = useMemo(() => sourceRegistry.find(account.sourceId) ?? null, [account.sourceId]);
  const [speed, setSpeed] = useState<DeletionSpeed>(DEFAULT_SPEED);
  const [choice, setChoice] = useState<string | null>(null);
  const [ready, setReady] = useState<Record<string, boolean>>({});
  const [riskAccepted, setRiskAccepted] = useState(false);
  const [setupKey, setSetupKey] = useState(0);
  const [connected, setConnected] = useState<string | null>(null);

  useEffect(() => {
    void loadDeletionSpeed(platform.files).then(setSpeed);
  }, [platform]);
  useEffect(() => {
    void loadSession(platform, account.key).then((s) => setConnected(s?.username ?? null));
  }, [platform, account.key, setupKey, ready]);

  const ids = marked.ids;
  const selection = useMemo<DeleteSelection | null>(() => {
    if (archive === null) return null;
    const kinds = new Map(archive.posts.map((p) => [p.id, p.kind]));
    return {
      account_id: archive.account?.id ?? null,
      items: ids.flatMap((id) => {
        const kind = kinds.get(id);
        return kind === undefined ? [] : [{ id, kind }];
      }),
    };
  }, [archive, ids]);
  const view = useMemo(() => (archive === null ? null : archiveView(archive)), [archive]);
  const methods = useMemo(() => (source === null ? [] : offered(source, speed)), [source, speed]);

  const setReadyFor = useCallback((id: string) => (value: boolean) => setReady((r) => (r[id] === value ? r : { ...r, [id]: value })), []);
  const readyApi = useMemo(() => setReadyFor("api"), [setReadyFor]);
  const readyBrowser = useMemo(() => setReadyFor("browser"), [setReadyFor]);

  const heading = (
    <h2 id="cleanup-delete" className="text-xl font-bold">
      {strings.heading}
    </h2>
  );
  const wrap = (body: React.ReactNode) => (
    <section aria-labelledby="cleanup-delete" data-testid="cleanup-delete" className="flex flex-col gap-3">
      {heading}
      {body}
    </section>
  );

  if (source === null || archive === null || selection === null || view === null) {
    return wrap(<EmptyState title={strings.noSelectionTitle} description={strings.noArchive} />);
  }
  if (selection.items.length === 0) {
    return wrap(<EmptyState title={strings.noSelectionTitle} description={strings.noSelectionBody} />);
  }

  const chosen = methods.find((m) => m.adapter.id === choice) ?? null;
  const input = { selection, view, entries: [] as QueueEntry[], settings: env.xSettings };

  const signInAgain = async (): Promise<void> => {
    await clearSession(platform, account.key);
    setReady((r) => ({ ...r, api: false }));
    setSetupKey((k) => k + 1);
    setChoice("api");
  };
  const disconnect = async (): Promise<void> => {
    await disconnectX(platform, account.key, env);
    setReady((r) => ({ ...r, api: false }));
    setSetupKey((k) => k + 1);
  };

  return wrap(
    <Card className="flex flex-col gap-5">
      <p className="text-sm text-fg-muted">{strings.intro}</p>
      <div className="grid gap-3 md:grid-cols-2">
        {methods.map(({ method, adapter }) => {
          const unavailable = adapter.unavailable(platform, env);
          const estimate = unavailable === null ? method.estimate?.(input) : undefined;
          if (adapter.kind === "api") {
            return (
              <MethodCard
                key={method.id}
                kind="api"
                testId="method-api"
                title={strings.api.title}
                tagline={strings.api.tagline}
                recommended={strings.recommended}
                selected={choice === adapter.id}
                unavailable={unavailable}
                status={connected !== null ? strings.api.connectedAs(connected) : strings.api.notConnected}
                chooseLabel={strings.api.choose}
                selectedLabel={strings.api.chosen}
                onChoose={() => setChoice(adapter.id)}
              >
                <p>{strings.api.summary}</p>
                {estimate !== undefined ? (
                  <>
                    <p className="font-semibold" data-testid="api-cost">{strings.api.cost(estimate.costLowUsd, estimate.costHighUsd)}</p>
                    <p data-testid="api-time">{strings.api.time(estimate.durationS)}</p>
                    <p className="text-xs text-fg-muted">
                      {strings.api.priceNote(estimate.pricesVerified)}{" "}
                      <button
                        type="button"
                        className="inline-flex cursor-pointer items-center gap-1 text-accent underline"
                        onClick={() => void platform.openExternal(estimate.pricingUrl).catch(() => {})}
                      >
                        {strings.api.priceLink} <ExternalLink className="size-3" aria-hidden />
                      </button>
                    </p>
                  </>
                ) : null}
                <p className="text-fg-muted">{strings.api.needsApp}</p>
              </MethodCard>
            );
          }
          return (
            <MethodCard
              key={method.id}
              kind="browser"
              testId="method-browser"
              title={strings.browser.title}
              tagline={strings.browser.tagline}
              recommended={undefined}
              selected={choice === adapter.id}
              unavailable={unavailable}
              status={ready["browser"] === true ? strings.browser.signedInAs(account.handle) : strings.browser.notConnected}
              chooseLabel={strings.browser.choose}
              selectedLabel={strings.api.chosen}
              onChoose={() => setChoice(adapter.id)}
            >
              <p>{strings.browser.summary}</p>
              <p className="font-semibold">{strings.browser.cost}</p>
              {estimate !== undefined ? <p data-testid="browser-time">{strings.browser.time(estimate.durationS)}</p> : null}
            </MethodCard>
          );
        })}
      </div>

      {chosen !== null ? (
        <div className="flex flex-col gap-5 border-t border-line pt-5" data-testid={`panel-${chosen.adapter.id}`}>
          {chosen.adapter.kind === "browser" && !riskAccepted ? (
            <div className="flex flex-col gap-3 rounded-card border border-borderline/50 bg-borderline/10 p-4" data-testid="browser-warning">
              <h4 className="font-bold">{strings.warning.title}</h4>
              <p className="text-sm">{strings.warning.body}</p>
              <p className="text-sm font-semibold">{strings.warning.alternative}</p>
              <label className="flex items-start gap-3 text-sm font-semibold">
                <Switch checked={riskAccepted} onCheckedChange={setRiskAccepted} aria-label={strings.warning.checkbox} data-testid="browser-optin" className="mt-0.5" />
                <span>{strings.warning.checkbox}</span>
              </label>
            </div>
          ) : null}
          {chosen.adapter.kind === "api" ? (
            <ApiSetup
              key={`api-${setupKey}`}
              account={account}
              archiveAccountId={archive.account?.id ?? null}
              platform={platform}
              env={env}
              onReady={readyApi}
            />
          ) : riskAccepted ? (
            <BrowserSetup account={account} archiveAccountId={archive.account?.id ?? null} platform={platform} env={env} onReady={readyBrowser} />
          ) : null}
          {ready[chosen.adapter.id] === true && (chosen.adapter.kind === "api" || riskAccepted) ? (
            <RunFlow
              account={account}
              source={source}
              method={chosen.method}
              adapter={chosen.adapter}
              archive={archive}
              selection={selection}
              view={view}
              env={env}
              riskAccepted={chosen.adapter.kind === "browser" && riskAccepted}
              onSignInAgain={() => void signInAgain()}
              onDisconnect={() => void disconnect()}
            />
          ) : null}
        </div>
      ) : (
        <p className="text-sm text-fg-muted">{strings.sectionWays}</p>
      )}
    </Card>,
  );
}
