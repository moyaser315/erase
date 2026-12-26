import type { ReactNode } from "react";
import { Card, CardDescription, CardTitle } from "../../components/index.ts";

/** A titled block of the settings page. */
export function Section({ id, title, description, children }: { id: string; title: string; description?: string; children: ReactNode }) {
  return (
    <section aria-labelledby={`settings-${id}`} data-testid={`settings-${id}`}>
      <Card className="flex flex-col gap-4">
        <div>
          <CardTitle as="h2" id={`settings-${id}`}>{title}</CardTitle>
          {description ? <CardDescription className="mt-1">{description}</CardDescription> : null}
        </div>
        {children}
      </Card>
    </section>
  );
}
