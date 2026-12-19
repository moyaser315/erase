import type { AreaDefinition } from "../types.ts";
import { WelcomeScreen } from "./WelcomeScreen.tsx";

export { ARCHIVE_PATH as OPEN_ANOTHER_ARCHIVE_PATH } from "./flow.ts";

export const area: AreaDefinition = {
  id: "onboarding",
  fullScreen: true,
  routes: [{ path: "/welcome/*", element: <WelcomeScreen /> }],
};
