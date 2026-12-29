/** JSON Schema 2020-12 shapes also enforce the compact persistence allowlist. */
export interface ReportSchema {
  type?: string | string[];
  const?: string | number;
  enum?: (string | number | boolean | null)[];
  properties?: Record<string, ReportSchema>;
  required?: string[];
  additionalProperties?: boolean | ReportSchema;
  items?: ReportSchema;
  anyOf?: ReportSchema[];
}
const string: ReportSchema = { type: "string" },
  number: ReportSchema = { type: "number" },
  boolean: ReportSchema = { type: "boolean" };
const nullable = (s: ReportSchema): ReportSchema => ({
  anyOf: [s, { type: "null" }],
});
const strings: ReportSchema = { type: "array", items: string };
const array = (s: ReportSchema): ReportSchema => ({ type: "array", items: s });
const object = (properties: Record<string, ReportSchema>): ReportSchema => ({
  type: "object",
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});
const cols = (names: string, s: ReportSchema) =>
  Object.fromEntries(
    names
      .split(" ")
      .filter(Boolean)
      .map((k) => [k, s]),
  );
const text = nullable(string),
  num = nullable(number),
  bool = nullable(boolean);
const paths = array(strings);
const related = object({ ref: string, relationship: text, attachment: text });
const judgment = object({
  score: num,
  rationale: text,
  evidenceRefs: strings,
  scholarly: nullable(object({ relationship: text, explanation: text })),
});
export const candidateOutcomes = [
  "assigned_inherited",
  "assigned_deterministically",
  "assigned_directly",
  "retrieved_not_admitted",
  "accepted_withheld_by_validation",
  "unresolved_resource_limit",
  "admitted_not_adjudicated",
  "adjudicated_uncertain",
  "adjudicated_rejected",
  "accepted_not_assigned",
];
export const compactMetricNames = [
  "inventory",
  "retrieved",
  "admitted",
  "excluded",
  "offered",
  "adjudicated",
  "validDecisions",
  "deterministic",
  "withheldPositive",
  "unresolved",
  "validationRejected",
  "deterministicAssignments",
  "inheritedAssignments",
  "inferenceRequests",
  "embeddingRequests",
  "embeddingReused",
  "newlyEmbedded",
  "processingMs",
] as const;
export const inferenceSchema = object({
  ...cols("modelIdentifier connectionName provider structuredMode", text),
  ...cols(
    "contextTokens generationTokens timeoutSeconds maxRequests maxSeconds adjudicationBatchSize",
    num,
  ),
  thorough: bool,
  apiBaseURL: text,
});
export const vocabularySchema = object(
  cols("id name version fingerprint", text),
);
export const admissionSchema = object(
  cols("maxCandidates maxAdditional perDimension", num),
);
export const embeddingSchema = object({
  enabled: bool,
  modelIdentifier: text,
  instructionMode: text,
  apiBaseURL: text,
  expansion: object(cols("subject concept method other", num)),
});
const candidateSchema = object({
  ...cols("id label dimension", string),
  outcome: { enum: candidateOutcomes },
  assignmentSource: text,
  admitted: boolean,
  ...cols(
    "rank retrievalScore lexicalRank lexicalScore semanticRank semanticScore semanticQualityRank offered",
    num,
  ),
  ...cols(
    "priority lexicalBaselineAdmission semanticAdmission semanticExpansion semanticDiscovered",
    bool,
  ),
  ...cols(
    "admissionRoute admissionReason semanticExclusionReason adjudicationStatus validationStatus deterministic evidenceState",
    text,
  ),
  validationIssues: nullable(strings),
  signals: array(object({ source: text, score: num, boost: num })),
  ...cols(
    "evidenceRefs requiredEvidenceRefs offeredEvidenceRefs identityEvidenceRefs",
    strings,
  ),
  protectedAdmission: nullable(
    object({ reasons: nullable(strings), evidenceRefs: strings }),
  ),
  identityCorroboration: nullable(object({ source: text, addedRefs: strings })),
  semanticEvidence: array(object({ score: num, ref: string })),
  semanticQuality: nullable(
    object({
      eligible: bool,
      reason: text,
      score: num,
      ...cols("supportRefs requiredRefs contextRefs fragmentRefs", strings),
    }),
  ),
  adaptive: nullable(
    object({
      eligible: bool,
      admitted: bool,
      score: num,
      reason: text,
      evidenceRefs: strings,
    }),
  ),
  genre: nullable(object({ role: text, reason: text, evidenceRefs: strings })),
  structural: nullable(
    object({
      ...cols("category outcome reason", text),
      evidenceRefs: strings,
      sources: array(related),
    }),
  ),
  judgment: nullable(judgment),
  decisions: array(
    object({
      batch: string,
      validationStatus: text,
      issues: nullable(strings),
      judgment,
    }),
  ),
  assessment: nullable(
    object({
      ...cols("status rationale rejectionScope", text),
      evidenceRefs: strings,
    }),
  ),
  inferencePaths: paths,
  blockedInferencePaths: paths,
});
const assignment = object({
  id: string,
  label: string,
  dimension: string,
  source: string,
  inferencePaths: paths,
  evidenceRefs: strings,
});
const dimension = object({
  ...cols("id status evaluationState rationale", text),
  evaluated: bool,
  valid: bool,
  selectedTermIds: nullable(strings),
  issues: nullable(strings),
  evidenceRefs: strings,
});
const cache = object({
  status: text,
  reused: num,
  embedded: num,
  passages: num,
});
const attachment = object({
  ...cols("status reason duplicateOf", text),
  ...cols(
    "sections characters passages eligiblePassages usedPassages extractionMs",
    num,
  ),
  warnings: nullable(strings),
  attachment: object({
    libraryID: num,
    ...cols("key title filename format", text),
  }),
  role: object({ role: text, uncertain: bool, reason: text }),
  embedding: nullable(cache),
});
const year = nullable(object({ year: num, era: text }));
const chronology = object({
  summary: object({
    status: text,
    ...cols(
      "validatedScopes withheldScopes granularityExclusions boundaryNotices",
      num,
    ),
    mappedCalendarIds: nullable(strings),
  }),
  scopes: array(
    object({
      ...cols(
        "expression role status reason precision continuity certainty scopeCertainty basis boundary granularity boundaryNotice",
        text,
      ),
      ...cols("namedPeriodIds mappedIds excludedIds", nullable(strings)),
      start: year,
      end: year,
      evidenceRefs: strings,
      provenance: array(related),
    }),
  ),
  namedPeriods: array(
    object({
      ...cols("id status validation admissionReason", text),
      score: num,
      admitted: bool,
      offered: num,
      protected: bool,
      issues: nullable(strings),
    }),
  ),
});
const evidence = object({
  id: string,
  available: boolean,
  kind: text,
  location: text,
  excerpt: text,
  omittedCharacters: number,
  source: nullable(
    object({
      libraryID: num,
      ...cols("key role attribution", text),
      ...cols(
        "roleUncertain contextual retrievalEligible practiceAttribution parentScope",
        bool,
      ),
    }),
  ),
});
export const compactDiagnosticsSchema: ReportSchema = object({
  schemaVersion: { const: 1 },
  capturedAt: string,
  algorithmVersion: string,
  publication: object({
    libraryID: number,
    key: string,
    ...cols("title itemType publicationDate language", text),
    creators: nullable(strings),
  }),
  vocabulary: vocabularySchema,
  configuration: object({
    inference: inferenceSchema,
    observedEmbedding: object({
      enabled: bool,
      ...cols("status model cache failureStage error", text),
      dimensions: num,
    }),
  }),
  document: object({
    source: string,
    fullExtraction: boolean,
    coverage: object(
      cols(
        "usedPassages availablePassages usedCharacters availableCharacters usedSections availableSections candidateIds offeredIds",
        num,
      ),
    ),
    attachments: array(attachment),
  }),
  completion: object({
    warnings: strings,
    invalidIds: strings,
    conflicts: array(
      object({ termId: text, kind: text, path: nullable(strings) }),
    ),
  }),
  metrics: object(Object.fromEntries(compactMetricNames.map((k) => [k, num]))),
  candidates: array(candidateSchema),
  assignments: array(assignment),
  dimensions: array(dimension),
  chronology: nullable(chronology),
  adjudicationBatches: array(
    object({
      ...cols("id reason status error", text),
      ...cols(
        "plannedIds expectedIds returnedIds validIds missingIds invalidIds unknownIds duplicateIds",
        nullable(strings),
      ),
      truncated: bool,
      ms: num,
      requestCount: number,
      candidateEvidence: array(
        object({
          id: text,
          status: text,
          required: strings,
          offered: strings,
          additional: strings,
        }),
      ),
    }),
  ),
  evidence: array(evidence),
  limitations: strings,
});
export const compactReportSchema = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://github.com/DerDoktorFaust/History-Zotero-Auto-Tagger/blob/main/docs/compact-diagnostics-v1.schema.json",
  title: "Compact classification diagnostics v1",
  ...object({
    reportType: { const: "compact-classification-diagnostics" },
    schemaVersion: { const: 1 },
    generatedAt: string,
    scope: { enum: ["single", "selected", "batch", "attention"] },
    batch: object({
      id: string,
      timestamp: string,
      completedAt: text,
      pluginVersion: string,
      algorithmVersion: text,
      state: string,
      finished: boolean,
      totalPublications: number,
      exportedPublications: number,
      processingMs: number,
      vocabulary: nullable(vocabularySchema),
      inference: inferenceSchema,
      embedding: nullable(embeddingSchema),
      admission: nullable(admissionSchema),
    }),
    limitations: strings,
    publications: array(
      object({
        publication: object({
          libraryID: number,
          key: string,
          title: string,
          creators: nullable(strings),
          itemType: text,
        }),
        status: string,
        outcome: string,
        startedAt: text,
        completedAt: text,
        processingMs: num,
        significantFailure: text,
        previousClassification: nullable(
          object({ jobID: string, status: string }),
        ),
        availability: { enum: ["available", "unavailable"] },
        unavailableReason: text,
        diagnostics: nullable(compactDiagnosticsSchema),
      }),
    ),
    evaluationSummary: object({
      totalPublications: number,
      outcomes: object(
        cols(
          "successful partial failed skipped pending running unprocessed",
          number,
        ),
      ),
      diagnosticsAvailable: number,
      diagnosticsUnavailable: number,
      metrics: object(
        Object.fromEntries(
          compactMetricNames.map((k) => [
            k,
            object({
              value: num,
              availablePublications: number,
              unavailablePublications: number,
            }),
          ]),
        ),
      ),
      dimensions: {
        type: "object",
        additionalProperties: object(
          cols(
            "recordedPublications evaluated validated unresolved assignments",
            number,
          ),
        ),
      },
      significantFailures: array(
        object({ libraryID: number, key: string, reason: string }),
      ),
    }),
  }),
};
/** Only features used by the exported schema; no coercion or remote resolution. */
export function matchesReportSchema(value: unknown, s: ReportSchema): boolean {
  if (s.anyOf && !s.anyOf.some((a) => matchesReportSchema(value, a)))
    return false;
  if (s.const !== undefined && value !== s.const) return false;
  if (s.enum && !s.enum.includes(value as string)) return false;
  const type =
    value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
  if (s.type && !(Array.isArray(s.type) ? s.type : [s.type]).includes(type))
    return false;
  if (type === "number" && !Number.isFinite(value)) return false;
  if (
    type === "array" &&
    s.items &&
    !(value as unknown[]).every((a) => matchesReportSchema(a, s.items!))
  )
    return false;
  if (type === "object" && value) {
    const v = value as Record<string, unknown>;
    if (s.required?.some((k) => !Object.hasOwn(v, k))) return false;
    for (const [k, x] of Object.entries(v)) {
      const property =
        s.properties && Object.hasOwn(s.properties, k)
          ? s.properties[k]
          : undefined;
      if (
        property
          ? !matchesReportSchema(x, property)
          : s.additionalProperties === false ||
            (typeof s.additionalProperties === "object" &&
              !matchesReportSchema(x, s.additionalProperties))
      )
        return false;
    }
  }
  return true;
}
