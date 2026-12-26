import { Check, Download, FileSpreadsheet, FileText, FolderArchive, Archive } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import type { SourceArchive } from "@erase/core";
import { Button, Dialog, DialogContent, toast } from "../../components/index.ts";
import { usePlatform } from "../../platform/context.tsx";
import type { AccountRef } from "../../state/index.ts";
import { buildExports, formatBytes, type ExportFile, type ExportId } from "./exports.ts";
import type { CleanupPlan } from "./plan.ts";
import { hasSaveDialog, saveExport } from "./save.ts";
import { strings } from "./strings.ts";

const ICONS: Record<string, ReactNode> = {
  "filtered-archive": <FolderArchive />,
  csv: <FileSpreadsheet />,
  markdown: <FileText />,
  backup: <Archive />,
};

export function ExportSection({ archive, plan, account }: { archive: SourceArchive; plan: CleanupPlan; account: AccountRef }) {
  const platform = usePlatform();
  const t = strings.exports;
  const files = useMemo(() => buildExports(archive, plan, account.handle), [archive, plan, account.handle]);
  const [saved, setSaved] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<ExportId | "all" | null>(null);
  const [replace, setReplace] = useState<ExportFile | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function save(file: ExportFile, overwrite = false): Promise<"saved" | "stopped"> {
    try {
      const result = await saveExport(platform, account.key, file, { overwrite });
      if (result.status === "exists") {
        setReplace(file);
        return "stopped";
      }
      if (result.status === "cancelled") return "stopped";
      setSaved((s) => ({ ...s, [file.id]: result.where }));
      return "saved";
    } catch {
      setError(t.failed);
      return "stopped";
    }
  }

  async function saveOne(file: ExportFile): Promise<void> {
    setError(null);
    setBusy(file.id);
    const outcome = await save(file);
    setBusy(null);
    if (outcome === "saved") toast.success(t.savedTo(file.filename));
  }

  async function saveAll(): Promise<void> {
    setError(null);
    setBusy("all");
    for (const file of files) {
      if ((await save(file)) === "stopped") break; // a file that exists asks first; the rest wait
    }
    setBusy(null);
  }

  return (
    <section aria-labelledby="cleanup-export" data-testid="cleanup-export" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="cleanup-export" className="text-xl font-bold">
            {t.heading}
          </h2>
          <p className="text-sm text-fg-muted">{t.description}</p>
        </div>
        <Button variant="secondary" onClick={() => void saveAll()} disabled={busy !== null} data-testid="export-save-all">
          <Download />
          {busy === "all" ? t.saving : t.saveAll}
        </Button>
      </div>
      <ul className="flex flex-col gap-2">
        {files.map((file) => {
          return (
            <li key={file.id} data-testid={`export-${file.id}`} className="flex items-center gap-4 rounded-card border border-line bg-surface p-4">
              <span className="text-fg-muted [&_svg]:size-6">{ICONS[file.id] ?? <FileText />}</span>
              <div className="min-w-0 flex-1">
                <div className="font-semibold">{file.title}</div>
                <div className="text-sm text-fg-muted">{file.description}</div>
                <div className="mt-0.5 text-xs text-fg-muted" data-testid={`export-${file.id}-size`}>
                  {file.filename} · {t.sizes(file.count, formatBytes(file.bytes.length))}
                </div>
                {saved[file.id] ? (
                  <div className="mt-1 flex items-center gap-1 text-sm font-medium text-keep" data-testid={`export-${file.id}-saved`}>
                    <Check className="size-4" />
                    {t.savedTo(saved[file.id]!)}
                  </div>
                ) : null}
              </div>
              <Button variant="secondary" size="sm" disabled={busy !== null} onClick={() => void saveOne(file)} aria-label={`${t.save} ${file.title}`}>
                {busy === file.id ? t.saving : t.save}
              </Button>
            </li>
          );
        })}
      </ul>
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      {hasSaveDialog(platform) ? null : <p className="text-xs text-fg-muted">{t.folderNote}</p>}

      <Dialog open={replace !== null} onOpenChange={(open) => (open ? undefined : setReplace(null))}>
        <DialogContent title={t.replaceTitle} description={replace ? t.replaceBody(replace.filename) : undefined}>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setReplace(null)}>
              {t.cancel}
            </Button>
            <Button
              data-testid="export-replace"
              onClick={() => {
                const file = replace!;
                setReplace(null);
                void save(file, true);
              }}
            >
              {t.replace}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </section>
  );
}
