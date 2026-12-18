import { Lock, Sparkles, UserRound } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { buildContext, estimateTokens, renderJson, renderMarkdown, type SectionKey } from "@erase/context";
import { Button, EmptyState, Switch, Textarea, toast } from "../../components/index.ts";
import { hasAiTopics, localZone } from "../story/derive.ts";
import { AiSetupBanner } from "../../features/ai/index.ts";
import { usePlatform } from "../../platform/context.tsx";
import { useApp } from "../../state/index.ts";
import { ABOUT_MAX, applyChoices, defaultChoices, loadChoices, saveChoices, withItem, withSection, type Budget, type Choices } from "./choices.ts";
import { contextInput } from "./inputs.ts";
import { Preview, type Format } from "./Preview.tsx";
import { ReviewList } from "./ReviewList.tsx";
import { strings } from "./strings.ts";

const SAVE_DELAY_MS = 400;

/** The user's choices for the open account: loaded once, saved a moment after each change. */
function useChoices(accountKey: string | null): { choices: Choices; ready: boolean; update(next: (c: Choices) => Choices): void } {
  const { files } = usePlatform();
  const [choices, setChoices] = useState<Choices>(defaultChoices);
  const [ready, setReady] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef<Choices | null>(null);

  const flush = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (pending.current && accountKey) void saveChoices(files, accountKey, pending.current).catch(() => {});
    pending.current = null;
  }, [files, accountKey]);

  useEffect(() => {
    let live = true;
    setReady(false);
    if (!accountKey) return;
    void loadChoices(files, accountKey).then((c) => {
      if (!live) return;
      setChoices(c);
      setReady(true);
    });
    return () => {
      live = false;
      flush();
    };
  }, [files, accountKey, flush]);

  const update = useCallback(
    (next: (c: Choices) => Choices) => {
      setChoices((current) => {
        const value = next(current);
        pending.current = value;
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(flush, SAVE_DELAY_MS);
        return value;
      });
    },
    [flush],
  );
  return { choices, ready, update };
}

function Intro() {
  const t = strings.intro;
  return (
    <section className="flex flex-col gap-3 rounded-card border border-line bg-surface p-5 shadow-sm" data-testid="profile-intro">
      <div className="flex items-start gap-3">
        <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent/10 text-accent">
          <Lock className="size-5" />
        </span>
        <div className="min-w-0">
          <h2 className="text-base font-bold">{t.privateTitle}</h2>
          <p className="text-sm text-fg-muted">{t.what}</p>
        </div>
      </div>
      <ol className="grid gap-2 text-sm min-[700px]:grid-cols-3">
        {t.steps.map((step, i) => (
          <li key={step} className="flex items-start gap-2.5 rounded-control bg-surface-2 px-3 py-2">
            <span aria-hidden className="flex size-5 shrink-0 items-center justify-center rounded-full bg-accent text-xs font-bold text-white">
              {i + 1}
            </span>
            <span>{step}</span>
          </li>
        ))}
      </ol>
      <p className="text-sm font-medium text-fg-muted">{t.optional}</p>
    </section>
  );
}

function About({ text, enabled, onText, onEnabled }: { text: string; enabled: boolean; onText(t: string): void; onEnabled(on: boolean): void }) {
  const t = strings.about;
  return (
    <section className="rounded-card border border-line bg-surface p-4 shadow-sm" data-testid="profile-about" aria-label={t.title}>
      <div className="mb-2 flex items-start justify-between gap-3">
        <div>
          <h3 className="text-base font-bold">{t.title}</h3>
          <p className="text-sm text-fg-muted">{t.description}</p>
        </div>
        {text.trim() ? <Switch checked={enabled} onCheckedChange={onEnabled} aria-label={t.include} data-testid="about-switch" /> : null}
      </div>
      <Textarea
        dir="auto"
        value={text}
        maxLength={ABOUT_MAX}
        rows={4}
        placeholder={t.placeholder}
        aria-label={t.label}
        onChange={(e) => onText(e.target.value)}
        data-testid="about-text"
      />
      <div className="mt-1 text-end text-xs text-fg-muted tabular-nums">{t.limit(text.length, ABOUT_MAX)}</div>
    </section>
  );
}

/** Your AI profile: review what goes into a portable summary of you, preview it, copy it or save it. */
export function ProfileScreen() {
  const navigate = useNavigate();
  const platform = usePlatform();
  const summary = useApp((s) => s.summary);
  const analysis = useApp((s) => s.analysis);
  const project = useApp((s) => s.project);
  const account = useApp((s) => s.account);
  const { choices, ready, update } = useChoices(account?.key ?? null);
  const [format, setFormat] = useState<Format>("markdown");

  const base = useMemo(() => {
    if (!analysis || !account || analysis.archive.posts.length === 0) return null;
    const input = contextInput(analysis, project, account.sourceId, account.key);
    return buildContext([input], { utcOffsetHours: localZone().offsetHours, generatedAt: null });
    // The project parts that change what the profile says; other edits don't rebuild it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [analysis, project?.taxonomy, project?.labels, project?.merges, project?.renames, project?.llm_focus, project?.llm_category_marks, account]);

  const ctx = useMemo(() => (base && ready ? applyChoices(base, choices) : null), [base, ready, choices]);
  const anyOn = ctx !== null && [ctx.about, ...ctx.focus, ...ctx.topics, ...ctx.eras, ...ctx.voice, ...ctx.interests, ...ctx.movedPast, ...ctx.sensitive].some((i) => i?.enabled);
  const markdown = useMemo(() => (ctx && anyOn ? renderMarkdown(ctx, { tokenBudget: strings.budgets[choices.budget] }) : ""), [ctx, anyOn, choices.budget]);
  const json = useMemo(() => (ctx && anyOn ? renderJson(ctx) : ""), [ctx, anyOn]);
  const tokens = useMemo(() => estimateTokens(markdown), [markdown]);

  const copy = useCallback(async (): Promise<boolean> => {
    const text = format === "markdown" ? markdown : json;
    try {
      await navigator.clipboard.writeText(text);
      toast(strings.copied);
      return true;
    } catch {
      toast.error(strings.copyFailed);
      return false;
    }
  }, [format, markdown, json]);

  const save = useCallback(async () => {
    if (!platform.saveFile) {
      toast.error(strings.saveFailed);
      return;
    }
    const isMd = format === "markdown";
    try {
      const result = await platform.saveFile(isMd ? strings.files.markdown : strings.files.json, new TextEncoder().encode(isMd ? markdown : json), isMd ? "text/markdown" : "application/json");
      if (result === "saved") toast(strings.saved);
    } catch {
      toast.error(strings.saveFailed);
    }
  }, [platform, format, markdown, json]);

  const wrap = (children: React.ReactNode) => (
    <div className="mx-auto max-w-6xl p-6 min-[980px]:p-8" data-testid="area-profile">
      {children}
    </div>
  );

  if (summary === null) {
    return wrap(
      <EmptyState
        icon={<UserRound />}
        title={strings.noArchiveTitle}
        description={strings.noArchiveDescription}
        action={<Button onClick={() => navigate("/welcome")}>{strings.noArchiveAction}</Button>}
      />,
    );
  }
  if (analysis !== null && analysis.archive.posts.length === 0) {
    return wrap(<EmptyState icon={<UserRound />} title={strings.noPostsTitle} description={strings.noPostsDescription} />);
  }

  return wrap(
    <div className="flex flex-col gap-6">
      <header>
        <h1 className="text-3xl font-extrabold tracking-tight">{strings.title}</h1>
        <p className="text-fg-muted">{strings.subtitle}</p>
      </header>
      <Intro />
      {!hasAiTopics(project) && analysis ? (
        <div className="flex flex-col gap-2" data-testid="profile-ai">
          <p className="flex items-center gap-2 text-sm text-fg-muted">
            <Sparkles className="size-4 text-accent" aria-hidden /> {strings.aiNote}
          </p>
          <AiSetupBanner />
        </div>
      ) : null}
      {ctx === null ? (
        <p role="status" className="rounded-card border border-line bg-surface p-6 text-center text-fg-muted" data-testid="profile-loading">
          {strings.loading}
        </p>
      ) : (
        <div className="grid items-start gap-6 min-[1100px]:grid-cols-[minmax(0,1fr)_minmax(0,28rem)]">
          <div className="min-[1100px]:col-start-1 min-[1100px]:row-start-1">
            <About
              text={choices.about}
              enabled={choices.overrides.about ?? true}
              onText={(about) => update((c) => ({ ...c, about }))}
              onEnabled={(on) => update((c) => withItem(c, "about", on))}
            />
          </div>
          <div className="min-[1100px]:sticky min-[1100px]:top-6 min-[1100px]:col-start-2 min-[1100px]:row-span-2 min-[1100px]:row-start-1">
            <Preview
              markdown={markdown}
              json={json}
              tokens={tokens}
              budget={choices.budget}
              onBudget={(b: Budget) => update((c) => ({ ...c, budget: b }))}
              format={format}
              onFormat={setFormat}
              onCopy={copy}
              onSave={() => void save()}
              empty={!anyOn}
            />
          </div>
          <div className="min-[1100px]:col-start-1 min-[1100px]:row-start-2">
            <h2 className="text-xl font-extrabold">{strings.review.title}</h2>
            <p className="mb-3 text-fg-muted">{strings.review.description}</p>
            <ReviewList ctx={ctx} onItem={(id, on) => update((c) => withItem(c, id, on))} onSection={(s: SectionKey, on) => update((c) => withSection(c, ctx, s, on))} />
          </div>
        </div>
      )}
    </div>,
  );

}
