import { Search, X } from "lucide-react";
import type { RefObject } from "react";
import { Input } from "../../components/ui/input.tsx";

/** The shared `Input` with a search icon and a clear button; `/` focuses it through `inputRef`. */
export function SearchField({
  inputRef,
  value,
  onChange,
  label,
  placeholder,
  clearLabel,
}: {
  inputRef: RefObject<HTMLInputElement | null>;
  value: string;
  onChange(value: string): void;
  label: string;
  placeholder: string;
  clearLabel: string;
}) {
  return (
    <div className="relative min-w-60 max-w-xl flex-1">
      <Search className="pointer-events-none absolute start-4 top-1/2 size-4 -translate-y-1/2 text-fg-muted" aria-hidden />
      <Input
        ref={inputRef}
        type="search"
        dir="auto"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") onChange("");
        }}
        aria-label={label}
        placeholder={placeholder}
        className="pe-10 ps-10 [&::-webkit-search-cancel-button]:hidden"
      />
      {value !== "" ? (
        <button
          type="button"
          onClick={() => {
            onChange("");
            inputRef.current?.focus();
          }}
          aria-label={clearLabel}
          className="absolute end-2 top-1/2 inline-flex size-7 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full text-fg-muted hover:bg-surface-2"
        >
          <X className="size-4" aria-hidden />
        </button>
      ) : null}
    </div>
  );
}
