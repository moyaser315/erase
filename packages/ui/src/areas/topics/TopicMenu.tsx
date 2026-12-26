import { EyeOff, GitMerge, MoreHorizontal, Pencil } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../../components/index.ts";
import { strings } from "./strings.ts";

/** The "more" menu of a topic: rename, merge, hide. */
export function TopicMenu({ name, onRename, onMerge, onHide }: { name: string; onRename(): void; onMerge(): void; onHide(): void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={strings.tile.menu(name)}
        className="inline-flex size-9 cursor-pointer items-center justify-center rounded-full text-fg-muted hover:bg-surface-2 hover:text-fg"
      >
        <MoreHorizontal className="size-5" aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={onRename}>
          <Pencil className="size-4" aria-hidden /> {strings.edit.rename}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onMerge}>
          <GitMerge className="size-4" aria-hidden /> {strings.edit.merge}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onHide}>
          <EyeOff className="size-4" aria-hidden /> {strings.edit.hide}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
