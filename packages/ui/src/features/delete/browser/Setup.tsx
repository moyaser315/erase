import { CheckCircle2, Loader2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button, Progress } from "../../../components/index.ts";
import { strings } from "../strings.ts";
import type { SetupProps } from "../types.ts";
import { clearConnection, loadConnection, resolveProfileDir, saveConnection } from "./connection.ts";
import { browserStatus, installBrowser, openSignIn } from "./signin.ts";

const b = strings.browserSetup;
const same = (a: string, c: string): boolean => a.toLowerCase() === c.toLowerCase();

type Stage = "checking" | "failed" | "no-profile" | "needs-browser" | "installing" | "ready";

/** Install the browser if needed (only on a button press), then the user signs in in the window that opens. */
export function BrowserSetup({ account, platform, env, onReady }: SetupProps) {
  const [stage, setStage] = useState<Stage>("checking");
  const [percent, setPercent] = useState<number | null>(null);
  const [installNote, setInstallNote] = useState("");
  const [signedIn, setSignedIn] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(false);
  const [closed, setClosed] = useState(false);
  const [wrong, setWrong] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        if ((await resolveProfileDir(platform, env.profileDir)) === null) return alive && setStage("no-profile");
        const status = await browserStatus(platform, account.sourceId);
        const saved = await loadConnection(platform, account.key);
        if (!alive) return;
        if (saved !== null && same(saved.handle, account.handle)) setSignedIn(saved.handle);
        setStage(status.hasBrowser ? "ready" : "needs-browser");
      } catch {
        if (alive) setStage("failed");
      }
    })();
    return () => {
      alive = false;
    };
  }, [platform, env.profileDir, account.sourceId, account.key, account.handle]);

  useEffect(() => onReady(signedIn !== null), [signedIn, onReady]);

  const install = useCallback(async () => {
    setStage("installing");
    try {
      await installBrowser(platform, (p, message) => {
        setPercent(p);
        setInstallNote(message);
      });
      setStage("ready");
    } catch {
      setStage("needs-browser");
    }
  }, [platform]);

  const signIn = useCallback(async () => {
    setClosed(false);
    setWrong(null);
    setWaiting(true);
    try {
      const profileDir = await resolveProfileDir(platform, env.profileDir);
      if (profileDir === null) return setStage("no-profile");
      const result = await openSignIn({ platform, sourceId: account.sourceId, profileDir });
      if (result.status === "closed") return setClosed(true);
      if (same(result.handle, account.handle)) {
        await saveConnection(platform, account.key, { handle: result.handle, at: Date.now() });
        setSignedIn(result.handle);
      } else {
        await clearConnection(platform, account.key);
        setSignedIn(null);
        setWrong(result.handle);
      }
    } catch {
      setStage("failed");
    } finally {
      setWaiting(false);
    }
  }, [platform, env.profileDir, account.sourceId, account.key, account.handle]);

  return (
    <div className="flex flex-col gap-3" data-testid="browser-setup">
      <div>
        <h4 className="font-bold">{b.heading}</h4>
        <p className="text-sm text-fg-muted">{b.intro}</p>
      </div>
      {stage === "checking" && (
        <div className="flex items-center gap-2 text-sm text-fg-muted">
          <Loader2 className="size-4 animate-spin" aria-hidden /> {b.checking}
        </div>
      )}
      {stage === "failed" && <p role="alert" className="text-sm text-danger">{b.helperFailed}</p>}
      {stage === "no-profile" && <p role="alert" className="text-sm text-danger">{strings.browser.unavailableNoProfile}</p>}
      {stage === "needs-browser" && (
        <div className="flex flex-col gap-2">
          <p className="text-sm">{b.needsBrowser}</p>
          <div>
            <Button onClick={() => void install()} data-testid="install-browser">
              {b.install}
            </Button>
          </div>
        </div>
      )}
      {stage === "installing" && (
        <div className="flex flex-col gap-2" data-testid="installing">
          <Progress value={percent === null ? null : percent / 100} label={b.installing} />
          <p className="text-sm text-fg-muted">{installNote || b.installing}</p>
        </div>
      )}
      {stage === "ready" && (
        <div className="flex flex-col gap-3">
          {signedIn !== null ? (
            <div className="flex items-center gap-2" data-testid="browser-signed-in">
              <CheckCircle2 className="size-5 text-keep" aria-hidden />
              <span className="font-semibold">{b.signedIn(signedIn)}</span>
            </div>
          ) : null}
          {wrong !== null ? (
            <p role="alert" className="rounded-card border border-danger/40 bg-danger/5 p-3 text-sm" data-testid="browser-wrong-account">
              {b.wrongAccount(wrong, account.handle)}
            </p>
          ) : null}
          {closed ? <p className="text-sm text-fg-muted">{b.closed}</p> : null}
          {waiting ? (
            <div className="flex items-center gap-2 text-sm" data-testid="browser-waiting">
              <Loader2 className="size-4 animate-spin text-accent" aria-hidden /> {b.waiting}
            </div>
          ) : (
            <div>
              <Button variant={signedIn === null ? "primary" : "secondary"} onClick={() => void signIn()} data-testid="open-sign-in">
                {signedIn === null ? b.open : b.again}
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
