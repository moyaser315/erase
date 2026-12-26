import { render } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { PlatformProvider } from "../../platform/context.tsx";
import { memoryPlatform, type MemoryPlatformOptions } from "../../platform/memory.ts";
import { createServices, ServicesProvider, type Services, type ServicesOptions } from "../../state/services.tsx";
import type { ArchiveSummary } from "../../state/summary.ts";
import type { CoreWorker } from "../../worker/clients.ts";
import { WelcomeScreen } from "./WelcomeScreen.tsx";

export function makeSummary(overrides: Partial<ArchiveSummary> = {}): ArchiveSummary {
  return {
    sourceId: "x",
    accountId: "1001",
    handle: "erase_test",
    displayName: "Erase Test",
    createdAt: "2016-03-01T00:00:00Z",
    postCount: 3248,
    originalCount: 2000,
    replyCount: 900,
    repostCount: 348,
    likeCount: 100,
    firstYear: 2016,
    lastYear: 2024,
    years: [2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024],
    postsPerYear: { "2016": 100, "2017": 300, "2018": 800, "2019": 500, "2020": 400, "2021": 300, "2022": 400, "2023": 300, "2024": 148 },
    fingerprint: "abc123",
    ...overrides,
  };
}

/** A core worker whose analysis never finishes (for tests that only look at the screen before that). */
export function hangingCoreWorker(): CoreWorker {
  return { analyze: () => new Promise(() => undefined), dispose: () => undefined } as unknown as CoreWorker;
}

export interface Harness {
  services: Services;
  platform: ReturnType<typeof memoryPlatform>;
}

function Where() {
  const location = useLocation();
  return <div data-testid="where">{location.pathname}</div>;
}

/** Renders the onboarding routes at `path` with a stub `/story`, a fake archive worker and a memory platform. */
export function renderOnboarding(
  path: string,
  options: {
    summary?: ArchiveSummary | (() => Promise<ArchiveSummary>);
    platform?: MemoryPlatformOptions;
    services?: ServicesOptions;
    extra?: ReactNode;
  } = {},
) {
  const platform = memoryPlatform(options.platform);
  const given = options.summary;
  const summarize: () => Promise<ArchiveSummary> =
    typeof given === "function" ? given : () => Promise.resolve(given ?? makeSummary());
  const services = createServices(platform, {
    saveDelayMs: 5,
    archiveWorker: () => ({ summarize, dispose: () => undefined }),
    coreWorker: hangingCoreWorker,
    ...options.services,
  });
  const view = render(
    <PlatformProvider platform={platform}>
      <ServicesProvider services={services}>
        <MemoryRouter initialEntries={[path]}>
          <Where />
          <Routes>
            <Route path="/welcome/*" element={<WelcomeScreen />} />
            <Route path="/story" element={<div data-testid="story-stub">story</div>} />
          </Routes>
          {options.extra}
        </MemoryRouter>
      </ServicesProvider>
    </PlatformProvider>,
  );
  return { ...view, services, platform } satisfies Harness & Record<string, unknown>;
}

/** A zip with only a central directory (enough to list names). */
export function fakeZip(names: string[]): Uint8Array {
  const encoder = new TextEncoder();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (const name of names) {
    const bytes = encoder.encode(name);
    const header = new Uint8Array(46 + bytes.length);
    const view = new DataView(header.buffer);
    view.setUint32(0, 0x02014b50, true);
    view.setUint16(28, bytes.length, true);
    header.set(bytes, 46);
    parts.push(header);
    size += header.length;
  }
  const end = new Uint8Array(22);
  const view = new DataView(end.buffer);
  view.setUint32(0, 0x06054b50, true);
  view.setUint16(10, names.length, true);
  view.setUint32(12, size, true);
  view.setUint32(16, 0, true);
  parts.push(end);
  const out = new Uint8Array(size + 22);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}
