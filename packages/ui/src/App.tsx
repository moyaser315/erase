import { useEffect, useMemo, type ReactNode } from "react";
import { runAnalysis } from "./state/analysis.ts";
import { HashRouter, MemoryRouter, Navigate, Outlet, Route, Routes, useLocation } from "react-router-dom";
import { areas } from "./areas/registry.ts";
import { Shell } from "./components/Shell.tsx";
import { shellStrings } from "./components/shell.strings.ts";
import { PlatformProvider } from "./platform/context.tsx";
import type { Platform } from "./platform/types.ts";
import { createServices, ServicesProvider, useApp, type Services, type ServicesOptions } from "./state/services.tsx";

export interface AppProps {
  platform: Platform;
  /** `hash` in the packaged app; `memory` for tests. */
  router?: "hash" | "memory";
  initialPath?: string;
  /** Replace workers or the save delay (tests, development). */
  options?: ServicesOptions;
  /** Use services you built yourself (tests that need to look inside). */
  services?: Services;
}

/** Sends people to the right place: the welcome screen until there is an account, then the story. */
function Gate() {
  const phase = useApp((s) => s.phase);
  const accountId = useApp((s) => s.account);
  const { pathname } = useLocation();
  if (phase === "booting") {
    return (
      <div className="flex h-full items-center justify-center text-fg-muted" role="status">
        {shellStrings.loading}
      </div>
    );
  }
  const onWelcome = pathname === "/welcome" || pathname.startsWith("/welcome/");
  if (accountId === null && !onWelcome) return <Navigate to="/welcome" replace />;
  if (accountId !== null && (pathname === "/" || pathname === "")) return <Navigate to="/story" replace />;
  return <Outlet />;
}

function AppRoutes() {
  return (
    <Routes>
      <Route element={<Gate />}>
        {areas
          .filter((a) => a.fullScreen)
          .flatMap((a) => a.routes)
          .map((r) => (
            <Route key={r.path} path={r.path} element={r.element} />
          ))}
        <Route element={<Shell />}>
          {areas
            .filter((a) => !a.fullScreen)
            .flatMap((a) => a.routes)
            .map((r) => (
              <Route key={r.path} path={r.path} element={r.element} />
            ))}
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

function Lifecycle({ services, children }: { services: Services; children: ReactNode }) {
  useEffect(() => {
    void (async () => {
      await services.app.getState().boot();
      // A reopened account has its posts but no analysis yet (it lives in memory only): read them again.
      const { account, analysis } = services.app.getState();
      if (account !== null && analysis === null) {
        await runAnalysis(services).catch((error: unknown) => console.warn("erase: could not read the posts again", error));
      }
    })();
    const flush = (): void => void services.app.getState().flush();
    const onHide = (): void => {
      if (document.visibilityState === "hidden") flush();
    };
    window.addEventListener("beforeunload", flush);
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      window.removeEventListener("beforeunload", flush);
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onHide);
    };
  }, [services]);
  return <>{children}</>;
}

/** The whole app. Mount it with a platform: `<App platform={tauriPlatform} />`. */
export function App({ platform, router = "hash", initialPath = "/", options, services: given }: AppProps) {
  const services = useMemo(() => given ?? createServices(platform, options), [platform, options, given]);
  const Router = router === "memory" ? MemoryRouter : HashRouter;
  const routerProps = router === "memory" ? { initialEntries: [initialPath] } : {};
  return (
    <PlatformProvider platform={platform}>
      <ServicesProvider services={services}>
        <Lifecycle services={services}>
          <Router {...routerProps}>
            <AppRoutes />
          </Router>
        </Lifecycle>
      </ServicesProvider>
    </PlatformProvider>
  );
}
