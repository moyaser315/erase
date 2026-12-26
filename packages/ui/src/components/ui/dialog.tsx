import { Dialog as D } from "radix-ui";
import { X } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "../../lib/cn.ts";

export const Dialog = D.Root;
export const DialogTrigger = D.Trigger;
export const DialogClose = D.Close;

export function DialogContent({
  className,
  children,
  title,
  description,
  ...props
}: ComponentProps<typeof D.Content> & { title: string; description?: string; children?: ReactNode }) {
  return (
    <D.Portal>
      <D.Overlay className="fixed inset-0 z-40 animate-fade-in bg-[var(--overlay)] backdrop-blur-[2px]" />
      <D.Content
        className={cn(
          "fixed left-1/2 top-1/2 z-50 w-[min(92vw,34rem)] max-h-[88vh] -translate-x-1/2 -translate-y-1/2 animate-pop-in overflow-auto rounded-2xl border border-line bg-surface p-6 shadow-xl",
          className,
        )}
        {...props}
      >
        <D.Title className="pe-8 text-lg font-semibold tracking-tight">{title}</D.Title>
        {description ? (
          <D.Description className="mt-1 text-sm text-fg-muted">{description}</D.Description>
        ) : (
          <D.Description className="sr-only">{title}</D.Description>
        )}
        <div className="mt-4">{children}</div>
        <D.Close aria-label="Close" className="absolute end-4 top-4 cursor-pointer rounded-lg p-1.5 text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg">
          <X className="size-4" />
        </D.Close>
      </D.Content>
    </D.Portal>
  );
}
