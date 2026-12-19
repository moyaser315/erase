import { useLocation, useNavigate } from "react-router-dom";
import { Badge } from "../../components/ui/badge.tsx";
import { SOURCES } from "../../sources/registry.ts";
import { ARCHIVE_PATH, GUIDE_PATH, WELCOME_PATH } from "./flow.ts";
import { OnboardingFrame } from "./OnboardingFrame.tsx";
import { useOnboardingStore, type PlatformNext } from "./store.ts";
import { strings } from "./strings.ts";

/**
 * Step 2: "Choose a platform". The flow skips it while one platform is enabled (see `useStartFlow`), but
 * the route stays and lists every platform from the source registry; the others show as coming soon.
 */
export function ChoosePlatformScreen() {
  const navigate = useNavigate();
  const location = useLocation();
  const next = (location.state as { next?: PlatformNext } | null)?.next ?? "archive";

  function choose(id: string): void {
    useOnboardingStore.store.getState().setSource(id);
    navigate(next === "guide" ? GUIDE_PATH : ARCHIVE_PATH);
  }

  return (
    <OnboardingFrame testId="area-onboarding-platform" title={strings.platformTitle} intro={strings.platformHint} backTo={WELCOME_PATH}>
      <ul className="flex flex-col gap-2">
        {SOURCES.map((source) => {
          const Icon = source.icon;
          return (
            <li key={source.id}>
              <button
                type="button"
                disabled={!source.enabled}
                onClick={() => choose(source.id)}
                className="flex w-full cursor-pointer items-center gap-3 rounded-card border border-line bg-surface px-4 py-3.5 text-left transition-colors hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:bg-surface"
              >
                <span className="flex size-6 items-center justify-center" style={{ color: source.accent }} aria-hidden>
                  <Icon className="size-5" />
                </span>
                <span className="flex-1 text-base font-semibold">{source.name}</span>
                {source.enabled ? null : <Badge>{strings.comingSoon}</Badge>}
              </button>
            </li>
          );
        })}
      </ul>
    </OnboardingFrame>
  );
}
