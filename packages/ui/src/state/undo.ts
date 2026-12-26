/** One undoable step. `undo` and `redo` must be inverse and idempotent per call. */
export interface UndoEntry {
  label: string;
  undo(): void;
  redo(): void;
}

/** A bounded undo/redo history. A new push clears what could be redone. */
export class UndoStack {
  private done: UndoEntry[] = [];
  private undone: UndoEntry[] = [];

  readonly limit: number;

  constructor(limit = 200) {
    this.limit = limit;
  }

  push(entry: UndoEntry): void {
    this.done.push(entry);
    if (this.done.length > this.limit) this.done.shift();
    this.undone = [];
  }

  undo(): UndoEntry | null {
    const entry = this.done.pop();
    if (!entry) return null;
    entry.undo();
    this.undone.push(entry);
    return entry;
  }

  redo(): UndoEntry | null {
    const entry = this.undone.pop();
    if (!entry) return null;
    entry.redo();
    this.done.push(entry);
    return entry;
  }

  clear(): void {
    this.done = [];
    this.undone = [];
  }

  get undoLabel(): string | null {
    return this.done[this.done.length - 1]?.label ?? null;
  }

  get redoLabel(): string | null {
    return this.undone[this.undone.length - 1]?.label ?? null;
  }
}
