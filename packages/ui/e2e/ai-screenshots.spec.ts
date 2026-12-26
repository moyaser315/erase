import { expect, test, type Page, type Route } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { fakeOllama, type Handler } from "../src/features/ai/testing/fake-ollama.ts";

// Not an assertion test: walks through the AI setup against a mocked Ollama and writes a screenshot of every state
// to e2e/screenshots/ai/ in light and dark. Run with: SCREENSHOTS=1 pnpm test:e2e --grep "ai states"
test.skip(!process.env.SCREENSHOTS, "set SCREENSHOTS=1 to write screenshots");

const OUT = join(import.meta.dirname, "screenshots", "ai");
mkdirSync(OUT, { recursive: true });

const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };

interface Mock {
  models: string[];
  running: boolean;
  chatDelayMs: number;
  handler: Handler;
}

async function mockOllama(page: Page, mock: Mock): Promise<void> {
  await page.route("http://localhost:11434/**", async (route: Route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    if (!mock.running) return route.abort("connectionrefused");
    const url = new URL(request.url());
    const body = request.postData();
    const reply = await mock.handler({ method: request.method(), path: url.pathname, headers: {}, body: body ? JSON.parse(body) : null }, 0);
    if (url.pathname === "/api/chat") await new Promise((r) => setTimeout(r, mock.chatDelayMs));
    await route.fulfill({ status: reply.status ?? 200, headers: { ...CORS, "content-type": "application/json" }, body: JSON.stringify(reply.body ?? {}) });
  });
  // The pull stream is mocked in the page so progress can arrive in pieces.
  await page.addInitScript(() => {
    const real = window.fetch.bind(window);
    const w = window as unknown as Record<string, unknown>;
    window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith("/api/pull")) {
        let controller!: ReadableStreamDefaultController<Uint8Array>;
        const stream = new ReadableStream<Uint8Array>({ start: (c) => (controller = c) });
        const encoder = new TextEncoder();
        w["__pullPush"] = (line: string) => controller.enqueue(encoder.encode(`${line}\n`));
        w["__pullClose"] = () => controller.close();
        return Promise.resolve(new Response(stream, { status: 200, headers: { "content-type": "application/x-ndjson" } }));
      }
      return real(input, init);
    };
  });
}

async function shot(page: Page, scheme: string, name: string, tall = false): Promise<void> {
  if (tall) await page.setViewportSize({ width: 1280, height: 2600 });
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(OUT, `${name}-${scheme}.png`) });
  if (tall) await page.setViewportSize({ width: 1280, height: 860 });
}

for (const scheme of ["light", "dark"] as const) {
  test(`ai states ${scheme}`, async ({ page }) => {
    test.setTimeout(180_000);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.setViewportSize({ width: 1280, height: 860 });
    await page.emulateMedia({ colorScheme: scheme });
    const mock: Mock = { models: [], running: false, chatDelayMs: 350, handler: (r, i) => fakeOllama({ models: mock.models })(r, i) };
    await mockOllama(page, mock);

    // 1. The banner on the story screen and the settings page before anything is set up.
    await page.goto("/ai.html");
    await page.getByTestId("nav-story").waitFor();
    await page.getByTestId("ai-banner").waitFor();
    await shot(page, scheme, "01-story-banner");
    await page.getByTestId("nav-settings").click();
    await page.getByTestId("settings-ai").waitFor();
    await shot(page, scheme, "02-settings-none", true);

    // 2. Setup: Ollama not found.
    await page.getByRole("button", { name: "Set up the AI" }).click();
    await page.getByText("We couldn't find Ollama on this computer").waitFor();
    await shot(page, scheme, "03-provider-not-found");

    // 3. Ollama running, no model: choices and a download with progress.
    mock.running = true;
    mock.models = ["llama3:8b"];
    await page.getByRole("button", { name: "Check again" }).click();
    await page.getByText("Ollama is here, it just needs a model").waitFor();
    await shot(page, scheme, "04-provider-no-model");
    await page.getByRole("button", { name: /^Download qwen3:14b/ }).click();
    await page.getByText("Starting the download…").waitFor();
    await shot(page, scheme, "05-download-starting");
    await page.evaluate(() => {
      const w = window as unknown as { __pullPush(l: string): void };
      w.__pullPush('{"status":"pulling manifest"}');
      w.__pullPush('{"status":"pulling a1b2","digest":"a1b2","total":9000000000,"completed":3600000000}');
    });
    await page.getByText(/3\.6 GB of 9\.0 GB/).waitFor();
    await shot(page, scheme, "06-download-progress");
    mock.models = ["llama3:8b", "qwen3:14b"];
    await page.evaluate(() => {
      const w = window as unknown as { __pullPush(l: string): void; __pullClose(): void };
      w.__pullPush('{"status":"success"}');
      w.__pullClose();
    });
    await page.getByText("Use Ollama on this computer").first().waitFor();
    await shot(page, scheme, "07-provider-ready");

    // 4. An AI service: the key form, with a key saved.
    await page.getByRole("button", { name: "Use an AI service instead" }).click();
    await page.getByLabel("Your key").waitFor();
    await shot(page, scheme, "08-service-form");
    await page.getByLabel("Your key").fill("sk-demo-0123456789abcdefWXYZ");
    await page.getByLabel("Model").fill("gpt-4o-mini");
    await page.getByRole("button", { name: "Test connection" }).click();
    await page.getByTestId("key-saved").waitFor();
    await page.waitForTimeout(400);
    await shot(page, scheme, "09-service-key-saved-and-test");
    await page.getByRole("button", { name: "Back", exact: true }).click();

    // 5. Local Ollama: focus question (Arabic and English), then the privacy screen.
    await page.getByRole("button", { name: "Use Ollama" }).click();
    await page.getByText("What do you want your account to be about now?", { exact: false }).first().waitFor();
    await shot(page, scheme, "10-focus-empty");
    await page.getByRole("textbox").fill("الذكاء الاصطناعي، البرمجة and tech careers");
    await shot(page, scheme, "11-focus-arabic");
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByTestId("consent-local").waitFor();
    await shot(page, scheme, "12-consent-local");

    // 6. A cloud service: the privacy and cost screen with its consent box.
    await page.evaluate(async () => {
      const w = window as unknown as { __erase: { services: { app: { getState(): { updateProject(l: null, f: (d: Record<string, unknown>) => void): void } } }; platform: { secrets: { set(n: string, v: string): Promise<void> }; files: { writeText(p: string, t: string): Promise<void> } } } };
      await w.__erase.platform.secrets.set("llm.key.openai", "sk-demo-0123456789abcdefWXYZ");
      await w.__erase.platform.files.writeText("settings/ai-prefs.json", JSON.stringify({ version: 1, prices: { OpenAI: { input_usd_per_mtok: 0.15, output_usd_per_mtok: 0.6 } } }));
      w.__erase.services.app.getState().updateProject(null, (d) => {
        d["llm_preset"] = "OpenAI";
        d["llm_model"] = "gpt-4o-mini";
        d["llm_base_url"] = "";
      });
    });
    await page.getByTestId("consent-cloud").waitFor({ timeout: 30_000 });
    await page.getByTestId("consent-cost").waitFor({ timeout: 30_000 });
    await shot(page, scheme, "13-consent-cloud");
    await page.getByRole("checkbox").check();
    await shot(page, scheme, "14-consent-cloud-agreed");

    // 7. The run against local Ollama: running, stopped, finished.
    await page.evaluate(() => {
      const w = window as unknown as { __erase: { services: { app: { getState(): { updateProject(l: null, f: (d: Record<string, unknown>) => void): void } } } } };
      w.__erase.services.app.getState().updateProject(null, (d) => {
        d["llm_preset"] = "Ollama";
        d["llm_model"] = "qwen3:14b";
      });
    });
    await page.getByTestId("consent-local").waitFor();
    await page.getByRole("button", { name: "Start sorting" }).click();
    await page.getByTestId("run-running").waitFor();
    await page.waitForTimeout(2500);
    await shot(page, scheme, "15-run-running");
    await page.getByRole("button", { name: /^Cancel: / }).click();
    await page.getByTestId("run-cancelled").waitFor();
    await shot(page, scheme, "16-run-stopped");
    mock.chatDelayMs = 20;
    await page.getByRole("button", { name: "Continue where it stopped" }).click();
    await page.getByRole("button", { name: "Start sorting" }).click();
    await page.getByTestId("run-done").waitFor({ timeout: 90_000 });
    await shot(page, scheme, "17-run-done");

    // 8. Back in settings with everything configured, and an error state (Ollama stopped).
    await page.getByRole("button", { name: "See my topics" }).click();
    await page.getByTestId("nav-settings").click();
    await page.getByTestId("settings-ai").waitFor();
    await shot(page, scheme, "18-settings-configured", true);
    expect(errors).toEqual([]);
  });
}

for (const scheme of ["light", "dark"] as const) {
  test(`ai error states ${scheme}`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1280, height: 860 });
    await page.emulateMedia({ colorScheme: scheme });
    const mock: Mock = { models: ["qwen3:14b"], running: true, chatDelayMs: 20, handler: (r, i) => fakeOllama({ models: mock.models })(r, i) };
    await mockOllama(page, mock);
    await page.goto("/ai.html#/settings");
    await page.getByTestId("settings-ai").waitFor();
    await page.getByRole("button", { name: "Set up the AI" }).click();
    await page.getByRole("button", { name: "Use Ollama" }).click();
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByTestId("consent-local").waitFor();
    // Ollama quits right before the run.
    mock.running = false;
    await page.getByRole("button", { name: "Start sorting" }).click();
    await page.getByTestId("run-error").waitFor({ timeout: 60_000 });
    await shot(page, scheme, "19-run-error-ollama-stopped");
  });
}
