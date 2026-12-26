import { useSyncExternalStore } from "react";
import { THEMES, type ThemeMode, type ThemeTokens } from "./modes.ts";

export type ThemePreference = "system" | "light" | "dark";

/** Where the choice is kept in the app data folder. */
export const APPEARANCE_FILE = "settings/appearance.json";
/** A synchronous copy so the right theme is on screen before the first paint. */
const CACHE_KEY = "erase.theme";

export function parsePreference(value: unknown): ThemePreference {
  return value === "light" || value === "dark" || value === "system" ? value : "system";
}

function systemQuery(): MediaQueryList | null {
  return typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia("(prefers-color-scheme: dark)")
    : null;
}

export function resolveTheme(preference: ThemePreference): ThemeMode {
  if (preference === "light" || preference === "dark") return preference;
  return systemQuery()?.matches ? "dark" : "light";
}

function readCache(): ThemePreference {
  try {
    return parsePreference(typeof localStorage === "undefined" ? null : localStorage.getItem(CACHE_KEY));
  } catch {
    return "system";
  }
}

let preference: ThemePreference = readCache();
let resolved: ThemeMode = resolveTheme(preference);
const listeners = new Set<() => void>();

function apply(): void {
  resolved = resolveTheme(preference);
  if (typeof document !== "undefined") {
    document.documentElement.dataset.theme = resolved;
    document.documentElement.style.colorScheme = resolved;
  }
  for (const listener of listeners) listener();
}

/** Applies the cached choice and follows the OS while the choice is "system". Runs when this module loads. */
function init(): void {
  apply();
  systemQuery()?.addEventListener("change", () => {
    if (preference === "system") apply();
  });
}
init();

/** Sets the preference in memory and in the sync cache. Saving to the settings file is `useThemePreference`'s job. */
export function setThemePreference(next: ThemePreference): void {
  preference = next;
  try {
    localStorage.setItem(CACHE_KEY, next);
  } catch {
    // Private mode or no storage: the settings file still has it.
  }
  apply();
}

export function getThemePreference(): ThemePreference {
  return preference;
}

export function getResolvedTheme(): ThemeMode {
  return resolved;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useThemeSetting(): { preference: ThemePreference; resolved: ThemeMode } {
  const p = useSyncExternalStore(subscribe, getThemePreference, getThemePreference);
  const r = useSyncExternalStore(subscribe, getResolvedTheme, getResolvedTheme);
  return { preference: p, resolved: r };
}

/** The tokens of the theme on screen, live. Charts and the share card read their colors from here. */
export function useThemeColors(): ThemeTokens & { mode: ThemeMode } {
  const { resolved: mode } = useThemeSetting();
  return { ...THEMES[mode], mode };
}
