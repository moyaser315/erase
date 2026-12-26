/** User-visible text of the app shell. */
export const shellStrings = {
  appName: "erase",
  steps: {
    story: "Your story",
    topics: "Topics",
    review: "Review",
    cleanup: "Clean up",
  },
  profile: "Your AI profile",
  profileHint: "A short summary of you for AI assistants",
  settings: "Settings",
  theme: { label: "Appearance", system: "System", light: "Light", dark: "Dark" },
  stepHint: "Step",
  privacyMac: "On this Mac only",
  privacyOther: "On this computer only",
  privacyHint: "Your posts never leave this computer unless you choose an AI service or a platform yourself.",
  removal: (selected: number, total: number): string =>
    `Removing ${selected.toLocaleString("en")} of ${total.toLocaleString("en")} posts`,
  saved: "Saved",
  saving: "Saving…",
  saveFailed: "Couldn't save. Your last change is still on screen.",
  undo: "Undo",
  redo: "Redo",
  loading: "Opening your account…",
  skipToContent: "Skip to content",
} as const;
