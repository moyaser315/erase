import { DeleteSection } from "../../features/delete/index.ts";
import type { AccountRef } from "../../state/index.ts";
import type { KindCounts } from "./plan.ts";

/** What the deletion flow gets from Clean up: the open account and the posts marked for removal. */
export interface DeleteSlotProps {
  account: AccountRef;
  selection: {
    /** Post ids to delete, in archive order. */
    ids: readonly string[];
    /** Counts by kind of the selection. */
    counts: KindCounts;
    /** Posts that stay. */
    keptCount: number;
    /** Every post in the archive. */
    totalCount: number;
  };
}

/** The deletion flow (features/delete): methods from the account's source, dry run, typed confirmation, run. */
export function DeleteSlot({ account, selection }: DeleteSlotProps) {
  return <DeleteSection account={account} selection={selection} />;
}
