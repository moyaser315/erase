import { Card } from "../components/ui/card.tsx";

/** Stand-in screen until an area is built. */
export function Placeholder({ area, title, description }: { area: string; title: string; description: string }) {
  return (
    <div className="mx-auto max-w-2xl p-8" data-testid={`area-${area}`}>
      <Card>
        <h1 className="text-2xl font-extrabold">{title}</h1>
        <p className="mt-2 text-fg-muted">{description}</p>
      </Card>
    </div>
  );
}
