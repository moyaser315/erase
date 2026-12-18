import { useId, useState } from "react";
import { Button, Textarea } from "../../components/index.ts";
import { MAX_FOCUS_CHARS } from "./config.ts";
import { strings } from "./strings.ts";

export interface FocusEditorProps {
  value: string;
  onSave(focus: string): void;
  onSkip?: () => void;
  onBack?: () => void;
  saveLabel?: string;
  /** Hide the heading (the screen already has one). */
  bare?: boolean;
}

/** "What do you want your account to be about now?" with example chips. Saved in the project by the caller. */
export function FocusEditor({ value, onSave, onSkip, onBack, saveLabel, bare }: FocusEditorProps) {
  const t = strings.focus;
  const id = useId();
  const [text, setText] = useState(value);
  const over = text.length > MAX_FOCUS_CHARS;
  return (
    <div className="flex flex-col gap-3">
      {!bare && (
        <label htmlFor={id} className="text-lg font-bold">
          {t.title}
        </label>
      )}
      {!bare && <p className="text-sm text-fg-muted">{t.help}</p>}
      <Textarea
        id={id}
        aria-label={bare ? t.title : undefined}
        dir="auto"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={t.placeholder}
        rows={3}
        className="font-post"
      />
      <div className="flex items-center justify-between text-xs text-fg-muted">
        <span className={over ? "text-danger" : ""}>{t.count(text.length, MAX_FOCUS_CHARS)}</span>
        {text !== "" && (
          <Button variant="link" size="sm" onClick={() => setText("")}>
            {t.clear}
          </Button>
        )}
      </div>
      <div>
        <div className="mb-2 text-xs font-semibold text-fg-muted">{t.chipsLabel}</div>
        <div className="flex flex-wrap gap-2">
          {t.chips.map((chip) => (
            <button
              key={chip}
              type="button"
              onClick={() => setText(chip)}
              className="cursor-pointer rounded-full border border-line bg-surface px-3 py-1 text-sm hover:bg-surface-2"
            >
              {chip}
            </button>
          ))}
        </div>
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-3">
        {onBack && (
          <Button variant="ghost" onClick={onBack}>
            {strings.card.back}
          </Button>
        )}
        {onSkip && (
          <Button variant="secondary" onClick={onSkip}>
            {t.skip}
          </Button>
        )}
        <Button disabled={over} onClick={() => onSave(text.trim())}>
          {saveLabel ?? t.save}
        </Button>
      </div>
    </div>
  );
}
