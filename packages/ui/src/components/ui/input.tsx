import type { ComponentProps } from "react";
import { cn } from "../../lib/cn.ts";

const field =
  "w-full rounded-control border border-line-strong bg-surface px-3.5 py-2.5 text-sm text-fg shadow-xs transition-[border-color,box-shadow] duration-150 placeholder:text-fg-muted hover:border-line-strong focus-visible:border-accent focus-visible:outline-offset-0 disabled:opacity-50";

/** React 19 passes `ref` as a normal prop, so callers can focus the field. */
export function Input({ className, ...props }: ComponentProps<"input">) {
  return <input className={cn(field, className)} {...props} />;
}
export function Textarea({ className, ...props }: ComponentProps<"textarea">) {
  return <textarea className={cn(field, "min-h-24", className)} {...props} />;
}
