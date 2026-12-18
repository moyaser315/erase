import { CheckCircle2, ExternalLink, Loader2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { CoreError } from "@erase/core";
import { redirectUri } from "@erase/source-x";
import { Button, ErrorMessage, Input } from "../../../components/index.ts";
import { CopyField } from "../CopyField.tsx";
import { FrameRow, ScreenshotFrame } from "../ScreenshotFrame.tsx";
import { strings } from "../strings.ts";
import type { SetupProps } from "../types.ts";
import { loadClientId, loadSession, looksLikeClientId, saveClientId } from "./session.ts";
import { disconnectX, OwnerMismatch, settingsOf, signInWithX } from "./signin.ts";

const w = strings.wizard;
const STEP_COUNT = 5;
const PORTAL = "https://developer.x.com/en/portal/dashboard";
const CONNECTED_APPS = "https://x.com/settings/connected_apps";

type Connected = { username: string; userId: string } | null;

/** The guided setup of the X API method: create an app on X, copy three things, sign in, ownership check. */
export function ApiSetup({ account, archiveAccountId, platform, env, onReady }: SetupProps) {
  const settings = settingsOf(env);
  const [step, setStep] = useState(0);
  const [clientId, setClientId] = useState("");
  const [connected, setConnected] = useState<Connected>(null);
  const [loaded, setLoaded] = useState(false);
  const [signing, setSigning] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [mismatch, setMismatch] = useState<string | null>(null);
  const [disconnecting, setDisconnecting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => {
    let alive = true;
    void (async () => {
      const [id, session] = await Promise.all([loadClientId(platform), loadSession(platform, account.key)]);
      if (!alive) return;
      if (id !== null) {
        setClientId(id);
        setStep(STEP_COUNT - 1);
      }
      if (session?.userId != null && session.username !== null && session.userId === archiveAccountId) {
        setConnected({ username: session.username, userId: session.userId });
      }
      setLoaded(true);
    })();
    return () => {
      alive = false;
    };
  }, [platform, account.key, archiveAccountId]);

  useEffect(() => onReady(connected !== null), [connected, onReady]);

  const signIn = useCallback(async () => {
    setError(null);
    setMismatch(null);
    setNotice(null);
    setSigning(true);
    const controller = new AbortController();
    abort.current = controller;
    try {
      await saveClientId(platform, clientId.trim());
      const result = await signInWithX({ platform, accountKey: account.key, archiveAccountId, env, signal: controller.signal });
      setConnected(result);
    } catch (e) {
      if (e instanceof OwnerMismatch) setMismatch(e.signedInAs);
      else setError(e);
    } finally {
      abort.current = null;
      setSigning(false);
    }
  }, [platform, clientId, account.key, archiveAccountId, env]);

  const disconnect = async (): Promise<void> => {
    setDisconnecting(true);
    try {
      await disconnectX(platform, account.key, env);
      setConnected(null);
      setStep(STEP_COUNT - 1);
      setNotice(w.disconnected);
    } finally {
      setDisconnecting(false);
    }
  };

  const openLink = (url: string) => (): void => void platform.openExternal(url).catch(() => {});

  if (!loaded) return <Loader2 className="size-5 animate-spin text-fg-muted" aria-label="Loading" />;

  if (connected !== null) {
    return (
      <div className="flex flex-col gap-3" data-testid="api-connected">
        <div className="flex items-start gap-3">
          <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-keep" aria-hidden />
          <div>
            <div className="font-bold">{strings.api.connectedAs(connected.username)}</div>
            <p className="text-sm text-fg-muted" data-testid="owner-ok">
              {w.ownerOk(connected.username)}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" onClick={() => void disconnect()} disabled={disconnecting}>
            {disconnecting ? w.disconnecting : w.disconnect}
          </Button>
          <Button variant="ghost" size="sm" onClick={openLink(CONNECTED_APPS)}>
            <ExternalLink /> {w.revoke}
          </Button>
        </div>
      </div>
    );
  }

  const idOk = looksLikeClientId(clientId);
  const s = w.steps;
  const last = step === STEP_COUNT - 1;
  return (
    <div className="flex flex-col gap-4" data-testid="api-wizard">
      <div>
        <h4 className="font-bold">{w.heading}</h4>
        <p className="text-sm text-fg-muted">{w.intro}</p>
      </div>
      <ol className="flex gap-1.5" aria-label={w.stepOf(step + 1, STEP_COUNT)}>
        {Array.from({ length: STEP_COUNT }, (_, i) => (
          <li key={i} className={`h-1.5 flex-1 rounded-full ${i <= step ? "bg-accent" : "bg-surface-2"}`} aria-current={i === step ? "step" : undefined} />
        ))}
      </ol>
      <div className="text-xs font-semibold uppercase tracking-wide text-fg-muted" data-testid="wizard-step">
        {w.stepOf(step + 1, STEP_COUNT)}
      </div>

      {step === 0 && (
        <div className="flex flex-col gap-3">
          <StepHead title={s.create.title} body={s.create.body} />
          <ScreenshotFrame title={s.create.frameTitle} alt={s.create.frameAlt}>
            <FrameRow>{s.create.frameLine1}</FrameRow>
            <FrameRow>{s.create.frameLine2}</FrameRow>
            <FrameRow mark>{`+ ${s.create.frameButton}`}</FrameRow>
          </ScreenshotFrame>
          <div>
            <Button variant="secondary" onClick={openLink(PORTAL)}>
              <ExternalLink /> {s.create.open}
            </Button>
          </div>
        </div>
      )}

      {step === 1 && (
        <div className="flex flex-col gap-3">
          <StepHead title={s.permissions.title} body={s.permissions.body} />
          <ScreenshotFrame title={s.permissions.frameTitle} alt={s.permissions.frameAlt}>
            <FrameRow>{s.permissions.permissionLabel}</FrameRow>
            <FrameRow mark>{s.permissions.permissionValue}</FrameRow>
            <FrameRow>{s.permissions.typeLabel}</FrameRow>
            <FrameRow mark>{s.permissions.typeValue}</FrameRow>
          </ScreenshotFrame>
        </div>
      )}

      {step === 2 && (
        <div className="flex flex-col gap-3">
          <StepHead title={s.callback.title} body={s.callback.body} />
          <ScreenshotFrame title={s.callback.frameTitle} alt={s.callback.frameAlt}>
            <FrameRow>{s.callback.callbackLabel}</FrameRow>
            <FrameRow mark>
              <span dir="ltr">{redirectUri(settings)}</span>
            </FrameRow>
          </ScreenshotFrame>
          <CopyField label={s.callback.callbackLabel} value={redirectUri(settings)} testId="copy-callback" />
          <CopyField label={s.callback.scopesLabel} value={settings.scopes.join(" ")} testId="copy-scopes" />
          <p className="text-xs text-fg-muted">{s.callback.scopesNote}</p>
        </div>
      )}

      {step === 3 && (
        <div className="flex flex-col gap-3">
          <StepHead title={s.clientId.title} body={s.clientId.body} />
          <ScreenshotFrame title={s.clientId.frameTitle} alt={s.clientId.frameAlt}>
            <FrameRow>{s.clientId.frameLine}</FrameRow>
            <FrameRow mark>{s.clientId.label}: ••••••••••••••••••••</FrameRow>
          </ScreenshotFrame>
          <label className="flex flex-col gap-1 text-sm font-semibold">
            {s.clientId.label}
            <Input
              dir="ltr"
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
              placeholder={s.clientId.placeholder}
              autoComplete="off"
              spellCheck={false}
              aria-invalid={clientId !== "" && !idOk}
              data-testid="client-id"
            />
          </label>
          {clientId !== "" && !idOk ? <p className="text-sm text-danger">{s.clientId.invalid}</p> : null}
        </div>
      )}

      {last && (
        <div className="flex flex-col gap-3">
          <StepHead title={s.signIn.title} body={s.signIn.body} />
          {notice !== null ? <p className="text-sm text-fg-muted">{notice}</p> : null}
          {mismatch !== null ? (
            <div role="alert" className="rounded-card border border-danger/40 bg-danger/5 p-4 text-sm" data-testid="owner-mismatch">
              {w.ownerMismatch(mismatch, account.handle)}
            </div>
          ) : null}
          {error !== null ? (
            error instanceof CoreError && error.code === "x_sign_in_failed" && error.message === "timed out" ? (
              <p role="alert" className="text-sm text-danger">
                {s.signIn.timedOut}
              </p>
            ) : (
              <ErrorMessage error={error} />
            )
          ) : null}
          {signing ? (
            <div className="flex items-center gap-3" data-testid="signing-in">
              <Loader2 className="size-5 animate-spin text-accent" aria-hidden />
              <span className="text-sm">{s.signIn.waiting}</span>
              <Button variant="ghost" size="sm" onClick={() => abort.current?.abort()}>
                {s.signIn.cancel}
              </Button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <Button onClick={() => void signIn()} disabled={!idOk} data-testid="sign-in">
                {s.signIn.button}
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setStep(3)}>
                {w.changeId}
              </Button>
            </div>
          )}
        </div>
      )}

      {!last && (
        <div className="flex gap-2">
          <Button variant="secondary" onClick={() => setStep((n) => Math.max(0, n - 1))} disabled={step === 0}>
            {w.back}
          </Button>
          <Button onClick={() => setStep((n) => n + 1)} disabled={step === 3 && !idOk} data-testid="wizard-next">
            {w.next}
          </Button>
        </div>
      )}
    </div>
  );
}

function StepHead({ title, body }: { title: string; body: string }) {
  return (
    <div>
      <h5 className="text-lg font-bold">{title}</h5>
      <p className="text-sm text-fg-muted">{body}</p>
    </div>
  );
}
