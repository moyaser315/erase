import type { ReactNode } from "react";

/** Says what to do next instead of showing nothing: a soft icon, a title, one sentence, one action. */
export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-2 px-6 py-16 text-center">
      {icon ? (
        <div aria-hidden className="mb-2 flex size-14 items-center justify-center rounded-2xl bg-surface-2 text-fg-muted [&_svg]:size-7">
          {icon}
        </div>
      ) : null}
      <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
      {description ? <p className="text-fg-muted">{description}</p> : null}
      {action ? <div className="mt-3">{action}</div> : null}
    </div>
  );
}
