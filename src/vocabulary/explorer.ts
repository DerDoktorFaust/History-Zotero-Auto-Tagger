import type { VocabularyCatalog } from "./catalog.ts";
import type { VocabularyEngine } from "./engine.ts";
import { normalize } from "./normalization.ts";
import type { Term } from "./types.ts";

export const EXPLORER_PAGE_SIZE = 75;
/** One local projection per already validated engine. No retrieval/model service. */
export class ExplorerIndex {
  private readonly rows;
  constructor(readonly engine: VocabularyEngine) {
    this.rows = engine.vocabulary.terms
      .map((term) => ({
        term,
        label: normalize(term.label),
        id: normalize(term.id),
        aliases: term.aliases.map(normalize),
        text: normalize(term.definition + "\n" + term.scope_note),
      }))
      .sort(
        (a, b) => a.label.localeCompare(b.label) || a.id.localeCompare(b.id),
      );
  }
  search(query = "", facet = "", rootsOnly = false): Term[] {
    const q = normalize(query);
    const buckets: Term[][] = [[], [], [], [], []];
    for (const row of this.rows) {
      const t = row.term;
      if (facet && t.facet !== facet) continue;
      if (rootsOnly && t.broader.length) continue;
      const rank =
        !q || row.label === q
          ? 0
          : row.label.startsWith(q)
            ? 1
            : row.label.includes(q)
              ? 2
              : row.id.includes(q) || row.aliases.some((s) => s.includes(q))
                ? 3
                : row.text.includes(q)
                  ? 4
                  : -1;
      if (rank >= 0) buckets[rank]!.push(t);
    }
    return buckets.flat();
  }
}
const indexes = new WeakMap<VocabularyEngine, ExplorerIndex>();
export function explorerIndex(engine: VocabularyEngine) {
  let index = indexes.get(engine);
  if (!index) indexes.set(engine, (index = new ExplorerIndex(engine)));
  return index;
}
/** Inspection state is independent of the catalog's active classification choice. */
export class VocabularyExplorer {
  vocabularyId: string;
  termId?: string;
  query = "";
  facet = "";
  rootsOnly = false;
  page = 0;
  private trail: string[] = [];
  constructor(
    readonly catalog: VocabularyCatalog,
    id?: string,
  ) {
    this.vocabularyId = id ?? catalog.active().identity.id;
    this.refresh();
  }
  get engine() {
    const info = this.catalog.list().find((v) => v.id === this.vocabularyId)!;
    return this.catalog.resolve(info.fingerprint)!;
  }
  get term() {
    return this.termId ? this.engine.get(this.termId) : undefined;
  }
  get canGoBack() {
    return this.trail.length > 0;
  }
  refresh() {
    if (!this.catalog.list().some((v) => v.id === this.vocabularyId))
      this.inspect(this.catalog.active().identity.id);
    if (this.termId && !this.engine.get(this.termId)) this.termId = undefined;
  }
  inspect(id: string) {
    if (!this.catalog.list().some((v) => v.id === id)) return;
    this.vocabularyId = id;
    this.termId = undefined;
    this.query = this.facet = "";
    this.rootsOnly = false;
    this.page = 0;
    this.trail = [];
  }
  navigate(id: string, relationship = false) {
    if (!this.engine.get(id)) return;
    if (this.termId && this.termId !== id) {
      this.trail.push(this.termId);
      if (this.trail.length > 100) this.trail.shift();
    }
    this.termId = id;
    if (relationship) {
      this.query = this.facet = "";
      this.rootsOnly = false;
      this.page = Math.floor(
        this.matches().findIndex((t) => t.id === id) / EXPLORER_PAGE_SIZE,
      );
    }
  }
  back() {
    const id = this.trail.pop();
    if (id) {
      this.termId = undefined;
      this.navigate(id, true);
    }
  }
  matches() {
    return explorerIndex(this.engine).search(
      this.query,
      this.facet,
      this.rootsOnly,
    );
  }
  results() {
    const matches = this.matches();
    this.page = Math.max(
      0,
      Math.min(this.page, Math.ceil(matches.length / EXPLORER_PAGE_SIZE) - 1),
    );
    return {
      total: matches.length,
      terms: matches.slice(
        this.page * EXPLORER_PAGE_SIZE,
        (this.page + 1) * EXPLORER_PAGE_SIZE,
      ),
    };
  }
}
