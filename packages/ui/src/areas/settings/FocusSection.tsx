import { toast } from "../../components/index.ts";
import { FocusEditor } from "../../features/ai/FocusEditor.tsx";
import { saveFocus } from "../../features/ai/run.ts";
import { useApp, useServices } from "../../state/services.tsx";
import { Section } from "./Section.tsx";
import { strings } from "./strings.ts";

/** "What do you want your account to be about now?" kept in the project. */
export function FocusSection() {
  const services = useServices();
  const project = useApp((s) => s.project);
  return (
    <Section id="focus" title={strings.sections.focus} description={strings.focus.help}>
      {project === null ? (
        <p className="text-sm text-fg-muted">{strings.project.noProject}</p>
      ) : (
        <FocusEditor
          bare
          key={project.llm_focus}
          value={project.llm_focus}
          saveLabel={strings.focus.save}
          onSave={(focus) => {
            saveFocus(services, focus);
            toast(strings.focus.saved);
          }}
        />
      )}
    </Section>
  );
}
