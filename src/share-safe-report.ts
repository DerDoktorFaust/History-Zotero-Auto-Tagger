import type { Batch, BatchEntry, BatchStorage } from "./batch.ts";
import { compactMetricNames } from "./classification/compact-schema.ts";

const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
const rows = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? value.map(object) : [];
const number = (value: unknown): number | null =>
  typeof value === "number" &&
  Number.isFinite(value) &&
  value >= 0 &&
  value <= Number.MAX_SAFE_INTEGER
    ? value
    : null;
const choice = <T extends string>(
  value: unknown,
  choices: readonly T[],
): T | null => (choices.includes(value as T) ? (value as T) : null);
const version = (value: unknown): string | null =>
  typeof value === "string" &&
  /^\d{1,3}[a-z]?\d{0,3}(?:\.\d{1,3}){0,3}$/u.test(value)
    ? value
    : null;
// Only these exact generic identifiers can cross the default support boundary.
// Arbitrary model names can themselves contain private paths, server names or tokens.
const publicModels = [
  "qwen3-30b-a3b",
  "qwen3-32b",
  "qwen3-8b",
  "qwen2.5-7b-instruct",
  "text-embedding-qwen3-embedding-0.6b",
  "text-embedding-nomic-embed-text-v1.5",
] as const;
const dimensions = [
  "geography",
  "chronology",
  "period",
  "subject",
  "concept",
  "event",
  "institution",
  "person",
  "method",
  "genre",
  "discipline",
] as const;
const statuses = [
  "Skipped unchanged",
  "Skipped outside mode",
  "Queued",
  "Processing",
  "Completed with notices",
  "Incomplete",
  "Completed",
  "Completed with unresolved issues",
  "Failed",
  "Canceled or not processed",
] as const;
const numericConfig = [
  "contextTokens",
  "generationTokens",
  "timeoutSeconds",
  "maxRequests",
  "maxSeconds",
  "adjudicationBatchSize",
] as const;
function connection(value: unknown) {
  const v = object(value);
  return {
    provider: choice(v.provider, ["lm-studio", "basalt", "generic"]),
    modelIdentifier: choice(v.modelIdentifier, publicModels),
    structuredMode: choice(v.structuredMode, ["auto", "schema", "plain"]),
    thorough: typeof v.thorough === "boolean" ? v.thorough : null,
    parameters: Object.fromEntries(
      numericConfig.map((key) => [key, number(v[key])]),
    ),
  };
}

/** Aggregate-only support projection. Never serialize input objects, free text,
 * object keys, errors, per-publication rows, assignments or evidence. This is a
 * separate boundary from compact/full private research diagnostics. */
export async function* shareSafeDiagnosticReport(
  batch: Batch,
  entries: readonly BatchEntry[],
  storage?: Pick<BatchStorage, "compactDiagnostics">,
): AsyncGenerator<string> {
  const snapshot = batch.queue?.snapshot;
  const inference = snapshot?.inference ?? batch.configuration?.inference;
  const embedding = object(
    snapshot?.embedding ?? batch.configuration?.embedding,
  );
  const metrics = Object.fromEntries(
    compactMetricNames.map((key) => [
      key,
      {
        value: null as number | null,
        available: 0,
        unavailable: 0,
      },
    ]),
  );
  const coverage = Object.fromEntries(
    dimensions.map((key) => [
      key,
      {
        recorded: 0,
        evaluated: 0,
        validated: 0,
        unresolved: 0,
      },
    ]),
  );
  const completion = Object.fromEntries(statuses.map((key) => [key, 0]));
  const errors = {
    infrastructure: 0,
    processing: 0,
    embedding: 0,
    diagnosticRead: 0,
    unknownStatus: 0,
  };
  let available = 0;
  for (const entry of entries) {
    const state = choice(entry.status, statuses);
    if (state) completion[state]!++;
    else errors.unknownStatus++;
    if (entry.status === "Failed") {
      if (entry.infrastructureFailure === true) errors.infrastructure++;
      else errors.processing++;
    }
    // Even error categorization never inspects or forwards arbitrary server text.
    if (choice(entry.proposal?.semantic?.status, ["failed", "fallback"]))
      errors.embedding++;
    let diagnostic: unknown = entry.proposal?.compactDiagnostics;
    if (!diagnostic && storage?.compactDiagnostics) {
      try {
        diagnostic = await storage.compactDiagnostics(batch.id, entry);
      } catch {
        errors.diagnosticRead++;
      }
    }
    const d = object(diagnostic);
    if (d.schemaVersion === 1) available++;
    const retained = d.schemaVersion === 1 ? object(d.metrics) : {};
    const fallback: Record<string, unknown> = {
      inferenceRequests: entry.proposal?.inference.requests,
      processingMs: entry.elapsedMs,
      embeddingRequests: entry.proposal?.semantic?.requests,
      embeddingReused: entry.proposal?.semantic?.documentCache?.reused,
      newlyEmbedded: entry.proposal?.semantic?.documentCache?.embedded,
    };
    for (const key of compactMetricNames) {
      const metric = metrics[key]!;
      const n = number(retained[key]) ?? number(fallback[key]);
      if (n === null) metric.unavailable++;
      else {
        const total = (metric.value ?? 0) + n;
        if (Number.isSafeInteger(Math.ceil(total))) {
          metric.value = total;
          metric.available++;
        } else metric.unavailable++;
      }
    }
    if (d.schemaVersion === 1) {
      const seen = new Set<string>();
      for (const dim of rows(d.dimensions)) {
        const id = choice(dim.id, dimensions);
        if (!id || seen.has(id)) continue;
        seen.add(id);
        const count = coverage[id]!;
        count.recorded++;
        if (dim.evaluated === true) count.evaluated++;
        if (dim.valid === true) count.validated++;
        if (dim.status === "unresolved") count.unresolved++;
      }
    }
  }
  // Every output field below is either a fixed key, bounded number, boolean,
  // constrained version, exact enum/catalog value, or constant explanatory text.
  yield JSON.stringify(
    {
      reportType: "share-safe-classification-diagnostics",
      schemaVersion: 1,
      privacyNotice:
        "Designed for support sharing. Review before posting; no report is universally guaranteed safe. Unknown or private model identifiers are omitted.",
      pluginVersion: version(batch.pluginVersion),
      algorithmVersion: version(
        snapshot?.revision ??
          entries.find((e) => e.history?.classificationRevision)?.history
            ?.classificationRevision,
      ),
      inference: connection(inference),
      embedding: {
        enabled:
          typeof embedding.enabled === "boolean" ? embedding.enabled : null,
        modelIdentifier: choice(embedding.modelIdentifier, publicModels),
        instructionMode: choice(embedding.instructionMode, ["plain", "query"]),
        expansion: Object.fromEntries(
          ["subject", "concept", "method", "other"].map((key) => [
            key,
            number(object(embedding.expansion)[key]),
          ]),
        ),
      },
      admission: Object.fromEntries(
        ["maxCandidates", "maxAdditional", "perDimension"].map((key) => [
          key,
          number(
            object(snapshot?.admission ?? batch.configuration?.admission)[key],
          ),
        ]),
      ),
      publications: entries.length,
      diagnostics: { available, unavailable: entries.length - available },
      completion,
      errors,
      metrics,
      dimensions: coverage,
      limitations: [
        "Aggregates describe processing and coverage, not scholarly accuracy. No assignments or research associations are included.",
        "Null metrics are unavailable; totals sum only available values. Unknown categories are omitted or counted without raw error messages.",
        "Only exact built-in public model identifiers are disclosed; custom identifiers are null. Review configuration and aggregate counts before posting.",
      ],
    },
    null,
    2,
  ) + "\n";
}
