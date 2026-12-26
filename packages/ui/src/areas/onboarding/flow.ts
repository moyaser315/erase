import { useNavigate } from "react-router-dom";
import { SOURCES } from "../../sources/registry.ts";
import type { SourceUiDescriptor } from "../../sources/types.ts";
import { useOnboardingStore, type PlatformNext } from "./store.ts";

/** Routes of the first-run flow. `ARCHIVE_PATH` is also the way to "Open another archive" from anywhere in the app. */
export const WELCOME_PATH = "/welcome";
export const PLATFORM_PATH = "/welcome/platform";
export const GUIDE_PATH = "/welcome/guide";
export const ARCHIVE_PATH = "/welcome/archive";
export const CONFIRM_PATH = "/welcome/confirm";
export const PROCESSING_PATH = "/welcome/processing";

export function enabledSources(): SourceUiDescriptor[] {
  return SOURCES.filter((s) => s.enabled);
}

/**
 * Starts the flow towards the archive guide or the drop zone. While only one platform is enabled the
 * "Choose a platform" step is skipped (its route stays).
 */
export function useStartFlow(): (next: PlatformNext) => void {
  const navigate = useNavigate();
  return (next) => {
    const enabled = enabledSources();
    const only = enabled.length === 1 ? enabled[0] : undefined;
    if (only !== undefined) {
      useOnboardingStore.store.getState().setSource(only.id);
      navigate(next === "guide" ? GUIDE_PATH : ARCHIVE_PATH);
    } else navigate(PLATFORM_PATH, { state: { next } });
  };
}
