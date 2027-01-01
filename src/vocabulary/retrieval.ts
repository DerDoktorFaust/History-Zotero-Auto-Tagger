import { finishWork } from "../cooperative.ts";
import {
  compareIds,
  fold,
  normalize,
  normalizeSpacing,
} from "./normalization.ts";
import type { ContextExpression, Facet, Term, Vocabulary } from "./types.ts";

export interface MatchSignal {
  expression: string;
  kind: "label" | "alias" | "contextual";
  candidateTermIds: readonly string[];
  scopeNote?: string;
  caseSensitive: boolean;
  occurrences: number;
}

interface IndexedExpression extends Omit<MatchSignal, "occurrences"> {
  normalized: string;
  tokens: number;
}

function tokenize(text: string) {
  return [...text.matchAll(/[\p{L}\p{M}\p{N}\p{Pc}]+|[^\s]/gu)];
}

function acronym(text: string): boolean {
  return /^[A-Z][A-Z0-9]{1,9}$/.test(text);
}

const stopWords = new Set(
  "the a an and of in on to for by with from as at is are was were be been or that this these those it its into through during between their which who what why how der die das den dem des ein eine einer eines einem einen und oder von vom im in am an zu zum zur mit auf aus bei für über nach vor als ist sind war werden sich durch zwischen sowie durch".split(
    " ",
  ),
);

function words(text: string): Set<string> {
  return new Set(
    (normalize(text).match(/[\p{L}\p{M}\p{N}]+/gu) ?? []).filter(
      (word) => word.length >= 3 && !stopWords.has(word),
    ),
  );
}

export interface Candidate {
  id: string;
  label: string;
  facet: string;
  definition: string;
  distinctiveScope?: string;
  score: number;
  signals: readonly MatchSignal[];
  lexicalMatches: readonly string[];
  relationshipMatches: readonly {
    from: string;
    relationship: "broader" | "narrower" | "related";
  }[];
}

export interface SearchOptions {
  limit?: number;
  offset?: number;
  facets?: readonly string[];
  expand?: boolean;
}

export interface SearchResult {
  candidates: Candidate[];
  total: number;
  nextOffset: number | null;
  signals: MatchSignal[];
}

export class VocabularyRetrieval {
  private readonly expressions = new Map<string, IndexedExpression[]>();
  private readonly postings = new Map<string, Map<string, number>>();
  private readonly terms: Map<string, Term>;
  private readonly facets: Map<string, Facet>;
  private readonly children = new Map<string, string[]>();
  private readonly acronymWords = new Set<string>();

  constructor(vocabulary: Vocabulary) {
    this.terms = new Map(vocabulary.terms.map((term) => [term.id, term]));
    this.facets = new Map(vocabulary.facets.map((facet) => [facet.id, facet]));
    const contextual = new Map(
      vocabulary.contextual_search_expressions.map((entry) => [
        normalize(entry.expression),
        entry,
      ]),
    );
    for (const entry of contextual.values()) this.addContext(entry);
    for (const term of vocabulary.terms) {
      for (const [expression, kind] of [
        [term.label, "label"],
        ...term.aliases.map((alias) => [alias, "alias"]),
      ] as [string, "label" | "alias"][]) {
        if (acronym(expression)) this.acronymWords.add(normalize(expression));
        if (!contextual.has(normalize(expression)))
          this.addExpression({ expression, kind, candidateTermIds: [term.id] });
      }
      const facet = this.facets.get(term.facet)!;
      const fields: [string, number][] = [
        [term.label, 4],
        [term.aliases.join(" "), 4],
        [term.definition, 2],
        [term.scope_note === facet.assignment_rule ? "" : term.scope_note, 1],
        [facet.name, 0.25],
        [facet.definition, 0.15],
      ];
      for (const [field, weight] of fields) {
        for (const word of words(field)) this.addPosting(word, term.id, weight);
      }
      for (const parent of term.broader) {
        const children = this.children.get(parent) ?? [];
        children.push(term.id);
        this.children.set(parent, children);
      }
    }
    // Acronyms are handled exclusively by original-case phrase matching.
    for (const word of this.acronymWords) this.postings.delete(word);
  }

  private addPosting(word: string, id: string, weight: number): void {
    const postings = this.postings.get(word) ?? new Map<string, number>();
    postings.set(id, Math.max(postings.get(id) ?? 0, weight));
    this.postings.set(word, postings);
  }

  private addContext(entry: ContextExpression): void {
    this.addExpression({
      expression: entry.expression,
      kind: "contextual",
      candidateTermIds: entry.candidate_term_ids,
      scopeNote: entry.scope_note,
    });
  }

  private addExpression(
    entry: Omit<MatchSignal, "occurrences" | "caseSensitive">,
  ): void {
    const normalized = normalize(entry.expression);
    const tokens = tokenize(normalized);
    const first = tokens[0]?.[0];
    if (!first) return;
    const caseSensitive = acronym(entry.expression);
    if (caseSensitive) this.acronymWords.add(normalized);
    const bucket = this.expressions.get(first) ?? [];
    bucket.push({ ...entry, normalized, tokens: tokens.length, caseSensitive });
    this.expressions.set(first, bucket);
  }

  private *matches(source: string) {
    const incoming = source.matchAll(/[\p{L}\p{M}\p{N}\p{Pc}]+|[^\s]/gu);
    const lookahead: RegExpMatchArray[] = [];
    let index = 0;
    for (;;) {
      if (index++ % 256 === 0) yield;
      const next = lookahead.shift() ?? incoming.next().value;
      if (!next) break;
      const first = next;
      const firstFolded = fold(first[0]);
      const bucket = this.expressions.get(firstFolded);
      if (!bucket) continue;
      const folds: (string | undefined)[] = [undefined, firstFolded];
      for (const entry of bucket) {
        while (lookahead.length < entry.tokens - 1) {
          const next = incoming.next();
          if (next.done) break;
          lookahead.push(next.value);
        }
        const last = entry.tokens === 1 ? first : lookahead[entry.tokens - 2];
        if (!last) continue;
        const end = last.index! + last[0].length;
        if (
          (folds[entry.tokens] ??= fold(source.slice(first.index, end))) ===
            entry.normalized &&
          (!entry.caseSensitive ||
            source.slice(first.index, end) ===
              normalizeSpacing(entry.expression))
        ) {
          yield { entry, start: first.index!, end };
        }
      }
    }
  }

  /** Offsets refer to the spelling in normalizeSpacing(text). */
  matchSpans(text: string) {
    return [...this.matches(normalizeSpacing(text))]
      .filter((match) => match !== undefined)
      .map(({ entry, start, end }) => ({
        expression: entry.expression,
        kind: entry.kind,
        candidateTermIds: entry.candidateTermIds,
        caseSensitive: entry.caseSensitive,
        start,
        end,
      }));
  }

  matchText(text: string): MatchSignal[] {
    return finishWork(this.matchTextWork(text));
  }

  *matchTextWork(text: string): Generator<void, MatchSignal[]> {
    const matched = new Map<IndexedExpression, number>();
    for (const match of this.matches(normalizeSpacing(text))) {
      if (!match) yield;
      else matched.set(match.entry, (matched.get(match.entry) ?? 0) + 1);
    }
    return [...matched]
      .map(([entry, occurrences]) => ({
        expression: entry.expression,
        kind: entry.kind,
        candidateTermIds: entry.candidateTermIds,
        scopeNote: entry.scopeNote,
        caseSensitive: entry.caseSensitive,
        occurrences,
      }))
      .sort((a, b) => compareIds(a.expression, b.expression));
  }

  search(text: string, options: SearchOptions = {}): SearchResult {
    return finishWork(this.searchWork(text, options));
  }

  *searchWork(
    text: string,
    options: SearchOptions = {},
    matched?: MatchSignal[],
  ): Generator<void, SearchResult> {
    const { limit = 40, offset = 0, facets, expand = false } = options;
    if (
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      !Number.isSafeInteger(offset) ||
      offset < 0
    )
      throw new Error("Invalid search pagination");
    if (facets?.some((facet) => !this.facets.has(facet)))
      throw new Error("Unknown search facet");
    const signals = matched ?? (yield* this.matchTextWork(text));
    const ranks = new Map<
      string,
      {
        score: number;
        signals: MatchSignal[];
        lexicalMatches: string[];
        relationshipMatches: Candidate["relationshipMatches"][number][];
      }
    >();
    const rank = (id: string) => {
      let row = ranks.get(id);
      if (!row) {
        row = {
          score: 0,
          signals: [],
          lexicalMatches: [],
          relationshipMatches: [],
        };
        ranks.set(id, row);
      }
      return row;
    };
    for (const signal of signals) {
      for (const id of signal.candidateTermIds) {
        const row = rank(id);
        row.score +=
          signal.kind === "label" ? 32 : signal.kind === "alias" ? 30 : 24;
        row.signals.push(signal);
      }
    }
    let postingCount = 0;
    for (const word of [...words(text)].sort(compareIds)) {
      const postings = this.postings.get(word);
      if (!postings) continue;
      const specificity = Math.log(1 + this.terms.size / postings.size);
      for (const [id, weight] of postings) {
        if (++postingCount % 2048 === 0) yield;
        const row = rank(id);
        row.score += weight * specificity;
        row.lexicalMatches.push(word);
      }
    }
    if (expand) {
      // One hop from exact/contextual signals; no recursive dilution of the search.
      const seeds = [...ranks].filter(([, row]) => row.signals.length > 0);
      for (const [id] of seeds) {
        const term = this.terms.get(id)!;
        for (const [relationship, targets] of [
          ["broader", term.broader],
          ["narrower", this.children.get(id) ?? []],
          ["related", term.related],
        ] as const) {
          for (const target of targets) {
            const row = rank(target);
            row.score += 2;
            row.relationshipMatches.push({ from: id, relationship });
          }
        }
      }
    }
    const ranked = [...ranks]
      .map(([id, row]): Candidate => {
        const term = this.terms.get(id)!;
        return {
          id,
          label: term.label,
          facet: term.facet,
          definition: term.definition,
          distinctiveScope:
            term.scope_note === this.facets.get(term.facet)!.assignment_rule
              ? undefined
              : term.scope_note,
          ...row,
          score: Math.round(row.score * 1000) / 1000,
        };
      })
      .filter((row) => !facets || facets.includes(row.facet))
      .sort((a, b) => b.score - a.score || compareIds(a.id, b.id));
    return {
      candidates: ranked.slice(offset, offset + limit),
      total: ranked.length,
      nextOffset: offset + limit < ranked.length ? offset + limit : null,
      signals,
    };
  }
}
