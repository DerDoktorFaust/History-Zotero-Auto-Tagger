import { contentFingerprint } from "./fingerprint.ts";
import { normalize, compareIds } from "./normalization.ts";
import { parseVocabulary, signedYear } from "./validation.ts";
import { VocabularyRetrieval } from "./retrieval.ts";
import {
  evaluateAssessment,
  type ScholarlyAssessment,
} from "./classification.ts";
import type {
  ContextExpression,
  HistoricalYear,
  Term,
  Vocabulary,
  VocabularyIdentity,
  VocabularyCapabilities,
} from "./types.ts";

function freeze(value: unknown): void {
  if (value && typeof value === "object") {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
}

export class VocabularyEngine {
  readonly vocabulary: Vocabulary;
  readonly retrieval: VocabularyRetrieval;
  readonly identity: VocabularyIdentity;
  readonly capabilities: VocabularyCapabilities;
  private readonly byId: Map<string, Term>;
  private readonly byName = new Map<string, Term>();
  private readonly contextual: Map<string, ContextExpression>;
  private readonly children = new Map<string, Term[]>();

  constructor(
    json: string,
    options: {
      custom?: boolean;
      id?: string;
      reference?: VocabularyEngine;
    } = {},
  ) {
    this.vocabulary = parseVocabulary(json, options.custom);
    const fingerprint = contentFingerprint(this.vocabulary);
    this.identity = Object.freeze({
      id:
        options.id ??
        (options.custom ? "custom-" + fingerprint : "builtin-history"),
      name: this.vocabulary.name,
      version: this.vocabulary.vocabulary_version,
      fingerprint,
    });
    const structuralTerms: Record<string, string> = {};
    const referenceTerms =
      options.reference?.facet("genre") ??
      (options.custom
        ? []
        : this.vocabulary.terms.filter((t) => t.facet === "genre"));
    for (const reference of referenceTerms) {
      const matches = this.vocabulary.terms.filter(
        (term) =>
          term.facet === reference.facet &&
          term.definition === reference.definition &&
          term.scope_note === reference.scope_note,
      );
      if (matches.length === 1) structuralTerms[reference.id] = matches[0]!.id;
    }
    const structuralTermIds = Object.values(structuralTerms);
    const requiredForms = [
      "genre.book",
      "genre.book-chapter",
      "genre.journal-article",
      "genre.dissertation-thesis",
      "genre.conference-paper",
      "genre.report",
      "genre.edited-scholarly-collection",
      "genre.specialized-monograph",
    ];
    const missingForms = requiredForms.filter((id) => !structuralTerms[id]);
    const calendarMapping = this.vocabulary.terms.some(
      (t) => t.facet === "chronology",
    );
    this.capabilities = Object.freeze({
      calendarMapping,
      namedPeriods: this.vocabulary.facets.some((f) => f.id === "period"),
      structuralTermIds: Object.freeze(structuralTermIds),
      structuralTerms: Object.freeze(structuralTerms),
      notices: Object.freeze([
        ...(calendarMapping
          ? []
          : [
              "Deterministic calendar mapping unavailable: no compatible calendar dimension/terms.",
            ]),
        ...(missingForms.length
          ? [
              `Specialized publication-type rules unavailable for: ${missingForms.map((id) => options.reference?.get(id)?.label ?? id.replace("genre.", "").replaceAll("-", " ")).join(", ")}. Generic controlled adjudication remains available.`,
            ]
          : []),
      ]),
    });
    freeze(this.vocabulary);
    this.byId = new Map(this.vocabulary.terms.map((term) => [term.id, term]));
    this.contextual = new Map(
      this.vocabulary.contextual_search_expressions.map((entry) => [
        normalize(entry.expression),
        entry,
      ]),
    );
    for (const term of this.vocabulary.terms) {
      for (const name of [term.label, ...term.aliases])
        this.byName.set(normalize(name), term);
      for (const parent of term.broader) {
        const children = this.children.get(parent) ?? [];
        children.push(term);
        this.children.set(parent, children);
      }
    }
    this.retrieval = new VocabularyRetrieval(this.vocabulary);
  }

  specializedId(canonicalId: string): string | undefined {
    return this.capabilities.structuralTerms[canonicalId];
  }

  get(id: string): Term | undefined {
    return this.byId.get(id);
  }
  lookup(name: string): Term | undefined {
    return this.byId.get(name) ?? this.byName.get(normalize(name));
  }
  contextualLookup(expression: string): ContextExpression | undefined {
    return this.contextual.get(normalize(expression));
  }
  facet(id: string): Term[] {
    return this.vocabulary.terms.filter((term) => term.facet === id);
  }
  narrower(id: string): Term[] {
    return [...(this.children.get(id) ?? [])];
  }
  relationships(id: string) {
    const term = this.get(id);
    if (!term) return undefined;
    const resolve = (ids: readonly string[]) =>
      ids.map((target) => this.byId.get(target)!);
    return {
      broader: resolve(term.broader),
      narrower: this.narrower(id),
      implies: resolve(term.implies),
      related: resolve(term.related),
    };
  }

  evaluate(assessment: ScholarlyAssessment) {
    return {
      ...evaluateAssessment(this.vocabulary, assessment),
      vocabularyIdentity: this.identity,
    };
  }

  calendarCandidates(start: HistoricalYear, end: HistoricalYear = start) {
    const from = signedYear(start);
    const to = signedYear(end);
    if (from > to) throw new Error("Historical range is reversed");
    return this.vocabulary.terms
      .flatMap((term) => {
        const dates = term.historical_dates;
        if (!dates || dates.kind === "conventional_or_event_extent") return [];
        const first =
          dates.kind === "open_calendar_bin"
            ? -Infinity
            : signedYear(dates.start);
        const last = signedYear(dates.end);
        return from <= last && to >= first
          ? [
              {
                term,
                display: dates.display,
                fullBinCovered: from <= first && to >= last,
                first,
              },
            ]
          : [];
      })
      .sort((a, b) => a.first - b.first || compareIds(a.term.id, b.term.id))
      .map(({ term, display, fullBinCovered }) => ({
        term,
        display,
        fullBinCovered,
      }));
  }

  compact(ids?: readonly string[]) {
    const selected = ids ? new Set(ids) : new Set(this.byId.keys());
    for (const id of selected)
      if (!this.byId.has(id))
        throw new Error("Unknown compact vocabulary ID " + id);
    return {
      vocabulary_version: this.vocabulary.vocabulary_version,
      schema_version: this.vocabulary.schema_version,
      classification_rules: this.vocabulary.classification_rules,
      facets: this.vocabulary.facets.flatMap((facet) => {
        const terms = this.facet(facet.id)
          .filter((term) => selected.has(term.id))
          .map((term) => ({
            id: term.id,
            label: term.label,
            definition: term.definition,
            ...(term.scope_note !== facet.assignment_rule
              ? { scope_note: term.scope_note }
              : {}),
            ...(term.aliases.length ? { aliases: term.aliases } : {}),
            ...(term.broader.length ? { broader: term.broader } : {}),
            ...(term.implies.length ? { implies: term.implies } : {}),
            ...(term.related.length ? { related: term.related } : {}),
            ...(term.geographical_scope?.length
              ? { geographical_scope: term.geographical_scope }
              : {}),
            ...(term.historical_dates
              ? { historical_dates: term.historical_dates }
              : {}),
          }));
        return terms.length ? [{ ...facet, terms }] : [];
      }),
      contextual_search_expressions:
        this.vocabulary.contextual_search_expressions.filter((entry) =>
          entry.candidate_term_ids.some((id) => selected.has(id)),
        ),
    };
  }
}

export type VocabularyState =
  | { status: "ready"; engine: VocabularyEngine }
  | { status: "invalid"; reason: string };

export class VocabularyLoader {
  private loaded?: Promise<VocabularyState>;
  load(read: () => Promise<string>): Promise<VocabularyState> {
    return (this.loaded ??= (async () => {
      try {
        return { status: "ready", engine: new VocabularyEngine(await read()) };
      } catch (error) {
        return {
          status: "invalid",
          reason:
            error instanceof Error
              ? error.message
              : "Unable to read vocabulary",
        };
      }
    })());
  }
}
