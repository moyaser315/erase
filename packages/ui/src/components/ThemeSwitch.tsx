import { Monitor, Moon, Sun, type LucideIcon } from "lucide-react";
import { useCallback, useEffect, type KeyboardEvent } from "react";
import { usePlatform } from "../platform/context.tsx";
import {
  APPEARANCE_FILE,
  getThemePreference,
  parsePreference,
  setThemePreference,
  useThemeSetting,
  type ThemePreference,
} from "../theme/preference.ts";
import { cn } from "../lib/cn.ts";
import { shellStrings as t } from "./shell.strings.ts";

const OPTIONS: Array<{ id: ThemePreference; icon: LucideIcon; label: string }> = [
  { id: "system", icon: Monitor, label: t.theme.system },
  { id: "light", icon: Sun, label: t.theme.light },
  { id: "dark", icon: Moon, label: t.theme.dark },
];

/** Applies the choice and saves it to `settings/appearance.json`. */
export function useThemePreference(): [ThemePreference, (next: ThemePreference) => void] {
  const platform = usePlatform();
  const { preference } = useThemeSetting();
  const set = useCallback(
    (next: ThemePreference) => {
      setThemePreference(next);
      void platform.files.writeText(APPEARANCE_FILE, JSON.stringify({ version: 1, theme: next }), { atomic: true }).catch(() => undefined);
    },
    [platform],
  );
  return [preference, set];
}

/** Reads the saved choice once; the sync cache already put the right theme on screen. The shell mounts it. */
export function useThemeFileSync(): void {
  const platform = usePlatform();
  useEffect(() => {
    let cancelled = false;
    void platform.files
      .readText(APPEARANCE_FILE)
      .then((text) => {
        if (cancelled || text === null) return;
        const saved = parsePreference((JSON.parse(text) as { theme?: unknown }).theme);
        if (saved !== getThemePreference()) setThemePreference(saved);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [platform]);
}

export interface ThemeSwitchProps {
  /** `compact`: three icon buttons (sidebar). `labeled`: icons with words (Settings > Appearance). */
  variant?: "compact" | "labeled";
  className?: string;
}

/** System / Light / Dark, as one segmented control with arrow-key navigation. */
export function ThemeSwitch({ variant = "compact", className }: ThemeSwitchProps) {
  const [preference, setPreference] = useThemePreference();
  const labeled = variant === "labeled";
  const onKey = (event: KeyboardEvent<HTMLDivElement>): void => {
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
    if (step === 0) return;
    event.preventDefault();
    const index = OPTIONS.findIndex((o) => o.id === preference);
    const next = OPTIONS[(index + step + OPTIONS.length) % OPTIONS.length]!;
    setPreference(next.id);
    (event.currentTarget.querySelector(`[data-theme-option="${next.id}"]`) as HTMLElement | null)?.focus();
  };
  return (
    <div
      role="radiogroup"
      aria-label={t.theme.label}
      onKeyDown={onKey}
      data-testid="theme-switch"
      className={cn("inline-flex gap-0.5 rounded-[10px] bg-surface-2 p-0.5", className)}
    >
      {OPTIONS.map(({ id, icon: Icon, label }) => {
        const active = preference === id;
        return (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={labeled ? undefined : label}
            tabIndex={active ? 0 : -1}
            data-theme-option={id}
            data-testid={`theme-${id}`}
            title={label}
            onClick={() => setPreference(id)}
            className={cn(
              "inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition-colors duration-150",
              labeled ? "h-8 px-3" : "size-7",
              active ? "bg-surface text-fg shadow-sm" : "text-fg-muted hover:text-fg",
            )}
          >
            <Icon className="size-3.5" aria-hidden />
            {labeled ? label : null}
          </button>
        );
      })}
    </div>
  );
}
