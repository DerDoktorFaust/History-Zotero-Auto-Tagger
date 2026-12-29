import type { BatchEntry } from "../batch.ts";
export interface ProcessingPresentation {
  version: 1;
  status: string;
  attentionReason?: string;
}
/** Operational presentation only. Never changes scholarly judgments or stored status. */
export function processingPresentation(e: BatchEntry): ProcessingPresentation {
  let reason: string | undefined;
  const p = e.proposal,
    coverage = p?.adjudication?.coverage;
  if (e.infrastructureFailure)
    reason =
      e.error ??
      "Classification service unavailable; intervention is required.";
  else if (e.status === "Failed")
    reason = e.error ?? "Publication classification failed.";
  else if (e.status === "Canceled or not processed" && e.startedAt)
    reason = "Interrupted or cancelled during publication processing.";
  else if (p) {
    const files = p.attachments ?? [];
    if (
      (files.length > 0 &&
        !files.some((f) => f.status === "processed") &&
        files.some((f) => f.status === "failed" || f.status === "skipped")) ||
      (p.source === "metadata-only" &&
        p.warnings.some((w) =>
          w.includes("No readable local PDF or EPUB evidence."),
        ))
    )
      reason =
        "No attached document could be extracted; inspect the metadata-only analysis.";
    if (
      !reason &&
      files.some(
        (f) =>
          f.status === "failed" &&
          ["primary", "primary_portion"].includes(f.role?.role),
      )
    )
      reason =
        "Primary document extraction failed; remaining evidence may not represent the publication.";
    const dimensions = p.result.dimensions ?? [],
      missing = dimensions.filter((d) => !d.evaluated).length;
    if (!reason && missing >= 2 && missing * 2 >= dimensions.length)
      reason = `Substantially incomplete analysis: ${missing} of ${dimensions.length} dimensions were not evaluated.`;
    if (!reason && coverage && coverage.admitted > 0) {
      const absent = Math.max(0, coverage.admitted - coverage.adjudicated);
      if (
        absent > 0 &&
        (coverage.adjudicated === 0 ||
          (absent >= 2 && absent * 2 >= coverage.admitted))
      )
        reason = `Material decision coverage loss: ${absent} of ${coverage.admitted} admitted candidates lack valid judgments.`;
    }
    if (!reason && e.status === "Incomplete" && !dimensions.length && !coverage)
      reason =
        e.error ??
        "Classification coverage is incomplete; retained diagnostics do not establish its extent.";
  } else if (e.status === "Incomplete")
    reason =
      e.error ??
      "Incomplete processing; no retained classification result is available.";
  const terminal = [
    "Completed",
    "Completed with notices",
    "Completed with unresolved issues",
    "Incomplete",
    "Failed",
  ].includes(e.status);
  return {
    version: 1,
    status: reason
      ? "Needs Attention"
      : terminal
        ? e.status !== "Completed" ||
          p?.warnings?.length ||
          p?.result.conflicts?.length ||
          p?.invalidIds?.length
          ? "Completed with informational notices"
          : "Successful classification"
        : e.status,
    attentionReason: reason,
  };
}
