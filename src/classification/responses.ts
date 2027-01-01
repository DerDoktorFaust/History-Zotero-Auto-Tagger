import { genreSupport } from "./genre.ts";
import { hasPeriodScopeEvidence } from "./periodization.ts";
import { scholarlySupport } from "./scholarly.ts";
import { record } from "../llm/client.ts";
import { TEMPORAL_ENDPOINT_QUALIFIERS } from "./temporal-scope.ts";
import type { VocabularyEngine } from "../vocabulary/engine.ts";
import type {
  Assessment,
  MissingConcept,
} from "../vocabulary/classification.ts";
import {
  normalizeQuote,
  subjectDateText,
  explicitResearchArgument,
  type Passage,
} from "./evidence.ts";

export interface Concept {
  facet: string;
  concept: string;
  uncertain: boolean;
  evidence?: string[];
}
export interface Analysis {
  concepts: Concept[];
  queries: string[];
  subjectRanges?: unknown[];
}

const string = { type: "string" };
const bool = { type: "boolean" };
function array(items: unknown) {
  return { type: "array", items };
}
function object<T extends Record<string, unknown>>(properties: T) {
  return {
    type: "object",
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  };
}
const temporalEndpointSchema = object({
  unit: { type: "string", enum: ["year", "decade", "century", "unknown"] },
  value: { type: "integer", minimum: 0, maximum: 9999 },
  era: { type: "string", enum: ["CE", "BCE", "unknown"] },
  qualifier: { type: "string", enum: TEMPORAL_ENDPOINT_QUALIFIERS },
});

export function subjectRangeSchema(refs?: readonly string[]) {
  return object({
    version: { type: "integer", enum: [2] },
    subject: { type: "string", maxLength: 160 },
    start: temporalEndpointSchema,
    end: temporalEndpointSchema,
    role: {
      type: "string",
      enum: [
        "principal",
        "secondary",
        "historiographical",
        "reception",
        "background",
        "contextual",
        "incidental",
        "publication",
        "uncertain",
      ],
    },
    basis: { type: "string", enum: ["literal", "synthesized"] },
    certainty: { type: "string", enum: ["confident", "uncertain"] },
    scopeCertainty: { type: "string", enum: ["confident", "uncertain"] },
    continuity: {
      type: "string",
      enum: ["continuous", "discontinuous", "point", "unknown"],
    },
    boundary: { type: "string", enum: ["inclusive", "exclusive"] },
    namedPeriodIds: array(string),
    rationale: { type: "string", maxLength: 160 },
    evidence: {
      ...array(refs?.length ? { type: "string", enum: refs } : string),
      maxItems: 32,
    },
  });
}
export const ANALYSIS_SCHEMA = object({
  concepts: {
    ...array(
      object({
        facet: string,
        concept: { type: "string", maxLength: 100 },
        uncertain: bool,
        evidence: array(string),
      }),
    ),
    maxItems: 24,
  },
  queries: array(string),
});

export function chronologySchema(refs: readonly string[], limit: number) {
  return object({
    applicability: {
      type: "string",
      enum: ["historical", "not_applicable", "unresolved"],
    },
    scopes: {
      ...array(
        object({
          start: temporalEndpointSchema,
          end: temporalEndpointSchema,
          evidence: {
            ...array({ type: "string", enum: refs }),
            minItems: 1,
            maxItems: 4,
          },
        }),
      ),
      maxItems: limit,
    },
  });
}

export function decisionSchema(
  ids: readonly string[],
  references: readonly string[],
  facets: readonly string[],
) {
  // Where supported, constrain decoding to the supplied vocabulary and
  // evidence references. Runtime validation is still mandatory on every response.
  const choice = (values: readonly string[]) =>
    values.length ? { type: "string", enum: values } : string;
  const citation = choice(references);
  return object({
    decisions: array(
      object({
        id: choice(ids),
        status: {
          type: "string",
          enum: ["supported", "uncertain", "rejected"],
        },
        rationale: string,
        evidence: array(citation),
      }),
    ),
    missing: array(
      object({
        label: string,
        definition: string,
        reason: string,
        facet: choice(facets),
        evidence: array(citation),
      }),
    ),
    queries: array(string),
  });
}

function bounded(value: unknown, limit = 300): string {
  return typeof value === "string" ? value.trim().slice(0, limit) : "";
}
function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}
function queries(value: unknown): string[] {
  return [
    ...new Set(
      list(value)
        .map((v) => bounded(v, 160))
        .filter(Boolean),
    ),
  ];
}

export function parseAnalysis(
  raw: Record<string, unknown>,
  engine: VocabularyEngine,
): Analysis {
  if (!Array.isArray(raw.concepts) || !Array.isArray(raw.queries))
    throw new Error("Invalid scholarly analysis response.");
  const facets = new Set(engine.vocabulary.facets.map((f) => f.id));
  const concepts = raw.concepts.flatMap((value) => {
    const row = record(value);
    const facet = bounded(row?.facet, 50);
    const concept = bounded(row?.concept, 200);
    return facets.has(facet) && concept && typeof row?.uncertain === "boolean"
      ? [
          {
            facet,
            concept,
            uncertain: row.uncertain,
            evidence: queries(row.evidence),
          },
        ]
      : [];
  });
  return {
    concepts,
    queries: queries(raw.queries),
    ...(raw.subjectRanges !== undefined
      ? {
          subjectRanges: Array.isArray(raw.subjectRanges)
            ? raw.subjectRanges
            : [
                {
                  range: "Malformed temporal output: expected an array",
                  role: "invalid",
                  evidence: [],
                },
              ],
        }
      : {}),
  };
}

export function citations(
  value: unknown,
  passages: readonly Passage[],
  facet: string,
): { evidence: string[]; valid: boolean; sufficient: boolean } {
  const byId = new Map(passages.map((p) => [p.id, p]));
  const evidence: string[] = [];
  let valid = Array.isArray(value) && value.length > 0;
  let substantive = false;
  let scopeStatement = false;
  const bodyRefs = new Set<string>();
  const sourceSignatures = new Set<string>();
  const contentsRefs = new Set<string>();
  for (const entry of list(value)) {
    const row =
      typeof entry === "string" ? { ref: entry, quote: "" } : record(entry);
    const ref = bounded(row?.ref, 100);
    const rawQuote =
      typeof row?.quote === "string" ? normalizeQuote(row.quote) : undefined;
    const p = byId.get(ref);
    // An empty quote explicitly cites the complete short supplied passage;
    // the engine itself renders its verbatim text. A nonempty quotation must
    // occur literally in that same reference and is never repaired silently.
    const quote = rawQuote === "" && p ? normalizeQuote(p.text) : rawQuote;
    if (
      !p ||
      p.source?.retrievalEligible === false ||
      !quote ||
      (rawQuote !== "" && quote.length > 300) ||
      !normalizeQuote(p.text).includes(quote) ||
      (p.kind === "item-type" && facet !== "genre") ||
      (p.kind === "contents" && quote.length < 8)
    ) {
      valid = false;
      continue;
    }
    const secondary = !!p.source?.independenceKey;
    const supportsFacet =
      !secondary ||
      (facet !== "genre" &&
        (!["method", "discipline"].includes(facet) ||
          p.source?.practiceAttribution));
    if (p.kind !== "contents" && supportsFacet) substantive = true;
    if (
      p.kind === "title" ||
      p.kind === "abstract" ||
      (facet === "genre" && p.publicationForm && !secondary)
    )
      scopeStatement = true;
    if (p.kind === "body" && supportsFacet) {
      const signature = normalizeQuote(p.text);
      if (!p.source?.contextual || !sourceSignatures.has(signature))
        bodyRefs.add(p.source?.independenceKey ?? ref);
      sourceSignatures.add(signature);
      if (p.researchScope || p.source?.parentScope) scopeStatement = true;
      if (!secondary && explicitResearchArgument(p.text)) scopeStatement = true;
    }
    if (p.kind === "contents" && !secondary) contentsRefs.add(ref);
    evidence.push(`${ref} — ${p.location}: “${quote}”`);
  }
  return {
    valid: valid && substantive && evidence.length > 0,
    evidence: [...new Set(evidence)],
    sufficient:
      scopeStatement ||
      bodyRefs.size >= 2 ||
      (bodyRefs.size >= 1 && contentsRefs.size >= 1),
  };
}

export interface ValidatedResponse {
  decisions: Assessment[];
  missing: MissingConcept[];
  invalidIds: string[];
  warnings: string[];
  queries: string[];
}

function explicitCalendarSupport(
  id: string,
  passages: readonly Passage[],
  evidence: readonly string[],
  engine: VocabularyEngine,
): boolean {
  if (engine.get(id)?.facet !== "chronology") return true;
  return evidence.some((citation) => {
    const passage = passages.find((p) => citation.startsWith(p.id + " —"));
    if (!passage || passage.kind === "item-type" || passage.kind === "contents")
      return false;
    const text =
      passage.kind === "body" ? subjectDateText(passage.text) : passage.text;
    for (const match of text.matchAll(
      /\b(\d{1,2})(?:st|nd|rd|th|\.)\s*(?:centur(?:y|ies)|jahrhundert\w*)(?:\s*(BCE|BC|v\.\s*Chr\.?))?/giu,
    )) {
      const n = Number(match[1]);
      if (n < 1 || n > 50) continue;
      const era = match[2] ? "BCE" : "CE";
      const year = era === "BCE" ? n * 100 : Math.max(1, (n - 1) * 100);
      if (
        engine.get(id)?.label.includes("Century") &&
        engine.calendarCandidates({ year, era }).some((c) => c.term.id === id)
      )
        return true;
    }
    for (const match of text.matchAll(
      /\b(?:(BCE|BC|CE|AD)\s+)?(\d{1,4})(?:s)?(?:\s*(BCE|BC|CE|AD))?\b/giu,
    )) {
      const year = Number(match[2]);
      const rangeEra = /^\s*[–—-]\s*\d{1,4}\s*(BCE|BC|CE|AD)\b/iu.exec(
        text.slice(match.index + match[0].length),
      );
      const marker = match[3] ?? match[1] ?? rangeEra?.[1];
      const era = /^BC/iu.test(marker ?? "") ? "BCE" : "CE";
      if (!year || (year < 100 && !marker)) continue;
      const before = text.slice(Math.max(0, match.index - 60), match.index);
      if (/(?:published|publication date|copyright|©)[^.;]*$/iu.test(before))
        continue;
      if (
        engine.calendarCandidates({ year, era }).some((c) => c.term.id === id)
      )
        return true;
    }
    return false;
  });
}

export function validateDecisions(
  raw: Record<string, unknown>,
  engine: VocabularyEngine,
  allowed: ReadonlySet<string>,
  passages: readonly Passage[],
): ValidatedResponse {
  if (
    !Array.isArray(raw.decisions) ||
    !Array.isArray(raw.missing) ||
    !Array.isArray(raw.queries)
  )
    throw new Error("Invalid classification response shape.");
  const decisions: Assessment[] = [];
  const missing: MissingConcept[] = [];
  const invalidIds: string[] = [];
  const warnings: string[] = [];
  for (const value of raw.decisions) {
    const row = record(value);
    const id = bounded(row?.id, 100);
    const term = engine.get(id);
    if (!term || !allowed.has(id)) {
      invalidIds.push(id || "(missing ID)");
      continue;
    }
    if (!["supported", "uncertain", "rejected"].includes(String(row?.status))) {
      warnings.push(`Invalid review status for ${id}.`);
      continue;
    }
    const rationale = bounded(row?.rationale, 400);
    const checked = citations(row?.evidence, passages, term.facet);
    // A reference list is ubiquitous in scholarship. For this genre the
    // cited evidence must identify the work itself as a bibliographic guide.
    const bibliographyPurpose =
      id !== engine.specializedId("genre.bibliography") ||
      checked.evidence.some((citation) => {
        const passage = passages.find((p) => citation.startsWith(p.id + " —"));
        if (!passage) return false;
        return passage.kind === "title"
          ? /\b(?:bibliograph\w*|literaturverzeichnis)\b/iu.test(passage.text)
          : /\b(?:(?:this|the present|our) (?:annotated|comprehensive|systematic) bibliography|(?:this|the present) (?:work|volume|book|publication) is (?:an? |the )?(?:annotated |systematic )?bibliograph(?:y|ic guide)|diese kommentierte bibliographie)\b/iu.test(
              passage.text,
            );
      });
    // A place name may also name an approved historical period. Require
    // positive evidence of the locality when the vocabulary identifies a
    // city with this ambiguity (e.g. the city of Weimar and its namesake era).
    const escapedLabel = term.label.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
    const placeName = new RegExp(`\\b${escapedLabel}\\b`, "iu");
    const ambiguousCity =
      term.facet === "geography" &&
      /^City of /iu.test(term.definition) &&
      engine.vocabulary.terms.some(
        (candidate) =>
          candidate.facet === "period" &&
          [candidate.label, ...candidate.aliases].some((label) =>
            placeName.test(label),
          ),
      );
    const localContext =
      !ambiguousCity ||
      checked.evidence.some((citation) => {
        const passage = passages.find((p) => citation.startsWith(p.id + " —"));
        if (!passage) return false;
        return new RegExp(
          `(?:\\b(?:city|town|municipality|stadt) (?:of |von )?${escapedLabel}\\b|\\b${escapedLabel}(?:['’]s)? (?:municipal|city council|town council|residents|stadtverwaltung))`,
          "iu",
        ).test(passage.text);
      });
    const researchReviewPurpose =
      ![
        engine.specializedId("genre.research-review"),
        engine.specializedId("genre.state-of-the-field"),
      ].includes(id) ||
      checked.evidence.some((citation) => {
        const p = passages.find((p) => citation.startsWith(p.id + " —"));
        if (!p) return false;
        return p.kind === "title"
          ? /\b(?:review|survey|state of the field|forschungsbericht|literaturbericht)\b/iu.test(
              p.text,
            )
          : /\b(?:this|the present) (?:chapter|article|study|essay|review|survey) (?:reviews|surveys|synthesizes|synthesises|evaluates) (?:the |existing |previous |recent |a body of )?(?:research|scholarship|literature|studies)\b/iu.test(
              p.text,
            );
      });
    const sourceCollectionPurpose =
      id !== engine.specializedId("genre.primary-source-collection") ||
      checked.evidence.some((citation) => {
        const p = passages.find((p) => citation.startsWith(p.id + " —"));
        if (!p) return false;
        const genre =
          /\b(?:primary[- ]source collection|source reader|collection of (?:historical |primary )?(?:sources|documents)|quellensammlung|quellenedition)\b/iu;
        return (
          genre.test(p.text) &&
          (p.kind === "title" ||
            /\b(?:this|the present|our) (?:work|volume|book|publication|collection|reader)\b/iu.test(
              p.text,
            ))
        );
      });
    const referencePurpose =
      id !== engine.specializedId("genre.reference-work") ||
      checked.evidence.some((citation) => {
        const p = passages.find((p) => citation.startsWith(p.id + " —"));
        if (!p) return false;
        const genre =
          /\b(?:reference work|encyclop(?:a)?edia|dictionary|nachschlagewerk|lexikon)\b/iu;
        return (
          genre.test(p.text) &&
          (p.kind === "title" ||
            /\b(?:this|the present|our) (?:work|volume|book|publication|reference)\b/iu.test(
              p.text,
            ))
        );
      });
    const scholarly = scholarlySupport(term.facet, row?.scholarly);
    if (row?.status === "supported") warnings.push(...scholarly.issues);
    const genre = genreSupport(
      term,
      passages,
      list(row?.evidence).filter((v): v is string => typeof v === "string"),
    );
    if (row?.status === "supported" && genre.issue) warnings.push(genre.issue);
    const periodScope =
      term.facet !== "period" ||
      row?.status !== "supported" ||
      hasPeriodScopeEvidence(
        engine,
        id,
        passages.flatMap((p) => {
          const quote = checked.evidence.find((e) => e.startsWith(p.id + " —"));
          return quote
            ? [
                {
                  ...p,
                  text:
                    p.kind === "title"
                      ? p.text
                      : quote.slice(quote.indexOf(": “") + 3, -1),
                },
              ]
            : [];
        }),
      );
    if (!periodScope)
      warnings.push(
        `Period scope for ${id} needs evidence of historical coverage beyond citations, source models or a title's calendar dates.`,
      );
    const supported =
      row?.status === "supported" &&
      checked.valid &&
      checked.sufficient &&
      scholarly.valid &&
      genre.valid &&
      !!rationale &&
      bibliographyPurpose &&
      researchReviewPurpose &&
      sourceCollectionPurpose &&
      referencePurpose &&
      !(
        id === engine.specializedId("genre.edited-scholarly-collection") &&
        passages.some((p) => p.kind === "item-type" && p.text === "bookSection")
      ) &&
      localContext &&
      periodScope &&
      explicitCalendarSupport(id, passages, checked.evidence, engine);
    if (row?.status === "supported" && !supported)
      warnings.push(
        `Unsupported evidence claim for ${id}; withheld for review.`,
      );
    decisions.push({
      termId: id,
      status: supported
        ? "direct"
        : row?.status === "rejected"
          ? "rejected"
          : "uncertain",
      rationale: rationale || "No scholarly rationale supplied.",
      evidence: checked.evidence,
    });
  }
  for (const value of raw.missing) {
    const row = record(value);
    const label = bounded(row?.label, 150);
    const definition = bounded(row?.definition, 300);
    const rationale = bounded(row?.reason, 300);
    const facet = bounded(row?.facet, 50);
    const checked = citations(row?.evidence, passages, facet);
    if (
      !label ||
      !definition ||
      !rationale ||
      !checked.valid ||
      engine.lookup(label) ||
      !engine.vocabulary.facets.some((f) => f.id === facet)
    )
      continue;
    missing.push({
      label,
      definition,
      rationale,
      evidence: checked.evidence,
      proposedFacet: facet,
    });
  }
  return {
    decisions,
    missing,
    invalidIds,
    warnings,
    queries: queries(raw.queries),
  };
}
