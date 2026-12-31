export interface HistoricalYear {
  year: number;
  era: "BCE" | "CE";
}

export type HistoricalDates =
  | {
      kind: "inclusive_calendar_bin";
      start: HistoricalYear;
      end: HistoricalYear;
      display: string;
    }
  | { kind: "open_calendar_bin"; end: HistoricalYear; display: string }
  | {
      kind: "conventional_or_event_extent";
      display: string;
      inherit_calendar: false;
    };

export interface Facet {
  id: string;
  name: string;
  definition: string;
  assignment_rule: string;
}

export interface AuthorityReference {
  scheme: string;
  identifier: string;
  uri: string;
  verification_source: string;
  relationship: string;
  verified_on: string;
}

export interface Term {
  id: string;
  label: string;
  facet: string;
  definition: string;
  scope_note: string;
  aliases: readonly string[];
  broader: readonly string[];
  implies: readonly string[];
  related: readonly string[];
  authority_refs: readonly AuthorityReference[];
  geographical_scope?: readonly string[];
  /** Conservative CE window for nominating a broad period, never assigning it. */
  period_candidate_years?: readonly [number, number];
  historical_dates?: HistoricalDates;
}

export interface ContextExpression {
  expression: string;
  candidate_term_ids: readonly string[];
  scope_note: string;
  title_geography?: {
    term_id: string;
    /** When supplied, explicit title dates must fit, or a listed cue must be present in a title without dates. */
    years?: readonly [number, number];
    context?: readonly string[];
  };
}

export interface Vocabulary {
  schema_version: string;
  vocabulary_version: string;
  created: string;
  name: string;
  description: string;
  status: string;
  facets: readonly Facet[];
  classification_rules: readonly string[];
  term_count: number;
  terms: readonly Term[];
  contextual_search_expressions: readonly ContextExpression[];
}

export interface VocabularyIdentity {
  id: string;
  name: string;
  version: string;
  fingerprint: string;
}
export interface VocabularyCapabilities {
  calendarMapping: boolean;
  namedPeriods: boolean;
  structuralTermIds: readonly string[];
  structuralTerms: Readonly<Record<string, string>>;
  notices: readonly string[];
}
