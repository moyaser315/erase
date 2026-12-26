import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App, createServices } from "@erase/ui";
import { createWebPlatform } from "./web-platform.ts";
import { exposeProbe } from "./probe.ts";
import "./index.css";

async function main(): Promise<void> {
  const platform = await createWebPlatform();
  const services = createServices(platform);
  exposeProbe(platform, services);
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <App platform={platform} services={services} />
    </StrictMode>,
  );
}

void main();
