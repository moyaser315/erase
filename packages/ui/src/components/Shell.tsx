import { BookOpen, UserRound, ClipboardCheck, Eraser, Lock, Settings, Tags, type LucideIcon } from "lucide-react";
import { NavLink, Outlet } from "react-router-dom";
import { usePlatform } from "../platform/context.tsx";
import { useApp, useShell, useTasks } from "../state/services.tsx";
import type { StepId } from "../state/shell-store.ts";
import { cn } from "../lib/cn.ts";
import { BackgroundTask } from "./BackgroundTask.tsx";
import { shellStrings as t } from "./shell.strings.ts";
import { Toaster } from "./ui/toaster.tsx";
import { Tooltip, TooltipProvider } from "./ui/tooltip.tsx";
import { useReviewBadge } from "../areas/review/use-review.ts";
import { useRemovalCounter } from "../areas/cleanup/use-removal.tsx";
import { ThemeSwitch, useThemeFileSync } from "./ThemeSwitch.tsx";

const STEPS: Array<{ id: StepId; to: string; icon: LucideIcon }> = [
  { id: "story", to: "/story", icon: BookOpen },
  { id: "topics", to: "/topics", icon: Tags },
  { id: "review", to: "/review", icon: ClipboardCheck },
  { id: "cleanup", to: "/cleanup", icon: Eraser },
];

function linkClass({ isActive }: { isActive: boolean }): string {
  return cn(
    "group flex items-center gap-3 rounded-[10px] px-3 py-2 text-sm font-medium transition-colors duration-150",
    isActive ? "bg-accent/10 text-accent" : "text-fg-muted hover:bg-surface-2 hover:text-fg",
  );
}

function SaveIndicator() {
  const status = useApp((s) => s.saveStatus);
  if (status === "idle") return null;
  const text = status === "saving" || status === "dirty" ? t.saving : status === "error" ? t.saveFailed : t.saved;
  return (
    <div className={cn("px-3 text-xs", status === "error" ? "text-danger" : "text-fg-muted")} role="status" data-testid="save-status">
      {text}
    </div>
  );
}

/** The frame around every screen but onboarding: sidebar with the four steps, counter, privacy badge. */
export function Shell() {
  useReviewBadge();
  useRemovalCounter();
  useThemeFileSync();
  const platform = usePlatform();
  const badges = useShell((s) => s.badges);
  const removal = useShell((s) => s.removal);
  const summary = useApp((s) => s.summary);
  const taskList = useTasks((s) => s.tasks);
  const privacy = platform.appInfo.os === "macos" ? t.privacyMac : t.privacyOther;
  return (
    <TooltipProvider>
      <div className="flex h-full">
        <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded-[10px] focus:bg-surface focus:px-4 focus:py-2 focus:shadow-md">
          {t.skipToContent}
        </a>
        <nav aria-label="Main" className="flex w-60 shrink-0 flex-col gap-0.5 border-r border-line bg-surface p-3">
          <div className="flex items-center gap-2.5 px-2 pb-4 pt-1.5">
            <div aria-hidden className="flex size-8 items-center justify-center rounded-[10px] bg-accent text-white shadow-sm">
              <Eraser className="size-4" />
            </div>
            <div className="min-w-0 leading-tight">
              <div className="text-base font-bold tracking-tight">{t.appName}</div>
              {summary && summary.handle ? <div className="truncate text-xs text-fg-muted">@{summary.handle}</div> : null}
            </div>
          </div>
          {STEPS.map(({ id, to, icon: Icon }, index) => (
            <NavLink key={id} to={to} className={linkClass} data-testid={`nav-${id}`}>
              <Icon className="size-[18px] shrink-0" aria-hidden />
              <span className="flex-1">{t.steps[id]}</span>
              {badges[id] ? (
                <span className="min-w-5 rounded-full bg-accent px-1.5 py-0.5 text-center text-[11px] font-bold leading-none text-white" data-testid={`badge-${id}`}>
                  {badges[id]}
                </span>
              ) : (
                <span aria-hidden className="text-[11px] font-semibold tabular-nums text-fg-muted/70">
                  {index + 1}
                </span>
              )}
            </NavLink>
          ))}
          <div aria-hidden className="mx-3 my-2 border-t border-line" />
          <NavLink to="/profile" className={linkClass} data-testid="nav-profile" title={t.profileHint}>
            <UserRound className="size-[18px] shrink-0" aria-hidden />
            <span className="flex-1">{t.profile}</span>
          </NavLink>
          <div className="mt-auto flex flex-col gap-2 pt-3">
            {removal ? (
              <div
                className={cn(
                  "rounded-xl border px-3 py-2 text-sm font-semibold text-fg",
                  removal.selected > 0 ? "border-danger/30 bg-danger/5" : "border-line bg-surface text-fg-muted",
                )}
                data-testid="removal-counter"
              >
                {t.removal(removal.selected, removal.total)}
              </div>
            ) : null}
            <SaveIndicator />
            <Tooltip content={t.privacyHint}>
              <div className="flex items-center gap-2 rounded-[10px] bg-keep/10 px-3 py-1.5 text-xs font-semibold text-fg" data-testid="privacy-badge">
                <Lock className="size-3.5 text-keep" aria-hidden /> {privacy}
              </div>
            </Tooltip>
            <div className="mt-1 flex items-center justify-between gap-2 border-t border-line pt-3">
              <NavLink to="/settings" className={(s) => cn(linkClass(s), "flex-1 py-1.5")} aria-label={t.settings} data-testid="nav-settings">
                <Settings className="size-[18px]" aria-hidden /> {t.settings}
              </NavLink>
              <ThemeSwitch />
            </div>
          </div>
        </nav>
        <div className="flex min-w-0 flex-1 flex-col">
          {/* `relative` makes this scroller the containing block of absolutely placed children (sr-only inputs, menus),
              so they scroll and clip with the content instead of stretching the whole window. */}
          <main id="main" className="relative min-h-0 flex-1 overflow-auto">
            <Outlet />
          </main>
          {taskList.length > 0 ? (
            <div className="flex flex-col divide-y divide-line border-t border-line bg-surface" data-testid="task-tray">
              {taskList.map((task) => (
                <BackgroundTask key={task.id} task={task} />
              ))}
            </div>
          ) : null}
        </div>
      </div>
      <Toaster />
    </TooltipProvider>
  );
}
