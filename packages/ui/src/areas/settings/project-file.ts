import { CoreError, loadProject, projectMatches, saveProject, type ProjectState } from "@erase/core";
import type { Platform } from "../../platform/types.ts";
import type { Services } from "../../state/services.tsx";
import { strings } from "./strings.ts";

/** The project as file text (the same bytes the Python prototype writes). No keys are ever in it. */
export function exportProjectText(project: ProjectState): string {
  return saveProject(project);
}

/** Saves through the platform's save dialog when it has one, else a browser download. Resolves false when cancelled. */
export async function saveProjectFile(platform: Platform, name: string, text: string): Promise<boolean> {
  const bytes = new TextEncoder().encode(text);
  const save = (platform as Platform & { saveFile?: (name: string, bytes: Uint8Array, mime: string) => Promise<"saved" | "cancelled"> }).saveFile;
  if (typeof save === "function") return (await save.call(platform, name, bytes, "application/json")) === "saved";
  if (typeof document === "undefined") return false;
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}

export type ImportResult = { ok: true } | { ok: false; message: string };

/**
 * Validates a project file with the core's `loadProject` and, when it belongs to the open archive, replaces
 * the open project with it (one undo step). Nothing changes on any failure.
 */
export function importProjectText(services: Services, text: string): ImportResult {
  const { app } = services;
  const current = app.getState().project;
  if (current === null) return { ok: false, message: strings.project.noProject };
  let loaded: ProjectState;
  try {
    loaded = loadProject(text);
  } catch (error) {
    if (error instanceof CoreError) return { ok: false, message: strings.project.invalid };
    throw error;
  }
  const analysis = app.getState().analysis;
  const summary = app.getState().summary;
  const sameArchive =
    analysis !== null ? projectMatches(loaded, analysis.archive.posts) : summary === null || loaded.fingerprint === summary.fingerprint;
  if (!sameArchive) return { ok: false, message: strings.project.wrongArchive };
  app.getState().updateProject("Open project file", (draft) => {
    const target = draft as unknown as Record<string, unknown>;
    for (const [key, value] of Object.entries(loaded)) target[key] = value;
  });
  return { ok: true };
}
