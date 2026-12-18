import { useRef, useState } from "react";
import { Button, toast } from "../../components/index.ts";
import { usePlatform } from "../../platform/context.tsx";
import { useApp, useServices } from "../../state/services.tsx";
import { exportProjectText, importProjectText, saveProjectFile } from "./project-file.ts";
import { Section } from "./Section.tsx";
import { strings } from "./strings.ts";

/** Save a project file or open one (checked by the core before anything changes). */
export function ProjectSection() {
  const services = useServices();
  const platform = usePlatform();
  const project = useApp((s) => s.project);
  const account = useApp((s) => s.account);
  const t = strings.project;
  const input = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const onFile = async (file: File | undefined): Promise<void> => {
    if (!file) return;
    setProblem(null);
    const result = importProjectText(services, await file.text());
    if (result.ok) toast(t.imported);
    else setProblem(result.message);
    if (input.current) input.current.value = "";
  };

  return (
    <Section id="project" title={strings.sections.project} description={t.help}>
      <div className="flex flex-wrap gap-3">
        <Button
          variant="secondary"
          disabled={project === null}
          onClick={() => {
            if (project === null) return;
            void services.app
              .getState()
              .flush()
              .then(() => saveProjectFile(platform, t.exportName(account?.handle ?? ""), exportProjectText(project)))
              .then((saved) => saved && toast(t.exported));
          }}
        >
          {t.export}
        </Button>
        <Button variant="secondary" disabled={project === null} onClick={() => input.current?.click()}>
          {t.import}
        </Button>
        <input ref={input} type="file" accept="application/json,.json" className="sr-only" aria-label={t.import} data-testid="project-file-input" onChange={(e) => void onFile(e.target.files?.[0])} />
      </div>
      <p className="text-xs text-fg-muted">{t.importHelp}</p>
      {problem !== null && (
        <p role="alert" className="text-sm text-danger">
          {problem}
        </p>
      )}
    </Section>
  );
}
