import type { AreaDefinition } from "../types.ts";
import { CleanupScreen } from "./CleanupScreen.tsx";

export const area: AreaDefinition = {
  id: "cleanup",
  routes: [
    { path: "/cleanup/*", element: <CleanupScreen /> },
  ],
};
