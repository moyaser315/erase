import { DropdownMenu as M, Popover as P, AlertDialog as A } from "radix-ui";
import type { ComponentProps } from "react";
import { cn } from "../../lib/cn.ts";

export const DropdownMenu = M.Root;
export const DropdownMenuTrigger = M.Trigger;
export function DropdownMenuContent({ className, ...props }: ComponentProps<typeof M.Content>) {
  return (
    <M.Portal>
      <M.Content
        sideOffset={6}
        className={cn("z-50 min-w-44 rounded-xl border border-line bg-bg p-1 shadow-lg", className)}
        {...props}
      />
    </M.Portal>
  );
}
export function DropdownMenuItem({ className, ...props }: ComponentProps<typeof M.Item>) {
  return (
    <M.Item
      className={cn("flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm outline-none data-[highlighted]:bg-surface-2", className)}
      {...props}
    />
  );
}

export const Popover = P.Root;
export const PopoverTrigger = P.Trigger;
export function PopoverContent({ className, ...props }: ComponentProps<typeof P.Content>) {
  return (
    <P.Portal>
      <P.Content
        sideOffset={6}
        className={cn("z-50 w-72 rounded-xl border border-line bg-bg p-4 shadow-lg", className)}
        {...props}
      />
    </P.Portal>
  );
}

/** For confirmations that need a deliberate click (the typed confirmation for deletion is a screen, not this). */
export const AlertDialog = A.Root;
export const AlertDialogTrigger = A.Trigger;
export const AlertDialogAction = A.Action;
export const AlertDialogCancel = A.Cancel;
export function AlertDialogContent({
  className,
  title,
  description,
  children,
  ...props
}: ComponentProps<typeof A.Content> & { title: string; description: string }) {
  return (
    <A.Portal>
      <A.Overlay className="fixed inset-0 z-40 bg-black/50" />
      <A.Content
        className={cn("fixed left-1/2 top-1/2 z-50 w-[min(92vw,30rem)] -translate-x-1/2 -translate-y-1/2 rounded-card border border-line bg-bg p-6 shadow-xl", className)}
        {...props}
      >
        <A.Title className="text-lg font-bold">{title}</A.Title>
        <A.Description className="mt-1 text-sm text-fg-muted">{description}</A.Description>
        <div className="mt-5 flex justify-end gap-2">{children}</div>
      </A.Content>
    </A.Portal>
  );
}
