import { Download } from "lucide-react";
import { useThemeColors } from "../../theme/index.ts";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Dialog, DialogContent, Switch, toast } from "../../components/index.ts";
import { cn } from "../../lib/cn.ts";
import { usePlatform } from "../../platform/index.ts";
import { useApp } from "../../state/index.ts";
import { DEFAULT_INCLUDE, DESIGN_IDS, SIZE_IDS, SIZES, type CardTheme, type DesignId, type Include, type SizeId } from "./designs.ts";
import { pngFileName, renderCardPng, savePng } from "./export.ts";
import { buildShareData, shareInputFromState } from "./model.ts";
import { ShareCard } from "./ShareCard.tsx";
import { strings } from "./strings.ts";

export interface ShareCardDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const MAX_PREVIEW_HEIGHT = 380;

function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { id: T; name: string; hint?: string }[]; onChange: (id: T) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-col gap-2">
      <div className="text-xs font-semibold uppercase tracking-wide text-fg-muted">{label}</div>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <button
            key={o.id}
            type="button"
            role="radio"
            aria-checked={o.id === value}
            title={o.hint}
            data-testid={`share-${label.toLowerCase()}-${o.id}`}
            onClick={() => onChange(o.id)}
            className={cn(
              "cursor-pointer rounded-full border px-3.5 py-1.5 text-sm font-semibold transition-colors",
              o.id === value ? "border-accent bg-accent text-white" : "border-line bg-surface text-fg hover:bg-surface-2",
            )}
          >
            {o.name}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Pick a design and size, see exactly what the picture holds, then save it as a PNG. */
export function ShareCardDialog({ open, onOpenChange }: ShareCardDialogProps) {
  const platform = usePlatform();
  const project = useApp((s) => s.project);
  const analysis = useApp((s) => s.analysis);
  const appMode = useThemeColors().mode;
  const [design, setDesign] = useState<DesignId>("eras");
  const [size, setSize] = useState<SizeId>("x");
  const [theme, setTheme] = useState<CardTheme>(appMode);
  const [include, setInclude] = useState<Include>(DEFAULT_INCLUDE);
  const [busy, setBusy] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const [boxWidth, setBoxWidth] = useState(480);

  const data = useMemo(() => {
    const input = shareInputFromState(project, analysis);
    if (input === null) return null;
    return buildShareData({ ...input, handle: project?.username ?? "" });
  }, [project, analysis]);

  useEffect(() => {
    const el = boxRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setBoxWidth(el.clientWidth));
    ro.observe(el);
    setBoxWidth(el.clientWidth);
    return () => ro.disconnect();
  });

  const { width, height } = SIZES[size];
  const scale = Math.min(1, boxWidth / width, MAX_PREVIEW_HEIGHT / height);
  const hasHandle = data?.handle != null;

  async function save() {
    if (!cardRef.current) return;
    setBusy(true);
    try {
      const bytes = await renderCardPng(cardRef.current, width, height);
      const result = await savePng(platform, pngFileName(design, size), bytes);
      toast(result === "saved" ? strings.saved : result === "download" ? strings.downloadStarted : strings.cancelled);
      if (result !== "cancelled") onOpenChange(false);
    } catch {
      toast.error(strings.saveFailed);
    } finally {
      setBusy(false);
    }
  }

  const toggles: { key: keyof Include; label: string; disabled?: boolean }[] = [
    { key: "numbers", label: strings.toggles.numbers },
    { key: "languages", label: strings.toggles.languages },
    { key: "weekdays", label: strings.toggles.weekdays },
    { key: "handle", label: strings.toggles.handle, disabled: !hasHandle },
  ];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={strings.dialogTitle} description={strings.dialogDescription} className="w-[min(94vw,60rem)]">
        {data === null ? (
          <p className="text-sm text-fg-muted">{strings.notReady}</p>
        ) : (
          <div className="flex flex-col gap-6 md:flex-row">
            <div className="flex min-w-0 flex-1 flex-col gap-3">
              <div className="text-xs font-semibold uppercase tracking-wide text-fg-muted">{strings.previewLabel}</div>
              <div ref={boxRef} className="flex w-full justify-center rounded-card border border-line bg-surface-2 p-3" data-testid="share-preview">
                <div style={{ width: width * scale, height: height * scale }} className="shrink-0 overflow-hidden rounded-lg shadow-lg">
                  <div style={{ width, height, transform: `scale(${scale})`, transformOrigin: "top left" }}>
                    <div ref={cardRef} style={{ width, height }}>
                      <ShareCard design={design} size={size} theme={theme} data={data} include={include} />
                    </div>
                  </div>
                </div>
              </div>
              <p className="text-xs text-fg-muted">{strings.privacyNote}</p>
            </div>
            <div className="flex w-full flex-col gap-5 md:w-64 md:shrink-0">
              <Choice
                label={strings.designLabel}
                value={design}
                options={DESIGN_IDS.map((id) => ({ id, name: strings.designs[id].name, hint: strings.designs[id].hint }))}
                onChange={setDesign}
              />
              <Choice
                label={strings.sizeLabel}
                value={size}
                options={SIZE_IDS.map((id) => ({ id, name: strings.sizes[id].name, hint: strings.sizes[id].hint }))}
                onChange={setSize}
              />
              <Choice
                label={strings.themeLabel}
                value={theme}
                options={[
                  { id: "light", name: strings.themes.light },
                  { id: "dark", name: strings.themes.dark },
                ]}
                onChange={setTheme}
              />
              <div className="flex flex-col gap-2">
                <div className="text-xs font-semibold uppercase tracking-wide text-fg-muted">{strings.includeLabel}</div>
                {toggles.map((t) => (
                  <label key={t.key} className={cn("flex items-center justify-between gap-3 text-sm", t.disabled && "opacity-50")}>
                    <span>{t.label}</span>
                    <Switch
                      checked={include[t.key] && !t.disabled}
                      disabled={t.disabled ?? false}
                      onCheckedChange={(v) => setInclude((i) => ({ ...i, [t.key]: v }))}
                      aria-label={t.label}
                    />
                  </label>
                ))}
              </div>
              <Button size="lg" onClick={() => void save()} disabled={busy} data-testid="share-save">
                <Download />
                {busy ? strings.saving : strings.save}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
