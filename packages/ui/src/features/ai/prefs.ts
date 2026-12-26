import type { LlmPrices } from "@erase/core";
import type { AppFiles } from "../../platform/types.ts";

const PATH = "settings/ai-prefs.json";
const MAX_PRICE = 1e6;

/** App-wide AI preferences that are not secrets: optional prices per provider for the cost line. */
export interface AiPrefs {
  version: 1;
  prices: Record<string, LlmPrices>;
  /** The user chose "Skip for now": the banner stays quiet. */
  skipped?: boolean;
}

export const EMPTY_PREFS: AiPrefs = { version: 1, prices: {} };

const okPrice = (v: unknown): v is number | null => v === null || (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= MAX_PRICE);

export async function loadAiPrefs(files: AppFiles): Promise<AiPrefs> {
  try {
    const text = await files.readText(PATH);
    if (text === null) return { ...EMPTY_PREFS, prices: {} };
    const raw = JSON.parse(text) as { skipped?: unknown; prices?: Record<string, { input_usd_per_mtok?: unknown; output_usd_per_mtok?: unknown }> };
    const prices: Record<string, LlmPrices> = {};
    for (const [name, p] of Object.entries(raw.prices ?? {})) {
      const input = p.input_usd_per_mtok ?? null;
      const output = p.output_usd_per_mtok ?? null;
      if (okPrice(input) && okPrice(output)) prices[name] = { input_usd_per_mtok: input, output_usd_per_mtok: output };
    }
    return { version: 1, prices, skipped: (raw as { skipped?: unknown }).skipped === true };
  } catch {
    return { ...EMPTY_PREFS, prices: {} };
  }
}

export async function saveAiPrefs(files: AppFiles, prefs: AiPrefs): Promise<void> {
  await files.writeText(PATH, JSON.stringify(prefs, null, 2), { atomic: true });
}

export async function setPrices(files: AppFiles, preset: string, prices: LlmPrices): Promise<void> {
  const prefs = await loadAiPrefs(files);
  prefs.prices[preset] = prices;
  await saveAiPrefs(files, prefs);
}

/** "0.15" -> 0.15; empty or invalid -> null. */
export function parsePrice(text: string): number | null {
  const n = Number(text.trim().replace(",", "."));
  return text.trim() !== "" && okPrice(n) ? n : null;
}
