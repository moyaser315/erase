import { toBlob } from "html-to-image";
import type { Platform } from "../../platform/index.ts";

/** Draws the card element to PNG bytes at its own pixel size. */
export async function renderCardPng(node: HTMLElement, width: number, height: number): Promise<Uint8Array> {
  // Fonts are bundled, so nothing is fetched from the network; skipFonts is not used so Arabic stays Arabic.
  const blob = await toBlob(node, { width, height, pixelRatio: 1, cacheBust: false, style: { transform: "none" } });
  if (blob === null) throw new Error("The picture could not be drawn.");
  return new Uint8Array(await blob.arrayBuffer());
}

export function pngFileName(design: string, size: string): string {
  return `erase-${design}-${size}.png`;
}

/**
 * Saves through the platform's save-as dialog when it has one; otherwise offers a download.
 * Resolves to what happened.
 */
export async function savePng(platform: Platform, name: string, bytes: Uint8Array): Promise<"saved" | "cancelled" | "download"> {
  if (platform.saveFile) return platform.saveFile(name, bytes, "image/png");
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "image/png" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return "download";
}
