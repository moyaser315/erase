import type { AreaDefinition } from "../types.ts";
import { ProfileScreen } from "./ProfileScreen.tsx";

export const area: AreaDefinition = {
  id: "profile",
  routes: [{ path: "/profile", element: <ProfileScreen /> }],
};
