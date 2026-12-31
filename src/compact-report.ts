import type { Batch, BatchEntry, BatchStorage } from "./batch.ts";
import {
  compactInference,
  compactEmbedding,
  compactMetricNames,
  compactAdmission,
  compactVocabulary,
  readCompactDiagnostics,
  reportText,
  type CompactDiagnostics,
} from "./classification/compact-diagnostics.ts";
import { attentionReason, outcome, jobState } from "./manager/model.ts";
import { safeJSON } from "./batch-reports.ts";

export type DiagnosticScope = "single" | "selected" | "batch" | "attention";
export function diagnosticEntries(
  batch: Batch,
  scope: DiagnosticScope,
  selected: readonly BatchEntry[] = [],
) {
  if (scope === "batch") return batch.entries;
  if (scope === "attention")
    return batch.entries.filter((e) => !!attentionReason(e));
  const identities = new Set(selected.map((e) => `${e.libraryID}:${e.key}`));
  const entries = batch.entries.filter((e) =>
    identities.has(`${e.libraryID}:${e.key}`),
  );
  if (!entries.length || (scope === "single" && entries.length !== 1))
    throw new Error("Select the publication(s) to export.");
  return entries;
}
const metric = () => ({
  value: null as number | null,
  availablePublications: 0,
  unavailablePublications: 0,
});
/** The destination is replaced only after the entire report has been written. */
export async function writeReportAtomically(
  destination: string,
  chunks: Iterable<string> | AsyncIterable<string>,
  files: {
    createTemporary(): Promise<string>;
    append(path: string, chunk: string): Promise<void>;
    commit(path: string): Promise<void>;
    discard(path: string): Promise<void>;
  },
) {
  let temporary: string | undefined;
  try {
    temporary = await files.createTemporary();
    for await (const chunk of chunks) await files.append(temporary, chunk);
    await files.commit(temporary);
    temporary = undefined;
  } catch (error) {
    throw new Error(
      `Could not export to ${destination}. ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  } finally {
    if (temporary) await files.discard(temporary).catch(() => {});
  }
}

/** One diagnostic record at a time; the trailing summary permits a single pass. */
export async function* compactDiagnosticReport(
  batch: Batch,
  entries: readonly BatchEntry[],
  storage?: Pick<BatchStorage, "compactDiagnostics">,
  scope: DiagnosticScope = "selected",
): AsyncGenerator<string> {
  const summary = {
    totalPublications: entries.length,
    outcomes: {
      successful: 0,
      partial: 0,
      failed: 0,
      skipped: 0,
      pending: 0,
      running: 0,
      unprocessed: 0,
    },
    diagnosticsAvailable: 0,
    diagnosticsUnavailable: 0,
    metrics: Object.fromEntries(compactMetricNames.map((k) => [k, metric()])),
    dimensions: Object.create(null) as Record<
      string,
      {
        recordedPublications: number;
        evaluated: number;
        validated: number;
        unresolved: number;
        assignments: number;
      }
    >,
    significantFailures: [] as {
      libraryID: number;
      key: string;
      reason: string;
    }[],
  };
  const snapshot = batch.queue?.snapshot;
  const header = {
    reportType: "compact-classification-diagnostics",
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    scope,
    batch: {
      id: batch.id,
      timestamp: batch.timestamp,
      completedAt: batch.completedAt ?? null,
      pluginVersion: batch.pluginVersion,
      algorithmVersion:
        snapshot?.revision ??
        batch.entries.find((e) => e.history?.classificationRevision)?.history
          ?.classificationRevision ??
        null,
      state: jobState(batch),
      finished: batch.finished,
      totalPublications: batch.entries.length,
      exportedPublications: entries.length,
      processingMs: batch.elapsedMs,
      vocabulary: compactVocabulary(
        snapshot?.vocabulary ??
          batch.entries.find((e) => e.history?.vocabulary)?.history?.vocabulary,
      ),
      inference: compactInference(
        snapshot?.inference ?? batch.configuration?.inference,
      ),
      embedding: compactEmbedding(
        snapshot?.embedding ?? batch.configuration?.embedding,
      ),
      admission: compactAdmission(
        snapshot?.admission ?? batch.configuration?.admission,
      ),
    },
    limitations: [
      "PRIVATE RESEARCH MATERIAL: compact diagnostics may include publication details, classification assignments, server addresses and source excerpts. Review before sharing.",
      "Unavailable values are null, never inferred zeros. Aggregate metric values sum only available publications; consult availability counts.",
      "Publication outcomes describe operations, not scholarly accuracy. No precision or recall is calculated.",
      "Older or unprocessed publications may have no retained compact diagnostics; export never reruns classification.",
      "Processing time covers the original whole job; evaluation metrics cover the exported subset.",
      "Embedding query instructions are omitted; configuration records the instruction mode.",
    ],
  };
  yield safeJSON(header).slice(0, -1) + ',"publications":[';
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i]!;
    let d: CompactDiagnostics | undefined,
      unavailableReason: string | null = null;
    try {
      const matching = (raw: unknown) => {
        const diagnostic = readCompactDiagnostics(raw);
        return diagnostic?.publication.libraryID === e.libraryID &&
          diagnostic.publication.key === e.key
          ? diagnostic
          : undefined;
      };
      d =
        matching(e.proposal?.compactDiagnostics) ??
        matching(await storage?.compactDiagnostics?.(batch.id, e));
      if (!d)
        unavailableReason = e.compactDiagnosticRecord
          ? "Retained diagnostic record is missing, malformed or does not match this result."
          : "Compact diagnostics were not recorded for this publication.";
    } catch {
      unavailableReason =
        "Compact diagnostic record could not be read; classification history remains available.";
    }
    const state = outcome(e),
      reason = attentionReason(e);
    summary.outcomes[state]++;
    if (reason)
      summary.significantFailures.push({
        libraryID: e.libraryID,
        key: e.key,
        reason: reportText(reason),
      });
    if (d) summary.diagnosticsAvailable++;
    else summary.diagnosticsUnavailable++;
    for (const k of compactMetricNames) {
      const total = summary.metrics[k]!;
      // Ordinary histories retain request/duration/cache counts, but not candidate decisions.
      const fallback: Record<string, number | undefined> = {
        inferenceRequests: e.proposal?.inference.requests,
        processingMs: e.elapsedMs,
        embeddingRequests: e.proposal?.semantic?.requests,
        embeddingReused: e.proposal?.semantic?.documentCache?.reused,
        newlyEmbedded: e.proposal?.semantic?.documentCache?.embedded,
      };
      const n = d?.metrics[k] ?? fallback[k];
      if (typeof n === "number" && Number.isFinite(n)) {
        total.value = (total.value ?? 0) + n;
        total.availablePublications++;
      } else total.unavailablePublications++;
    }
    if (d)
      for (const dim of d.dimensions) {
        if (typeof dim.id !== "string") continue;
        const count = (summary.dimensions[dim.id] ??= {
          recordedPublications: 0,
          evaluated: 0,
          validated: 0,
          unresolved: 0,
          assignments: 0,
        });
        count.recordedPublications++;
        if (dim.evaluated) count.evaluated++;
        if (dim.valid) count.validated++;
        if (dim.status === "unresolved") count.unresolved++;
        count.assignments += d.assignments.filter(
          (a) => a.dimension === dim.id,
        ).length;
      }
    if (i) yield ",";
    yield safeJSON({
      publication: {
        libraryID: e.libraryID,
        key: e.key,
        title: reportText(e.title),
        creators: e.metadata?.creators?.map(reportText) ?? null,
        itemType: e.metadata?.itemType ?? null,
      },
      status: e.status,
      outcome: state,
      startedAt: e.startedAt ?? null,
      completedAt: e.completedAt ?? null,
      processingMs: e.elapsedMs ?? null,
      significantFailure: reason ? reportText(reason) : null,
      previousClassification: e.previousClassification ?? null,
      availability: d ? "available" : "unavailable",
      unavailableReason,
      diagnostics: d ?? null,
    });
    if (i % 25 === 24) await new Promise<void>((r) => setTimeout(r, 0));
  }
  yield '],"evaluationSummary":' + safeJSON(summary) + "}\n";
}
