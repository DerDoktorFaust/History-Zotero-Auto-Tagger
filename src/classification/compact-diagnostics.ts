import { finishWork } from "../cooperative.ts";
import {
  compactDiagnosticsSchema,
  compactMetricNames,
  matchesReportSchema,
} from "./compact-schema.ts";
export { compactMetricNames } from "./compact-schema.ts";
import type { Proposal } from "./pipeline.ts";
import type { Passage, PublicationMetadata } from "./evidence.ts";
import type { VocabularyEngine } from "../vocabulary/engine.ts";
import { endpoint } from "../llm/settings.ts";
import { CLASSIFICATION_REVISION } from "../history/batch-selection.ts";

type JSONValue = string | number | boolean | null | JSONValue[] | JSONObject;
export interface JSONObject {
  [key: string]: JSONValue;
}
export interface CompactCandidate extends JSONObject {
  id: string;
  label: string;
  dimension: string;
  outcome: string;
  assignmentSource: string | null;
  admitted: boolean;
}
export interface CompactDiagnostics {
  schemaVersion: 1;
  capturedAt: string;
  algorithmVersion: string;
  publication: JSONObject & { libraryID: number; key: string };
  vocabulary: JSONObject;
  configuration: JSONObject;
  document: JSONObject;
  completion: JSONObject;
  metrics: Record<string, number | null>;
  candidates: CompactCandidate[];
  assignments: JSONObject[];
  dimensions: JSONObject[];
  chronology: JSONObject | null;
  adjudicationBatches: JSONObject[];
  evidence: JSONObject[];
  limitations: string[];
}
const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};
export function reportText(v: string): string {
  return v
    .replace(/\bBearer\s+[^\s"<>]+/giu, "Bearer [redacted]")
    .replace(
      /\b(?:sk-[a-zA-Z0-9_-]{16,}|gh[pousr]_[a-zA-Z0-9]{20,}|github_pat_[a-zA-Z0-9_]{20,})\b/gu,
      "[redacted]",
    );
}
// Explicit scalar allowlists: never copy arbitrary model, document or settings objects.
function fields(v: unknown, keys: string): JSONObject {
  const r = obj(v),
    out: JSONObject = {};
  for (const k of keys.split(" ")) {
    const x = r[k];
    out[k] =
      typeof x === "string"
        ? reportText(x)
        : typeof x === "number" && Number.isFinite(x)
          ? x
          : typeof x === "boolean"
            ? x
            : x === null
              ? null
              : Array.isArray(x) && x.every((i) => typeof i === "string")
                ? x.map((i) => reportText(i as string))
                : null;
  }
  return out;
}
function baseURL(value: unknown): string | null {
  try {
    return typeof value === "string" ? endpoint(value).base : null;
  } catch {
    return null;
  }
}
export function compactInference(value: unknown): JSONObject {
  return {
    ...fields(
      value,
      "modelIdentifier connectionName provider structuredMode contextTokens generationTokens timeoutSeconds maxRequests maxSeconds thorough adjudicationBatchSize",
    ),
    apiBaseURL: baseURL(obj(value).apiBaseURL),
  };
}
export function compactAdmission(value: unknown): JSONObject | null {
  return value
    ? fields(value, "maxCandidates maxAdditional perDimension")
    : null;
}
export function compactVocabulary(value: unknown): JSONObject | null {
  return value ? fields(value, "id name version fingerprint") : null;
}
export function compactEmbedding(value: unknown): JSONObject | null {
  if (!value) return null;
  return {
    ...fields(value, "enabled modelIdentifier instructionMode"),
    apiBaseURL: baseURL(obj(value).apiBaseURL),
    expansion: fields(obj(value).expansion, "subject concept method other"),
  };
}
export function captureCompactDiagnostics(
  p: Proposal,
  metadata: PublicationMetadata,
  passages: readonly Passage[],
  engine: VocabularyEngine,
): CompactDiagnostics {
  return finishWork(
    captureCompactDiagnosticsWork(p, metadata, passages, engine),
  );
}

export function* captureCompactDiagnosticsWork(
  p: Proposal,
  metadata: PublicationMetadata,
  passages: readonly Passage[],
  engine: VocabularyEngine,
): Generator<void, CompactDiagnostics> {
  const inventory = p.adjudication?.inventory ?? [],
    terms = new Map(p.result.terms.map((t) => [t.termId, t])),
    assigned = new Set(p.result.assignedTermIds),
    byRef = new Map(passages.map((s) => [s.id, s])),
    evidence = new Map<string, JSONObject>(),
    quotes = new Map<string, string>();
  let shortened = 0;
  const ref = (id: string) => {
    if (!evidence.has(id)) {
      const s = byRef.get(id),
        text = s?.text;
      if (text && text.length > 420) shortened++;
      evidence.set(id, {
        id,
        available: !!s,
        ...fields(s, "kind location"),
        excerpt: text ? reportText(text.slice(0, 420)) : null,
        omittedCharacters: text ? Math.max(0, text.length - 420) : 0,
        source: s?.source
          ? fields(
              s.source,
              "libraryID key role roleUncertain contextual attribution retrievalEligible practiceAttribution parentScope",
            )
          : null,
      });
    }
    return id;
  };
  const refs = (ids: readonly string[] | undefined) => (ids ?? []).map(ref);
  const quote = (text: string) => {
    const existing = quotes.get(text);
    if (existing) return existing;
    // Quoted assessment strings are distinct from pipeline passage identifiers.
    const id = `quote:${quotes.size + 1}`;
    quotes.set(text, id);
    if (text.length > 420) shortened++;
    evidence.set(id, {
      id,
      available: true,
      kind: "assessment_excerpt",
      location: null,
      source: null,
      excerpt: reportText(text.slice(0, 420)),
      omittedCharacters: Math.max(0, text.length - 420),
    });
    return id;
  };
  const candidates: CompactCandidate[] = [];
  for (const c of inventory) {
    yield;
    const term = terms.get(c.id),
      isAssigned = assigned.has(c.id),
      resource =
        c.evidenceState === "resource_excluded" ||
        p.admission?.some((a) => a.unadjudicatedBudget.includes(c.id)) ||
        p.adjudication?.batches.some(
          (b) =>
            b.plannedIds.includes(c.id) &&
            ["context_blocked", "budget_exhausted"].includes(b.status),
        );
    const outcome = isAssigned
      ? term?.status === "inherited"
        ? "assigned_inherited"
        : c.deterministic || c.adjudicationStatus === "deterministic"
          ? "assigned_deterministically"
          : "assigned_directly"
      : !c.admitted
        ? "retrieved_not_admitted"
        : c.validationStatus === "withheld"
          ? "accepted_withheld_by_validation"
          : resource && !c.judgment
            ? "unresolved_resource_limit"
            : !c.judgment && c.adjudicationStatus !== "deterministic"
              ? "admitted_not_adjudicated"
              : c.judgment?.score === null
                ? "adjudicated_uncertain"
                : c.judgment &&
                    c.judgment.score !== null &&
                    c.judgment.score < 2
                  ? "adjudicated_rejected"
                  : "accepted_not_assigned";
    candidates.push({
      ...fields(
        c,
        "rank retrievalScore priority lexicalBaselineAdmission semanticAdmission semanticExpansion admissionRoute admissionReason lexicalRank lexicalScore semanticRank semanticScore semanticDiscovered semanticQualityRank semanticExclusionReason offered adjudicationStatus validationStatus validationIssues deterministic evidenceState",
      ),
      id: c.id,
      label: c.label,
      dimension: c.dimension,
      admitted: c.admitted,
      outcome,
      assignmentSource: isAssigned
        ? term?.status === "inherited"
          ? "hierarchy_or_implication"
          : c.deterministic || c.adjudicationStatus === "deterministic"
            ? "deterministic"
            : "direct"
        : null,
      signals: c.signals.map((s) => fields(s, "source score boost")),
      evidenceRefs: refs(c.evidenceRefs),
      requiredEvidenceRefs: refs(c.requiredEvidenceRefs),
      offeredEvidenceRefs: refs(c.offeredEvidenceRefs),
      identityEvidenceRefs: refs(c.identityEvidenceRefs),
      protectedAdmission: c.protectedAdmission
        ? {
            ...fields(c.protectedAdmission, "reasons"),
            evidenceRefs: refs(c.protectedAdmission.evidenceRefs),
          }
        : null,
      identityCorroboration: c.identityCorroboration
        ? {
            ...fields(c.identityCorroboration, "source"),
            addedRefs: refs(c.identityCorroboration.addedRefs),
          }
        : null,
      semanticEvidence: (c.semanticEvidence ?? []).map((s) => ({
        ...fields(s, "score"),
        ref: ref(s.ref),
      })),
      semanticQuality: c.semanticQuality
        ? {
            ...fields(c.semanticQuality, "eligible reason score"),
            supportRefs: refs(c.semanticQuality.supportRefs),
            requiredRefs: refs(c.semanticQuality.requiredRefs),
            contextRefs: refs(c.semanticQuality.contextRefs),
            fragmentRefs: refs(c.semanticQuality.fragmentRefs),
          }
        : null,
      adaptive: c.adaptive
        ? {
            ...fields(c.adaptive, "eligible admitted score reason"),
            evidenceRefs: refs(c.adaptive.evidenceRefs),
          }
        : null,
      genre: c.genreGuidance
        ? {
            ...fields(c.genreGuidance, "role reason"),
            evidenceRefs: refs(c.genreGuidance.evidenceRefs),
          }
        : null,
      structural: c.structuralEvidence
        ? {
            ...fields(c.structuralEvidence, "category outcome reason"),
            evidenceRefs: refs(c.structuralEvidence.evidenceRefs),
            sources: c.structuralEvidence.sources.map((s) => ({
              ...fields(s, "relationship attachment"),
              ref: ref(s.ref),
            })),
          }
        : null,
      judgment: c.judgment
        ? {
            ...fields(c.judgment, "score rationale"),
            evidenceRefs: refs(c.judgment.evidence),
            scholarly: c.judgment.scholarly
              ? fields(c.judgment.scholarly, "relationship explanation")
              : null,
          }
        : null,
      decisions: c.history.map((h) => ({
        batch: h.batch,
        ...fields(h, "validationStatus issues"),
        judgment: {
          ...fields(h.judgment, "score rationale"),
          evidenceRefs: refs(h.judgment.evidence),
          scholarly: h.judgment.scholarly
            ? fields(h.judgment.scholarly, "relationship explanation")
            : null,
        },
      })),
      assessment: c.assessment
        ? {
            ...fields(c.assessment, "status rationale rejectionScope"),
            evidenceRefs: c.assessment.evidence.map(quote),
          }
        : null,
      inferencePaths: term?.inferencePaths ?? [],
      blockedInferencePaths: term?.blockedInferencePaths ?? [],
    });
  }
  const candidateById = new Map(candidates.map((c) => [c.id, c]));
  const assignments: JSONObject[] = p.result.assignedTermIds.map((id) => {
    const t = terms.get(id),
      c = candidateById.get(id),
      v = engine.get(id);
    return {
      id,
      label: v?.label ?? id,
      dimension: v?.facet ?? "unknown",
      source:
        c?.assignmentSource ??
        (t?.status === "inherited" ? "hierarchy_or_implication" : "direct"),
      inferencePaths: t?.inferencePaths ?? [],
      evidenceRefs: t?.assessments.flatMap((a) => a.evidence.map(quote)) ?? [],
    };
  });
  const chronology = p.adjudication?.chronology;
  const chronological = chronology
    ? {
        summary: fields(
          chronology.summary,
          "status validatedScopes withheldScopes mappedCalendarIds granularityExclusions boundaryNotices",
        ),
        scopes: chronology.scopes.map((s) => ({
          ...fields(
            s,
            "expression role status reason precision continuity certainty scopeCertainty basis boundary namedPeriodIds granularity mappedIds excludedIds boundaryNotice",
          ),
          start: s.start ? fields(s.start, "year era") : null,
          end: s.end ? fields(s.end, "year era") : null,
          evidenceRefs: refs(s.evidenceRefs),
          provenance: s.provenance.map((v) => ({
            ...fields(v, "relationship attachment"),
            ref: ref(v.ref),
          })),
        })),
        namedPeriods: chronology.namedPeriods.map((s) =>
          fields(
            s,
            "id status validation score admitted offered protected admissionReason issues",
          ),
        ),
      }
    : null;
  const metrics: Record<string, number | null> = {};
  for (const k of compactMetricNames) metrics[k] = null;
  for (const k of [
    "retrieved",
    "admitted",
    "excluded",
    "offered",
    "adjudicated",
    "validDecisions",
    "deterministic",
    "withheldPositive",
    "unresolved",
  ] as const)
    metrics[k] = p.adjudication?.coverage[k] ?? null;
  metrics.inventory = p.adjudication ? inventory.length : null;
  metrics.validationRejected = p.adjudication
    ? inventory.filter((c) => c.validationStatus === "withheld").length
    : null;
  metrics.deterministicAssignments = p.adjudication
    ? assignments.filter((a) => a.source === "deterministic").length
    : null;
  metrics.inheritedAssignments = assignments.filter(
    (a) => a.source === "hierarchy_or_implication",
  ).length;
  metrics.inferenceRequests = p.inference.requests;
  metrics.embeddingRequests = p.semantic?.requests ?? null;
  metrics.embeddingReused = p.semantic?.documentCache?.reused ?? null;
  metrics.newlyEmbedded = p.semantic?.documentCache?.embedded ?? null;
  metrics.processingMs = p.timing.totalMs;
  const dimensions = (p.result.dimensions ?? []).map((d) => ({
    ...fields(
      d,
      "id status evaluationState evaluated valid selectedTermIds rationale issues",
    ),
    evidenceRefs: d.evidence.map(quote),
  }));
  return {
    schemaVersion: 1,
    capturedAt: new Date().toISOString(),
    algorithmVersion: CLASSIFICATION_REVISION,
    publication: {
      ...fields(metadata, "title creators itemType publicationDate language"),
      libraryID: metadata.publication.libraryID,
      key: metadata.publication.key,
    },
    vocabulary: fields(engine.identity, "id name version fingerprint"),
    configuration: {
      inference: compactInference(p.settings),
      observedEmbedding: fields(
        p.semantic,
        "enabled status model dimensions cache failureStage error",
      ),
    },
    document: {
      source: p.source,
      fullExtraction: p.fullExtraction,
      coverage: fields(
        p.coverage,
        "usedPassages availablePassages usedCharacters availableCharacters usedSections availableSections candidateIds offeredIds",
      ),
      attachments: (p.attachments ?? []).map((a) => ({
        ...fields(
          a,
          "status reason duplicateOf sections characters passages eligiblePassages usedPassages extractionMs warnings",
        ),
        attachment: fields(a.attachment, "libraryID key title filename format"),
        role: fields(a.role, "role uncertain reason"),
        embedding: a.embedding
          ? fields(a.embedding, "status reused embedded passages")
          : null,
      })),
    },
    completion: {
      warnings: p.warnings.map(reportText),
      invalidIds: p.invalidIds,
      conflicts: p.result.conflicts.map((c) => fields(c, "termId kind path")),
    },
    metrics,
    candidates,
    assignments,
    dimensions,
    chronology: chronological,
    adjudicationBatches: (p.adjudication?.batches ?? []).map((b) => ({
      ...fields(
        b,
        "id reason plannedIds expectedIds returnedIds validIds missingIds invalidIds unknownIds duplicateIds status truncated error ms",
      ),
      requestCount: b.requests.length,
      candidateEvidence: b.candidateEvidence.map((c) => ({
        ...fields(c, "id status"),
        required: refs(c.required),
        offered: refs(c.offered),
        additional: refs(c.additional),
      })),
    })),
    evidence: [...evidence.values()],
    limitations: [
      "Only retained candidate inventory is reported; unretained vocabulary terms and similarity scores are absent.",
      "Evidence excerpts are limited to 420 characters; omittedCharacters records each limit.",
      ...(shortened
        ? [
            `${shortened} evidence excerpts shortened; candidate decisions are not truncated.`,
          ]
        : []),
      ...(!p.adjudication
        ? ["Candidate decision inventory was not recorded."]
        : []),
    ],
  };
}

/** Strict versioned allowlist: damaged/unsupported records are never guessed. */
export function readCompactDiagnostics(
  value: unknown,
): CompactDiagnostics | undefined {
  if (!matchesReportSchema(value, compactDiagnosticsSchema)) return undefined;
  const d = value as CompactDiagnostics;
  const ids = new Set(d.candidates.map((c) => c.id));
  const configuredURL = (d.configuration.inference as JSONObject).apiBaseURL;
  if (
    (configuredURL !== null && baseURL(configuredURL) !== configuredURL) ||
    ids.size !== d.candidates.length ||
    !Number.isSafeInteger(d.publication.libraryID) ||
    !d.publication.key ||
    Object.values(d.metrics).some((n) => n !== null && n < 0)
  )
    return undefined;
  return d;
}
