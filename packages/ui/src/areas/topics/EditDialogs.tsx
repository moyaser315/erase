import { useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  Button,
  Dialog,
  DialogClose,
  DialogContent,
} from "../../components/index.ts";
import { mergeTargets, type TopicModel } from "./model.ts";
import { strings } from "./strings.ts";

export type EditDialog = { kind: "merge"; source: number; target: number | null } | { kind: "hide"; id: number } | null;

/** The merge and hide confirmations. Both end in one undoable change. */
export function EditDialogs({
  model,
  dialog,
  onClose,
  onMerge,
  onHide,
}: {
  model: TopicModel;
  dialog: EditDialog;
  onClose(): void;
  onMerge(source: number, target: number): void;
  onHide(id: number): void;
}) {
  return (
    <>
      <MergeDialog model={model} dialog={dialog?.kind === "merge" ? dialog : null} onClose={onClose} onMerge={onMerge} />
      <HideDialog model={model} id={dialog?.kind === "hide" ? dialog.id : null} onClose={onClose} onHide={onHide} />
    </>
  );
}

function MergeDialog({
  model,
  dialog,
  onClose,
  onMerge,
}: {
  model: TopicModel;
  dialog: { source: number; target: number | null } | null;
  onClose(): void;
  onMerge(source: number, target: number): void;
}) {
  // Remember what was picked; reset whenever a new merge starts.
  const [picked, setPicked] = useState<{ key: string; target: number | null }>({ key: "", target: null });
  const key = dialog ? `${dialog.source}:${dialog.target}` : "";
  const target = dialog === null ? null : picked.key === key ? picked.target : dialog.target;
  const sourceName = dialog ? (model.lens.names[dialog.source] ?? "") : "";
  const sourceCount = dialog ? (model.profiles.find((p) => p.id === dialog.source)?.count ?? 0) : 0;
  const options = dialog ? mergeTargets(model, dialog.source) : [];
  return (
    <Dialog open={dialog !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      {dialog !== null ? (
        <DialogContent title={strings.edit.mergeTitle(sourceName)} description={strings.edit.mergeBody(sourceName, sourceCount)}>
          <label className="mb-1 block text-sm font-semibold" htmlFor="merge-target">
            {strings.edit.mergeTarget}
          </label>
          <select
            id="merge-target"
            dir="auto"
            value={target === null ? "" : String(target)}
            onChange={(e) => setPicked({ key, target: e.target.value === "" ? null : Number(e.target.value) })}
            className="h-10 w-full cursor-pointer rounded-xl border border-line bg-bg px-3 text-sm"
          >
            <option value="">{strings.edit.mergePick}</option>
            {options.map((p) => (
              <option key={p.id} value={String(p.id)}>
                {p.name} ({strings.posts(p.count)})
              </option>
            ))}
          </select>
          <div className="mt-5 flex justify-end gap-2">
            <DialogClose asChild>
              <Button variant="ghost">{strings.edit.cancel}</Button>
            </DialogClose>
            <Button
              disabled={target === null}
              onClick={() => {
                if (target === null) return;
                onMerge(dialog.source, target);
                onClose();
              }}
            >
              {strings.edit.mergeConfirm}
            </Button>
          </div>
        </DialogContent>
      ) : null}
    </Dialog>
  );
}

function HideDialog({ model, id, onClose, onHide }: { model: TopicModel; id: number | null; onClose(): void; onHide(id: number): void }) {
  const name = id === null ? "" : (model.lens.names[id] ?? "");
  const count = id === null ? 0 : (model.profiles.find((p) => p.id === id)?.count ?? 0);
  return (
    <AlertDialog open={id !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      {id !== null ? (
        <AlertDialogContent title={strings.edit.hideTitle(name)} description={strings.edit.hideBody(name, count, model.source)}>
          <AlertDialogCancel asChild>
            <Button variant="ghost">{strings.edit.cancel}</Button>
          </AlertDialogCancel>
          <AlertDialogAction asChild>
            <Button
              onClick={() => {
                onHide(id);
                onClose();
              }}
            >
              {strings.edit.hideConfirm}
            </Button>
          </AlertDialogAction>
        </AlertDialogContent>
      ) : null}
    </AlertDialog>
  );
}
