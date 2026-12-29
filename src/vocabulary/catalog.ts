import { VocabularyEngine } from "./engine.ts";
import type { VocabularyIdentity, VocabularyCapabilities } from "./types.ts";

export const MAX_VOCABULARY_BYTES = 8 * 1024 * 1024;
export interface VocabularyStorage {
  read(): Promise<unknown>;
  write(value: unknown): Promise<void>;
}
interface Entry {
  id: string;
  source: string;
  removed?: boolean;
}
interface Registry {
  version: 1;
  activeId: string;
  imports: Entry[];
  builtins: string[];
}
export interface VocabularyInfo extends VocabularyIdentity {
  builtin: boolean;
  terms: number;
  dimensions: string[];
  validation: "valid";
  capabilities: VocabularyCapabilities;
}
export class VocabularyCatalog {
  readonly builtin: VocabularyEngine;
  private state: Registry;
  private engines = new Map<string, VocabularyEngine>();
  private imported = new Map<string, VocabularyEngine>();
  private ready?: Promise<void>;
  private pending: Promise<unknown> = Promise.resolve();
  private listeners = new Set<() => void>();
  notice?: string;
  constructor(
    private readonly builtinSource: string,
    private readonly storage?: VocabularyStorage,
  ) {
    this.builtin = new VocabularyEngine(builtinSource);
    this.engines.set(this.builtin.identity.fingerprint, this.builtin);
    this.state = {
      version: 1,
      activeId: this.builtin.identity.id,
      imports: [],
      builtins: [builtinSource],
    };
  }
  private engine(source: string, id?: string): VocabularyEngine {
    if (new TextEncoder().encode(source).length > MAX_VOCABULARY_BYTES)
      throw new Error("Vocabulary JSON exceeds the 8 MiB limit.");
    const engine = new VocabularyEngine(source, {
      custom: true,
      id,
      reference: this.builtin,
    });
    if (
      !id &&
      engine.identity.fingerprint === this.builtin.identity.fingerprint
    )
      return this.builtin;
    this.imported.set(engine.identity.id, engine);
    this.engines.set(engine.identity.fingerprint, engine);
    return engine;
  }
  initialize() {
    return (this.ready ??= (async () => {
      if (!this.storage) return;
      try {
        const raw = (await this.storage.read()) as Registry | undefined;
        if (raw) {
          if (
            raw.version !== 1 ||
            !Array.isArray(raw.imports) ||
            !Array.isArray(raw.builtins) ||
            typeof raw.activeId !== "string"
          )
            throw new Error("Invalid retained vocabulary catalog.");
          const ids = new Set<string>();
          for (const entry of raw.imports) {
            if (
              !entry ||
              typeof entry.id !== "string" ||
              !/^custom-[a-f0-9]{64}$/u.test(entry.id) ||
              ids.has(entry.id) ||
              typeof entry.source !== "string" ||
              (entry.removed !== undefined &&
                typeof entry.removed !== "boolean")
            )
              throw new Error("Invalid retained vocabulary entry.");
            const engine = this.engine(entry.source, entry.id);
            if (entry.id !== "custom-" + engine.identity.fingerprint)
              throw new Error("Retained vocabulary fingerprint mismatch.");
            ids.add(entry.id);
          }
          for (const source of raw.builtins) {
            if (typeof source !== "string")
              throw new Error("Invalid archived built-in vocabulary.");
            const engine = new VocabularyEngine(source);
            this.engines.set(engine.identity.fingerprint, engine);
          }
          if (
            raw.activeId !== this.builtin.identity.id &&
            !raw.imports.some((e) => e.id === raw.activeId && !e.removed)
          )
            throw new Error("Selected vocabulary is unavailable.");
          this.state = raw;
        }
        // Preserve default definitions for histories across future plugin updates.
        if (!this.state.builtins.includes(this.builtinSource))
          this.state = {
            ...this.state,
            builtins: [...this.state.builtins, this.builtinSource],
          };
        this.engines.set(this.builtin.identity.fingerprint, this.builtin);
        if (!raw || !raw.builtins.includes(this.builtinSource))
          await this.storage.write(this.state);
      } catch (error) {
        this.state = {
          version: 1,
          activeId: this.builtin.identity.id,
          imports: [],
          builtins: [this.builtinSource],
        };
        this.notice = `Retained vocabulary catalog unavailable; built-in default used without overwriting the catalog. ${error instanceof Error ? error.message : "Storage error"}`;
      }
    })());
  }
  active(): VocabularyEngine {
    if (this.state.activeId === this.builtin.identity.id) return this.builtin;
    const entry = this.state.imports.find(
      (e) => e.id === this.state.activeId && !e.removed,
    )!;
    return this.imported.get(entry.id)!;
  }
  list(): VocabularyInfo[] {
    const engines = [
      this.builtin,
      ...this.state.imports
        .filter((e) => !e.removed)
        .map((e) => this.imported.get(e.id)!),
    ];
    return engines.map((engine) => ({
      ...engine.identity,
      builtin: engine === this.builtin,
      terms: engine.vocabulary.term_count,
      dimensions: engine.vocabulary.facets.map((f) => f.name),
      validation: "valid",
      capabilities: engine.capabilities,
    }));
  }
  resolve(fingerprint: string) {
    return this.engines.get(fingerprint);
  }
  source(id: string): string {
    if (id === this.builtin.identity.id) return this.builtinSource;
    const entry = this.state.imports.find((e) => e.id === id && !e.removed);
    if (!entry)
      throw new Error(
        "Imported vocabulary is not retained in the selection list.",
      );
    return entry.source;
  }
  private update(action: () => Promise<void>) {
    const result = this.pending.then(action);
    this.pending = result.catch(() => {});
    return result;
  }
  private async persist(next: Registry) {
    if (!this.storage)
      throw new Error(
        "Retained vocabulary storage is unavailable in this profile.",
      );
    if (this.notice)
      throw new Error(
        "Restore the built-in default to repair the vocabulary catalog before changing it.",
      );
    await this.storage.write(next);
    this.state = next;
    for (const listener of this.listeners) {
      try {
        listener();
      } catch {
        /* A closed view cannot undo an already persisted selection. */
      }
    }
  }
  async import(json: string): Promise<string> {
    const candidate = this.engine(json);
    const id = candidate.identity.id;
    if (candidate.identity.fingerprint === this.builtin.identity.fingerprint)
      return this.builtin.identity.id;
    await this.update(async () => {
      const imports = this.state.imports.filter((e) => e.id !== id);
      await this.persist({
        ...this.state,
        imports: [...imports, { id, source: json }],
      });
    });
    return id; // Import validates/retains; activation is a separate explicit choice.
  }
  select(id: string) {
    return this.update(async () => {
      if (
        id !== this.builtin.identity.id &&
        !this.state.imports.some((e) => e.id === id && !e.removed)
      )
        throw new Error("Select a retained validated vocabulary.");
      await this.persist({ ...this.state, activeId: id });
    });
  }
  restore() {
    return this.update(async () => {
      if (!this.storage) {
        this.state.activeId = this.builtin.identity.id;
        return;
      }
      const notice = this.notice;
      this.notice = undefined;
      try {
        await this.persist({
          ...this.state,
          activeId: this.builtin.identity.id,
        });
      } catch (error) {
        this.notice = notice;
        throw error;
      }
    });
  }
  remove(id: string) {
    return this.update(async () => {
      if (id === this.builtin.identity.id)
        throw new Error("The built-in default cannot be removed.");
      if (!this.state.imports.some((e) => e.id === id && !e.removed))
        throw new Error("Imported vocabulary not found.");
      await this.persist({
        ...this.state,
        activeId:
          this.state.activeId === id
            ? this.builtin.identity.id
            : this.state.activeId,
        imports: this.state.imports.map((e) =>
          e.id === id ? { ...e, removed: true } : e,
        ),
      });
      // Archive is read-only provenance for historical review; originals are never accessed.
    });
  }
  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}

export interface VocabularyService {
  openExplorer?(
    parent: Window | null,
    id?: string,
    termId?: string,
  ): Promise<void>;
  closeExplorer?(): void;
  catalog: VocabularyCatalog;
  importFile(parent: Window | null): Promise<string | undefined>;
  exportFile(id: string, parent: Window | null): Promise<void>;
}
