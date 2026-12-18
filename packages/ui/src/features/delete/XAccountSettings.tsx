import { useState } from "react";
import { usePlatform } from "../../platform/context.tsx";
import { useApp } from "../../state/index.ts";
import { ApiSetup } from "./x-api/Wizard.tsx";

/** The X API connection for Settings: connected @handle with Disconnect and the revoke link, or the connect wizard. No props. */
export function XAccountSettings() {
  const platform = usePlatform();
  const account = useApp((s) => s.account);
  const archiveAccountId = useApp((s) => s.analysis?.archive.account?.id ?? s.account?.accountId ?? null);
  const [, setReady] = useState(false);
  if (account === null || account.sourceId !== "x") return null;
  return <ApiSetup account={account} archiveAccountId={archiveAccountId} platform={platform} env={{}} onReady={setReady} />;
}
