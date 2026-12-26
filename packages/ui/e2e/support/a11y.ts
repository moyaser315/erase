import type { Page } from "@playwright/test";

export interface Finding {
  rule: string;
  impact: "critical" | "serious" | "moderate" | "minor";
  target: string;
  detail: string;
}

/**
 * Accessibility scan of the current screen. Uses axe-core when `@axe-core/playwright` is installed (serious and
 * critical results only); otherwise a built-in audit of the things that matter most to a screen reader or keyboard
 * user: names for controls, image text, unique ids, landmarks, headings, and text contrast (WCAG AA 4.5:1, 3:1 for large text).
 */
export async function scan(page: Page): Promise<{ engine: "axe" | "builtin"; findings: Finding[] }> {
  const name = "@axe-core/playwright";
  const axe = await (import(name) as Promise<{ default: new (opts: { page: Page }) => { analyze(): Promise<{ violations: Array<{ id: string; impact?: string | null; nodes: Array<{ target: unknown[]; failureSummary?: string }> }> }> } }>).catch(() => null);
  if (axe !== null) {
    const result = await new axe.default({ page }).analyze();
    const findings: Finding[] = [];
    for (const v of result.violations) {
      if (v.impact !== "serious" && v.impact !== "critical") continue;
      for (const n of v.nodes) findings.push({ rule: v.id, impact: v.impact, target: String(n.target[0]), detail: n.failureSummary?.split("\n")[1]?.trim() ?? "" });
    }
    return { engine: "axe", findings };
  }
  return { engine: "builtin", findings: await page.evaluate(builtinAudit) };
}

/** Runs inside the page. No outside references allowed. */
function builtinAudit(): Finding[] {
  const out: Finding[] = [];
  const pathOf = (el: Element): string => {
    const testId = el.closest("[data-testid]")?.getAttribute("data-testid");
    const tag = el.tagName.toLowerCase();
    const label = (el.getAttribute("aria-label") ?? el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 40);
    return `${tag}${el.id ? `#${el.id}` : ""}${label ? ` "${label}"` : ""}${testId ? ` in [${testId}]` : ""}`;
  };
  const visible = (el: Element): boolean => {
    const r = (el as HTMLElement).getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none" && !el.closest("[aria-hidden='true'],[hidden]");
  };
  const textOf = (el: Element): string => (el.textContent ?? "").trim();
  const nameOf = (el: Element): string => {
    const label = el.getAttribute("aria-label")?.trim();
    if (label) return label;
    const by = el.getAttribute("aria-labelledby");
    if (by) {
      const t = by.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? "").join(" ").trim();
      if (t) return t;
    }
    if (el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement) {
      const labels = (el as HTMLInputElement).labels;
      if (labels && [...labels].some((l) => (l.textContent ?? "").trim() !== "")) return "label";
    }
    const own = textOf(el);
    if (own) return own;
    const imgAlt = el.querySelector("img[alt]:not([alt=''])")?.getAttribute("alt");
    if (imgAlt) return imgAlt;
    return el.getAttribute("title")?.trim() ?? "";
  };

  // Names for controls.
  const controls = document.querySelectorAll("button, a[href], input:not([type=hidden]), select, textarea, [role=button], [role=switch], [role=checkbox], [role=radio], [role=tab], [role=menuitem], [role=link]");
  for (const el of controls) {
    if (!visible(el) && !(el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio"))) continue;
    if (nameOf(el) === "") out.push({ rule: "control-name", impact: "critical", target: pathOf(el), detail: "A control has no name a screen reader can read." });
  }
  for (const img of document.querySelectorAll("img")) if (!img.hasAttribute("alt") && visible(img)) out.push({ rule: "image-alt", impact: "serious", target: pathOf(img), detail: "An image has no alt attribute." });

  // Page structure.
  if (!document.documentElement.lang) out.push({ rule: "html-lang", impact: "serious", target: "html", detail: "The page has no language." });
  if (document.querySelectorAll("main, [role=main]").length !== 1) out.push({ rule: "landmark-one-main", impact: "moderate", target: "body", detail: "The page should have exactly one main region." });
  if (document.querySelectorAll("h1").length === 0) out.push({ rule: "page-has-heading-one", impact: "moderate", target: "body", detail: "The page has no level 1 heading." });
  const ids = new Map<string, number>();
  for (const el of document.querySelectorAll("[id]")) ids.set(el.id, (ids.get(el.id) ?? 0) + 1);
  for (const [id, n] of ids) if (n > 1) out.push({ rule: "duplicate-id", impact: "serious", target: `#${id}`, detail: `${n} elements share this id.` });
  let last = 0;
  for (const h of document.querySelectorAll("h1,h2,h3,h4,h5,h6")) {
    if (!visible(h)) continue;
    const level = Number(h.tagName[1]);
    if (last !== 0 && level > last + 1) out.push({ rule: "heading-order", impact: "moderate", target: pathOf(h), detail: `Heading level jumps from ${last} to ${level}.` });
    last = level;
  }

  // Text contrast.
  const parse = (value: string): [number, number, number, number] | null => {
    const m = /rgba?\(([^)]+)\)/.exec(value);
    if (m) {
      const p = m[1]!.split(/[ ,/]+/).filter(Boolean).map(Number);
      return [p[0]!, p[1]!, p[2]!, p[3] ?? 1];
    }
    const c = /color\(srgb ([^)]+)\)/.exec(value);
    if (c) {
      const p = c[1]!.split(/[ /]+/).filter(Boolean).map(Number);
      return [p[0]! * 255, p[1]! * 255, p[2]! * 255, p[3] ?? 1];
    }
    return null;
  };
  const probe = document.createElement("canvas").getContext("2d")!;
  const rgba = (value: string): [number, number, number, number] | null => {
    // Let the browser resolve oklch(), color-mix() and friends into rgb.
    probe.fillStyle = "#000";
    probe.fillStyle = value;
    probe.clearRect(0, 0, 1, 1);
    probe.fillStyle = value;
    probe.fillRect(0, 0, 1, 1);
    const d = probe.getImageData(0, 0, 1, 1).data;
    const parsed = parse(value);
    return [d[0]!, d[1]!, d[2]!, parsed ? parsed[3] : d[3]! / 255];
  };
  const lum = ([r, g, b]: number[]): number => {
    const f = (v: number): number => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f(r!) + 0.7152 * f(g!) + 0.0722 * f(b!);
  };
  const over = (top: [number, number, number, number], under: [number, number, number]): [number, number, number] => [
    top[0] * top[3] + under[0] * (1 - top[3]),
    top[1] * top[3] + under[1] * (1 - top[3]),
    top[2] * top[3] + under[2] * (1 - top[3]),
  ];
  const backdrop = (el: Element): [number, number, number] | null => {
    const layers: Array<[number, number, number, number]> = [];
    for (let n: Element | null = el; n; n = n.parentElement) {
      const s = getComputedStyle(n);
      if (s.backgroundImage !== "none") return null; // gradients and images: not judged
      const c = rgba(s.backgroundColor);
      if (c && c[3] > 0) layers.push(c);
      if (c && c[3] >= 1) break;
    }
    let base: [number, number, number] = [255, 255, 255];
    const rootBg = rgba(getComputedStyle(document.documentElement).backgroundColor);
    if (rootBg && rootBg[3] > 0) base = [rootBg[0], rootBg[1], rootBg[2]];
    else if (matchMedia("(prefers-color-scheme: dark)").matches) base = [0, 0, 0];
    for (const layer of layers.reverse()) base = over(layer, base);
    return base;
  };
  const seen = new Set<string>();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = (node.textContent ?? "").trim();
    const el = node.parentElement;
    if (text === "" || !el || !visible(el) || el.closest("script,style,[disabled],[aria-disabled='true'],canvas,svg")) continue;
    const s = getComputedStyle(el);
    if (Number(s.opacity) < 1 && Number(s.opacity) === 0) continue;
    const fg = rgba(s.color);
    const bg = backdrop(el);
    if (!fg || !bg) continue;
    const text2 = over(fg, bg);
    const l1 = lum(text2);
    const l2 = lum(bg);
    const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    const size = parseFloat(s.fontSize);
    const large = size >= 24 || (size >= 18.66 && Number(s.fontWeight) >= 700);
    const need = large ? 3 : 4.5;
    if (ratio < need) {
      const key = `${s.color}|${bg.join(",")}|${text.slice(0, 20)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ rule: "color-contrast", impact: "serious", target: pathOf(el), detail: `Contrast ${ratio.toFixed(2)}:1, needs ${need}:1 (${text.slice(0, 30)})` });
    }
  }
  return out;
}
