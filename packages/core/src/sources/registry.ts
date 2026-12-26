import { CoreError } from "../errors.ts";
import { archivePaths } from "./files.ts";
import type { ArchiveInput, ArchiveLimits, SourceArchive, SourceDefinition, SourceId } from "./types.ts";

/** The sources an app (or a worker) knows. Built once at startup; nothing registers itself. */
export class SourceRegistry {
  private readonly byId = new Map<SourceId, SourceDefinition>();

  constructor(sources: Iterable<SourceDefinition> = []) {
    for (const source of sources) this.register(source);
  }

  /** Adds a source. Throws on a duplicate id. */
  register(source: SourceDefinition): this {
    if (this.byId.has(source.id)) throw new CoreError("source_unknown", `source "${source.id}" is registered twice`);
    this.byId.set(source.id, source);
    return this;
  }

  has(id: SourceId): boolean {
    return this.byId.has(id);
  }

  find(id: SourceId): SourceDefinition | undefined {
    return this.byId.get(id);
  }

  /** The source, or `source_unknown`. */
  get(id: SourceId): SourceDefinition {
    const source = this.byId.get(id);
    if (source === undefined) throw new CoreError("source_unknown", `no source "${id}" is registered`);
    return source;
  }

  list(): SourceDefinition[] {
    return [...this.byId.values()];
  }

  /** Sources whose importer recognizes these file names, in registration order. */
  detect(paths: readonly string[]): SourceDefinition[] {
    return this.list().filter((s) => s.importer.detect(paths));
  }

  /** The one source that recognizes the input; `archive_unrecognized` for none or several. */
  detectInput(input: ArchiveInput): SourceDefinition {
    const matches = this.detect(archivePaths(input));
    if (matches.length !== 1) {
      throw new CoreError("archive_unrecognized", matches.length === 0 ? "this is not an export from a supported platform" : "this export matches more than one platform");
    }
    return matches[0]!;
  }

  /** Parses the input with the named source, or the one that recognizes it. */
  async parse(input: ArchiveInput, options: { sourceId?: SourceId; limits?: ArchiveLimits } = {}): Promise<SourceArchive> {
    const source = options.sourceId === undefined ? this.detectInput(input) : this.get(options.sourceId);
    return source.importer.parse(input, options.limits);
  }

  /** Every host any registered source allows the app to open. */
  hosts(): string[] {
    return [...new Set(this.list().flatMap((s) => [...s.hosts]))];
  }
}
