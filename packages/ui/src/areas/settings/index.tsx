import type { AreaDefinition } from "../types.ts";
import { SettingsScreen } from "./SettingsScreen.tsx";

export const area: AreaDefinition = {
  id: "settings",
  routes: [
    { path: "/settings", element: <SettingsScreen /> },
  ],
};
