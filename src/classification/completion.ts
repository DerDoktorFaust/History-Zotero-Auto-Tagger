import type { Proposal } from "./pipeline.ts";

/** Outcome derives from processing/validation coverage. Retained informational
 * diagnostics (sampling, excluded low-priority questions) do not imply failure. */
export function classificationCompletion(proposal: Proposal) {
  const coverage = proposal.adjudication?.coverage;
  if (
    (coverage && !coverage.decisionCoverageComplete) ||
    proposal.result.dimensions?.some((d) => !d.evaluated)
  )
    return "Incomplete" as const;
  if (
    !proposal.result.dimensions?.length ||
    proposal.result.dimensions.some(
      (d) => !d.valid || d.status === "unresolved",
    ) ||
    proposal.dimensional?.unresolved ||
    proposal.chronology?.status === "partial" ||
    proposal.result.conflicts.length ||
    proposal.invalidIds.length ||
    (coverage && !coverage.complete)
  )
    return "Completed with unresolved issues" as const;
  return proposal.warnings.length
    ? ("Completed with notices" as const)
    : ("Completed" as const);
}
