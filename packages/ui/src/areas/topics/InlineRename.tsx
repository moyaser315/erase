import { useId, useState, type KeyboardEvent } from "react";
import { Button, Input } from "../../components/index.ts";
import { problemText, type RenameProblem } from "./model.ts";
import { strings } from "./strings.ts";

/** A name field in place of the topic's name. Enter saves, Escape cancels; the rule is always shown in plain words. */
export function InlineRename({
  initial,
  validate,
  onSave,
  onCancel,
}: {
  initial: string;
  validate(text: string): RenameProblem | null;
  /** May throw; the message is shown under the field. */
  onSave(text: string): void;
  onCancel(): void;
}) {
  const [text, setText] = useState(initial);
  const [failure, setFailure] = useState<string | null>(null);
  const ruleId = useId();
  const problem = text === initial ? null : validate(text);
  const shown = failure ?? (problem !== null && text.trim() !== "" ? problemText(problem) : null);
  const save = (): void => {
    const found = validate(text);
    if (found !== null) {
      setFailure(problemText(found));
      return;
    }
    try {
      onSave(text);
    } catch (error) {
      setFailure(error instanceof Error ? error.message : strings.edit.nameBad);
    }
  };
  const onKey = (event: KeyboardEvent): void => {
    if (event.key === "Enter") {
      event.preventDefault();
      save();
    } else if (event.key === "Escape") {
      event.preventDefault();
      onCancel();
    }
  };
  return (
    <div className="flex flex-col gap-1.5" data-testid="inline-rename">
      <Input
        autoFocus
        dir="auto"
        value={text}
        aria-label={strings.edit.renameLabel}
        aria-describedby={ruleId}
        aria-invalid={shown !== null}
        onChange={(e) => {
          setText(e.target.value);
          setFailure(null);
        }}
        onKeyDown={onKey}
      />
      <p id={ruleId} className="text-xs text-fg-muted">
        {strings.edit.nameRule}
      </p>
      {shown !== null ? (
        <p role="alert" className="text-xs font-semibold text-danger">
          {shown}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button size="sm" onClick={save} disabled={text.trim() === "" || (problem !== null && failure === null)}>
          {strings.edit.renameSave}
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>
          {strings.edit.cancel}
        </Button>
      </div>
    </div>
  );
}
