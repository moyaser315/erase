import type { ExportGuide } from "@erase/core";

/**
 * How to export a Bluesky repository. TO VERIFY against the current Bluesky app before the source is enabled:
 * as documented, Settings has an "Export my data" button under Account that downloads a .car file.
 */
export const BLUESKY_EXPORT_GUIDE: ExportGuide = {
  title: "Download your Bluesky data",
  url: "https://bsky.app/settings/account",
  steps: [
    "Open Bluesky in your browser and sign in.",
    "Go to Settings, then Account.",
    "Press Export my data and save the .car file it gives you.",
    "Choose that file here. It stays on this computer.",
    "(These steps have not been checked against the current Bluesky app yet.)",
  ],
  waitTime: "Right away",
  fileHint: "A .car file named like did_plc_….car",
};
