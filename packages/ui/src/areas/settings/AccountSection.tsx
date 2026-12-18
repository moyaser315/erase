import type { ComponentType } from "react";
import { Badge } from "../../components/index.ts";
import { getSource } from "../../sources/registry.ts";
import { useApp } from "../../state/services.tsx";
import { Section } from "./Section.tsx";
import { strings } from "./strings.ts";

// The sign-in panel is built by the clean-up area: when `areas/cleanup/SettingsXAccount.tsx` exists it replaces the placeholder.
const slotModules = import.meta.glob("../cleanup/SettingsXAccount.tsx", { eager: true }) as Record<string, { SettingsXAccount?: ComponentType }>;
const Slot: ComponentType | undefined = Object.values(slotModules)[0]?.SettingsXAccount;

/** Status of the connection to the platform account (sign-in itself belongs to the clean-up step). */
export function AccountSection() {
  const account = useApp((s) => s.account);
  const t = strings.account;
  const source = getSource(account?.sourceId ?? "x");
  return (
    <Section id="account" title={strings.sections.account} description={t.help}>
      {Slot ? (
        <Slot />
      ) : (
        <div className="flex flex-col gap-2" data-testid="account-placeholder">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">{t.for(source.name)}</span>
            <Badge>{t.notConnected}</Badge>
          </div>
          {account !== null && <p className="text-sm text-fg-muted">{t.handle(account.handle)}</p>}
          <p className="text-sm text-fg-muted">{t.placeholder}</p>
        </div>
      )}
    </Section>
  );
}
