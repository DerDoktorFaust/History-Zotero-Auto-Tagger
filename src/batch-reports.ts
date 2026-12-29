import { outcome } from "./manager/model.ts";
import { isSkipped, modeLabels } from "./history/batch-selection.ts";
import type { Batch, BatchEntry } from "./batch.ts";
import type { VocabularyEngine } from "./vocabulary/engine.ts";
import { proposalDimensions } from "./classification/dimensions.ts";
import { ClassificationReview } from "./review/state.ts";
import { tagSummary } from "./review/summary.ts";

/** Defense in depth for structured diagnostic fields. Source text remains source text. */
export function safeJSON(value: unknown, space?: number) {
  return JSON.stringify(
    value,
    (key, v: unknown) =>
      /^(authorization|proxy-authorization|headers|api[-_]?key|token|accessToken|password|credentials|encryptedCredentials)$/i.test(
        key,
      )
        ? undefined
        : v,
    space,
  );
}
function retainedReview(entry: BatchEntry, engine: VocabularyEngine) {
  const review = new ClassificationReview(engine, entry.proposal!.result, []);
  if (entry.review)
    for (const decision of ["rejected", "accepted"] as const)
      for (const d of entry.review.decisions.filter(
        (d) => d.decision === decision,
      ))
        review.decide(entry.review.publication, [d.termId], d.decision);
  return review;
}
export function batchMetrics(batch: Batch, engine: VocabularyEngine) {
  const proposals = batch.entries.flatMap((e) =>
    e.proposal ? [e.proposal] : [],
  );
  const times = batch.entries
    .flatMap((e) => (e.elapsedMs === undefined ? [] : [e.elapsedMs]))
    .sort((a, b) => a - b);
  const labels = batch.entries.flatMap((entry) =>
    entry.proposal
      ? tagSummary(retainedReview(entry, engine), engine).labels
      : [],
  );
  const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
  const dimensions = proposals.flatMap((p) =>
    proposalDimensions(engine, p.result.dimensions),
  );
  return {
    total: batch.entries.length,
    processed: batch.entries.filter(
      (e) =>
        !isSkipped(e.status) &&
        (!!e.startedAt ||
          [
            "Completed",
            "Completed with notices",
            "Completed with unresolved issues",
            "Incomplete",
            "Failed",
          ].includes(e.status)),
    ).length,
    skippedUnchanged: batch.entries.filter(
      (e) => e.status === "Skipped unchanged",
    ).length,
    skippedOutsideMode: batch.entries.filter(
      (e) => e.status === "Skipped outside mode",
    ).length,
    successful: batch.entries.filter((e) => outcome(e) === "successful").length,
    notices: batch.entries.filter((e) => e.status === "Completed with notices")
      .length,
    incomplete: batch.entries.filter((e) => e.status === "Incomplete").length,
    partial: batch.entries.filter(
      (e) => e.status === "Completed with unresolved issues",
    ).length,
    failed: batch.entries.filter((e) => e.status === "Failed").length,
    unprocessed: batch.entries.filter((e) =>
      ["Queued", "Processing", "Canceled or not processed"].includes(e.status),
    ).length,
    proposedTags: labels.length,
    distinctTags: new Set(labels).size,
    appliedTags: sum(batch.entries.map((e) => e.applied)),
    processingMs: sum(times),
    elapsedMs: batch.elapsedMs,
    averageMs: times.length ? sum(times) / times.length : 0,
    medianMs: times.length
      ? (times[Math.floor((times.length - 1) / 2)]! +
          times[Math.floor(times.length / 2)]!) /
        2
      : 0,
    candidatesRetrieved: sum(proposals.map((p) => p.coverage.candidateIds)),
    candidatesOffered: sum(proposals.map((p) => p.coverage.offeredIds)),
    adjudication: Object.fromEntries(
      [
        "retrieved",
        "admitted",
        "offered",
        "adjudicated",
        "missing",
        "invalid",
        "unresolved",
      ].map((key) => [
        key,
        sum(
          proposals.map((p) =>
            Number(
              (
                p.adjudication?.coverage as unknown as
                  | Record<string, unknown>
                  | undefined
              )?.[key] ?? 0,
            ),
          ),
        ),
      ]),
    ),
    dimensionResolution: dimensions.reduce<Record<string, number>>(
      (counts, d) => {
        counts[d.status] = (counts[d.status] ?? 0) + 1;
        return counts;
      },
      {},
    ),
    semanticAdmissions: sum(
      proposals.flatMap(
        (p) => p.admission?.map((a) => a.additionalSemantic) ?? [],
      ),
    ),
    adaptiveAdmissions: sum(
      proposals.flatMap(
        (p) => p.admission?.map((a) => a.additionalAdaptive) ?? [],
      ),
    ),
    embeddingReused: sum(
      proposals.map((p) => p.semantic?.documentCache?.reused ?? 0),
    ),
    newlyEmbedded: sum(
      proposals.map((p) => p.semantic?.documentCache?.embedded ?? 0),
    ),
    embeddingRequests: sum(proposals.map((p) => p.semantic?.requests ?? 0)),
    inferenceRequests: sum(proposals.map((p) => p.inference.requests)),
    attachmentsDiscovered: sum(
      proposals.map((p) => p.attachments?.length ?? 0),
    ),
    attachmentsProcessed: sum(
      proposals.map(
        (p) =>
          p.attachments?.filter((a) => a.status === "processed").length ?? 0,
      ),
    ),
    attachmentsSkippedOrFailed: sum(
      proposals.map(
        (p) =>
          p.attachments?.filter((a) => a.status !== "processed").length ?? 0,
      ),
    ),
  };
}
export function* jsonReport(
  batch: Batch,
  engine: VocabularyEngine,
): Generator<string> {
  yield '{"exportSchemaVersion":1,"developerExportIncludesSourceMaterial":true,"pluginVersion":' +
    safeJSON(batch.pluginVersion) +
    ',"batchId":' +
    safeJSON(batch.id) +
    ',"timestamp":' +
    safeJSON(batch.timestamp) +
    ',"configuration":' +
    safeJSON(batch.configuration ?? {}) +
    ',"selection":' +
    safeJSON(batch.selection ?? {}) +
    ',"aggregate":' +
    safeJSON(batchMetrics(batch, engine)) +
    ',"rejectedSelections":' +
    safeJSON(batch.rejected) +
    ',"publications":[';
  for (let i = 0; i < batch.entries.length; i++) {
    if (i) yield ",";
    yield safeJSON(batch.entries[i], 2);
  }
  yield "]}\n";
}
const inline = (s: string) =>
  s.replace(/[\\`*_{}[\]<>#|]/g, "\\$&").replace(/[\r\n]+/g, " ");
export function* markdownReport(
  batch: Batch,
  engine: VocabularyEngine,
): Generator<string> {
  yield "# Classification batch " +
    inline(batch.id) +
    "\n\nTechnical coverage metrics do not measure scholarly classification accuracy. Proposed tags are not approvals.\n\n";
  if (batch.selection)
    yield `Processing mode: ${batch.selection.options.force ? "Force all selected publications" : modeLabels[batch.selection.options.mode]}\n\n`;
  yield "```json\n" + safeJSON(batchMetrics(batch, engine), 2) + "\n```\n\n";
  for (const e of batch.entries) yield publicationMarkdown(e, engine);
}
function publicationMarkdown(e: BatchEntry, engine: VocabularyEngine): string {
  const m = e.metadata,
    p = e.proposal;
  const lines = [
    "## " + inline(m?.title ?? e.title),
    "",
    inline(
      [m?.creators.join("; "), m?.publicationDate, m?.itemType]
        .filter(Boolean)
        .join(" · "),
    ),
    "",
    "Status: " + e.status,
    ...(e.skipReason ? ["Skip reason: " + inline(e.skipReason)] : []),
    ...(e.previousClassification
      ? ["Previous result: " + e.previousClassification.jobID]
      : []),
    "",
    "Processing: " + (e.elapsedMs ?? 0) + " ms; applied tags: " + e.applied,
    "",
  ];
  if (m?.abstract) lines.push("Abstract: " + inline(m.abstract), "");
  if (e.error) lines.push("Error: " + inline(e.error), "");
  if (!p) return lines.join("\n") + "\n";
  if (p.attachments?.length) {
    lines.push("### Source attachments", "");
    for (const file of p.attachments) {
      lines.push(
        `- ${inline(file.attachment.filename ?? file.attachment.title)} [${inline(`${file.attachment.libraryID}:${file.attachment.key}`)}]: ${file.status}; role ${file.role.role}${file.role.uncertain ? " (uncertain)" : ""}; ${file.characters} extracted characters; ${file.sections} sections; ${file.eligiblePassages}/${file.passages} passages attributable, ${file.usedPassages ?? 0} reviewed; embedding cache ${file.embedding?.status ?? "unavailable"} (${file.embedding?.reused ?? 0} reused, ${file.embedding?.embedded ?? 0} new). ${inline(file.reason ?? file.role.reason)}`,
      );
    }
    lines.push("");
  }
  const review = retainedReview(e, engine);
  const summary = tagSummary(review, engine);
  for (const f of engine.vocabulary.facets) {
    lines.push("### " + inline(f.name), "");
    const rows = review
      .rows()
      .filter((r) => r.facet === f.id && summary.labels.includes(r.label));
    lines.push(
      ...(rows.length
        ? rows.map(
            (r) =>
              "- " +
              inline(r.label) +
              " (" +
              (r.origin === "inherited" ? "inherited" : "direct") +
              ")",
          )
        : ["None."]),
      "",
    );
  }
  lines.push(
    "Dimensions: " +
      proposalDimensions(engine, p.result.dimensions)
        .map((d) => d.id + ": " + d.status)
        .join("; "),
    "",
    "Candidates retrieved/offered: " +
      p.coverage.candidateIds +
      "/" +
      p.coverage.offeredIds,
    "Adjudication coverage: " + safeJSON(p.adjudication?.coverage ?? {}),
    "Admission: " +
      safeJSON(
        p.admission?.map((a) => ({
          dimension: a.id,
          lexical: a.lexicalPreserved,
          semantic: a.additionalSemantic,
          adaptive: a.additionalAdaptive,
          semanticDirect: a.semanticExpansionClassifications,
        })) ?? [],
      ),
    "Inference requests: " + p.inference.requests,
    "Document embedding cache: " + safeJSON(p.semantic?.documentCache ?? {}),
    "",
    "Warnings: " + (p.warnings.map(inline).join("; ") || "None."),
    "",
  );
  return lines.join("\n") + "\n";
}
