import type { ExportGuide } from "@erase/core";

/** How to ask X for the archive. Plain words for people who have never done it. */
export const X_EXPORT_GUIDE: ExportGuide = {
  title: "Download your X archive",
  url: "https://x.com/settings/download_your_data",
  steps: [
    "Open x.com and sign in. Open More (the \"…\" menu), then Settings and privacy, then Your account.",
    "Choose Download an archive of your data. X asks you to confirm your password (and a code) on x.com. That happens on X, never in erase.",
    "Press Request archive. X emails you and notifies you in the app when it is ready. You can close the page meanwhile.",
    "Open the same page again, press Download archive, then choose the .zip file here. You do not need to unzip it. It stays on this computer.",
  ],
  waitTime: "A day or more. X says it can take a while, so ask now and come back",
  fileHint: "A .zip file named like twitter-2026-01-01-….zip",
};
