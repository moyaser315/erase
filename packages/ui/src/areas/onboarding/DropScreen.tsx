import { FileArchive, FolderOpen, Loader2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "../../components/ui/button.tsx";
import { cn } from "../../lib/cn.ts";
import { usePlatform } from "../../platform/context.tsx";
import type { ArchivePick } from "../../platform/types.ts";
import { getSource } from "../../sources/registry.ts";
import { useApp, useServices } from "../../state/services.tsx";
import { checkArchive, problemOf, type ArchiveProblem } from "./check-archive.ts";
import { CONFIRM_PATH, GUIDE_PATH, WELCOME_PATH } from "./flow.ts";
import { OnboardingFrame } from "./OnboardingFrame.tsx";
import { useOnboardingStore } from "./store.ts";
import { strings } from "./strings.ts";

/**
 * Step 4: the drop zone. Drag and drop a zip or folder, or use the file picker. The archive is read in
 * a worker and checked before anything is saved; problems come with a fix.
 */
export function DropScreen() {
  const platform = usePlatform();
  const services = useServices();
  const navigate = useNavigate();
  const sourceId = useOnboardingStore((s) => s.sourceId);
  const hasAccount = useApp((s) => s.account !== null);
  const source = getSource(sourceId);
  const [checking, setChecking] = useState(false);
  const [problem, setProblem] = useState<ArchiveProblem | null>(null);
  const [dragging, setDragging] = useState(false);
  const busy = useRef(false);

  const handle = useCallback(
    async (pick: ArchivePick | null): Promise<void> => {
      if (pick === null || busy.current) return;
      busy.current = true;
      setChecking(true);
      setProblem(null);
      try {
        const summary = await checkArchive(services, pick, useOnboardingStore.store.getState().sourceId);
        useOnboardingStore.store.getState().setArchive(pick, summary);
        navigate(CONFIRM_PATH);
      } catch (error) {
        setProblem(problemOf(error));
      } finally {
        busy.current = false;
        setChecking(false);
      }
    },
    [services, navigate],
  );

  const choose = useCallback(
    async (kind: "zip" | "folder"): Promise<void> => {
      if (busy.current) return;
      try {
        await handle(await platform.pickArchive(kind));
      } catch (error) {
        setProblem(problemOf(error));
      }
    },
    [platform, handle],
  );

  useEffect(
    () => platform.onArchiveDrop((pick) => void handle(pick), (error) => setProblem(problemOf(error))),
    [platform, handle],
  );

  // Highlight the zone while something is dragged over the window.
  useEffect(() => {
    let depth = 0;
    const enter = (): void => {
      depth++;
      setDragging(true);
    };
    const leave = (): void => {
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragging(false);
    };
    const end = (): void => {
      depth = 0;
      setDragging(false);
    };
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", end);
    return () => {
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", end);
    };
  }, []);

  return (
    <OnboardingFrame
      testId="area-onboarding-archive"
      title={hasAccount ? strings.openAnotherTitle : strings.dropTitle}
      intro={`${strings.dropHint} It comes from ${source.name}.`}
      backTo={WELCOME_PATH}
      step={1}
    >
      <div
        className={cn(
          "flex min-h-56 flex-col items-center justify-center gap-4 rounded-card border-2 border-dashed p-8 text-center transition-colors",
          dragging ? "border-accent bg-accent/10" : "border-line bg-surface",
        )}
        data-testid="drop-zone"
        data-dragging={dragging}
      >
        {checking ? (
          <div role="status" className="flex flex-col items-center gap-2">
            <Loader2 className="size-8 animate-spin text-accent" aria-hidden />
            <div className="font-bold">{strings.checking}</div>
            <p className="text-sm text-fg-muted">{strings.checkingHint}</p>
          </div>
        ) : (
          <>
            <FileArchive className={cn("size-10", dragging ? "text-accent" : "text-fg-muted")} aria-hidden />
            <div className="text-lg font-bold">{dragging ? strings.dropActive : strings.dropTitle}</div>
            <div className="flex flex-wrap items-center justify-center gap-3">
              <Button size="lg" onClick={() => void choose("zip")} autoFocus>
                {strings.chooseFile}
              </Button>
              <Button size="lg" variant="secondary" onClick={() => void choose("folder")}>
                <FolderOpen aria-hidden /> {strings.chooseFolder}
              </Button>
            </div>
          </>
        )}
      </div>

      {problem !== null ? (
        <div role="alert" className="rounded-card border border-danger/40 bg-danger/5 p-4" data-testid="drop-problem">
          <div className="font-bold">{problem.title}</div>
          <p className="mt-0.5 text-sm text-fg-muted">{problem.message}</p>
          <Button className="mt-3" size="sm" variant="secondary" onClick={() => void choose("zip")}>
            {strings.tryAnother}
          </Button>
        </div>
      ) : null}

      <Button variant="link" size="sm" className="self-start" onClick={() => navigate(GUIDE_PATH)}>
        {strings.needGuide}
      </Button>
    </OnboardingFrame>
  );
}
