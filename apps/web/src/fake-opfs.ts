// A small in-memory stand-in for the origin private file system (the real one is exercised by the e2e test).
// Mirrors the parts the app uses, including the errors a browser throws.

function notFound(): DOMException {
  return new DOMException("not found", "NotFoundError");
}

class FakeFile {
  bytes = new Uint8Array();
}

class FakeWritable {
  private buffer: Uint8Array<ArrayBuffer>;
  private position = 0;
  private readonly target: FakeFile;
  constructor(target: FakeFile, keep: boolean) {
    this.target = target;
    this.buffer = keep ? target.bytes.slice() : new Uint8Array();
  }
  async seek(position: number): Promise<void> {
    this.position = position;
  }
  async write(data: Uint8Array): Promise<void> {
    const end = this.position + data.length;
    if (end > this.buffer.length) {
      const grown = new Uint8Array(end);
      grown.set(this.buffer);
      this.buffer = grown;
    }
    this.buffer.set(data, this.position);
    this.position = end;
  }
  async close(): Promise<void> {
    this.target.bytes = this.buffer; // swapped in on close, like the real swap file
  }
  async abort(): Promise<void> {}
}

export class FakeFileHandle {
  readonly kind = "file";
  readonly name: string;
  private readonly file: FakeFile;
  private readonly parent: FakeDirHandle;
  constructor(name: string, file: FakeFile, parent: FakeDirHandle) {
    this.name = name;
    this.file = file;
    this.parent = parent;
  }
  async getFile(): Promise<{ size: number; arrayBuffer(): Promise<ArrayBuffer> }> {
    const bytes = this.file.bytes.slice();
    return { size: bytes.length, arrayBuffer: async () => bytes.buffer as ArrayBuffer };
  }
  async createWritable(options?: { keepExistingData?: boolean }): Promise<FakeWritable> {
    return new FakeWritable(this.file, options?.keepExistingData === true);
  }
  /** Browsers without `move` get the copy fallback: build with `withMove: false`. */
  async move(dir: FakeDirHandle, name: string): Promise<void> {
    this.parent.files.delete(this.name);
    dir.files.set(name, this.file);
  }
}

export class FakeDirHandle {
  readonly kind = "directory";
  readonly files = new Map<string, FakeFile>();
  readonly dirs = new Map<string, FakeDirHandle>();
  readonly name: string;
  private readonly withMove: boolean;
  constructor(name = "", withMove = true) {
    this.name = name;
    this.withMove = withMove;
  }
  async getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<FakeDirHandle> {
    let dir = this.dirs.get(name);
    if (dir === undefined) {
      if (this.files.has(name)) throw new DOMException("not a directory", "TypeMismatchError");
      if (options?.create !== true) throw notFound();
      dir = new FakeDirHandle(name, this.withMove);
      this.dirs.set(name, dir);
    }
    return dir;
  }
  async getFileHandle(name: string, options?: { create?: boolean }): Promise<FakeFileHandle> {
    let file = this.files.get(name);
    if (file === undefined) {
      if (this.dirs.has(name)) throw new DOMException("not a file", "TypeMismatchError");
      if (options?.create !== true) throw notFound();
      file = new FakeFile();
      this.files.set(name, file);
    }
    const handle = new FakeFileHandle(name, file, this);
    if (!this.withMove) (handle as unknown as { move?: unknown }).move = undefined;
    return handle;
  }
  async removeEntry(name: string, options?: { recursive?: boolean }): Promise<void> {
    if (this.files.delete(name)) return;
    const dir = this.dirs.get(name);
    if (dir === undefined) throw notFound();
    if (!options?.recursive && (dir.files.size > 0 || dir.dirs.size > 0)) {
      throw new DOMException("not empty", "InvalidModificationError");
    }
    this.dirs.delete(name);
  }
  async *entries(): AsyncGenerator<[string, { kind: "file" | "directory" }]> {
    for (const name of this.files.keys()) yield [name, { kind: "file" }];
    for (const name of this.dirs.keys()) yield [name, { kind: "directory" }];
  }
}

export function fakeOpfsRoot(withMove = true): FileSystemDirectoryHandle {
  return new FakeDirHandle("", withMove) as unknown as FileSystemDirectoryHandle;
}
