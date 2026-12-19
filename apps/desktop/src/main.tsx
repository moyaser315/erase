import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App, createServices } from "@erase/ui";
import { createTauriPlatform } from "./tauri-platform.ts";
import { runSelfTestIfRequested, writeDiagnostics } from "./diagnostics.ts";
import "./index.css";

async function main(): Promise<void> {
  const platform = await createTauriPlatform();
  const services = createServices(platform);
  void writeDiagnostics(platform);
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <App platform={platform} services={services} />
    </StrictMode>,
  );
  void runSelfTestIfRequested(services);
}

void main();
