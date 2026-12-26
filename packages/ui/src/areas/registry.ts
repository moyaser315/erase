// Every area is imported here once, so building a screen never needs an edit to this file.
// Area stores register themselves when their module loads: import them from the area's `index.tsx`.
import { area as onboarding } from "./onboarding/index.tsx";
import { area as story } from "./story/index.tsx";
import { area as topics } from "./topics/index.tsx";
import { area as review } from "./review/index.tsx";
import { area as cleanup } from "./cleanup/index.tsx";
import { area as profile } from "./profile/index.tsx";
import { area as settings } from "./settings/index.tsx";
import type { AreaDefinition } from "./types.ts";

export const areas: readonly AreaDefinition[] = [onboarding, story, topics, review, cleanup, profile, settings];
