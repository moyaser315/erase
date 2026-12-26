import { useSearchParams } from "react-router-dom";
import { AboutSection } from "./AboutSection.tsx";
import { AccountSection } from "./AccountSection.tsx";
import { AiSection } from "./AiSection.tsx";
import { DataSection } from "./DataSection.tsx";
import { FocusSection } from "./FocusSection.tsx";
import { ProjectSection } from "./ProjectSection.tsx";
import { SpeedSection } from "./SpeedSection.tsx";
import { ThemeSwitch } from "../../components/index.ts";
import { Section } from "./Section.tsx";
import { strings } from "./strings.ts";

/** Settings: AI provider, focus, deletion speed, account, data and privacy, project file, about. */
export function SettingsScreen() {
  const [params] = useSearchParams();
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-6 py-8">
      <header>
        <h1 className="text-3xl font-extrabold">{strings.title}</h1>
        <p className="mt-1 text-fg-muted">{strings.subtitle}</p>
      </header>
      <Section id="appearance" title={strings.sections.appearance} description={strings.appearance.help}>
        <div>
          <ThemeSwitch variant="labeled" />
        </div>
      </Section>
      <AiSection startOpen={params.get("setup") === "ai"} />
      <FocusSection />
      <SpeedSection />
      <AccountSection />
      <DataSection />
      <ProjectSection />
      <AboutSection />
    </div>
  );
}
