import { Button } from "../../components/index.ts";
import { usePlatform } from "../../platform/context.tsx";
import { Section } from "./Section.tsx";
import { strings } from "./strings.ts";

const SOURCE_URL = "https://github.com/moyaser315/erase";
const OLLAMA_URL = "https://ollama.com";

/** Version, license, links. */
export function AboutSection() {
  const platform = usePlatform();
  const t = strings.about;
  return (
    <Section id="about" title={strings.sections.about}>
      <div className="flex flex-col gap-1 text-sm">
        <p className="font-semibold">{t.version(platform.appInfo.version)}</p>
        <p className="text-fg-muted">{t.license}</p>
        <p className="text-fg-muted">{t.privacy}</p>
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <span className="text-sm font-semibold text-fg-muted">{t.links}</span>
        <Button variant="link" size="sm" onClick={() => void platform.openExternal(OLLAMA_URL)}>
          {t.ollama}
        </Button>
        <Button variant="link" size="sm" onClick={() => void platform.openExternal(SOURCE_URL)}>
          {t.source}
        </Button>
      </div>
    </Section>
  );
}
