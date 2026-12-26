import { ArrowLeft } from "lucide-react";
import type { ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "../../components/ui/button.tsx";
import { cn } from "../../lib/cn.ts";
import { strings } from "./strings.ts";

export interface OnboardingFrameProps {
  testId: string;
  title: string;
  intro?: ReactNode;
  /** Where the back button goes; omit for no back button. */
  backTo?: string;
  /** Wider column for screens with side-by-side content. */
  wide?: boolean;
  /** 1 to 3: which of the three steps (Get it, Check it, Read it) this is, shown as dots. */
  step?: 1 | 2 | 3;
  children: ReactNode;
}

/** The common frame of every first-run screen: one column, one title, one obvious next step. */
export function OnboardingFrame({ testId, title, intro, backTo, wide, step, children }: OnboardingFrameProps) {
  const navigate = useNavigate();
  return (
    <div className="h-full overflow-y-auto" data-testid={testId}>
      <main className={cn("mx-auto flex min-h-full flex-col justify-center gap-6 px-8 py-10", wide ? "max-w-3xl" : "max-w-xl")}>
        <div className="flex items-center justify-between gap-4">
          {backTo !== undefined ? (
            <Button variant="ghost" size="sm" className="-ml-3" onClick={() => navigate(backTo)}>
              <ArrowLeft aria-hidden /> {strings.back}
            </Button>
          ) : (
            <span />
          )}
          {step !== undefined ? <StepDots step={step} /> : null}
        </div>
        <div className="flex flex-col gap-2">
          <h1 className="text-3xl font-black tracking-tight">{title}</h1>
          {intro !== undefined ? <div className="text-base text-fg-muted">{intro}</div> : null}
        </div>
        {children}
      </main>
    </div>
  );
}

function StepDots({ step }: { step: number }) {
  return (
    <div className="flex items-center gap-1.5" role="img" aria-label={`Step ${step} of 3`}>
      {[1, 2, 3].map((i) => (
        <span key={i} className={cn("h-1.5 rounded-full transition-all", i === step ? "w-6 bg-accent" : i < step ? "w-1.5 bg-accent/60" : "w-1.5 bg-line")} />
      ))}
    </div>
  );
}
