import type { ClassificationReview } from "./state.ts";
import type { VocabularyEngine } from "../vocabulary/engine.ts";
export const sortedLabels = (labels: readonly string[]): string[] =>
  [...new Set(labels)].sort(
    (a, b) =>
      a.localeCompare(b, "en", { sensitivity: "base" }) ||
      a.localeCompare(b, "en"),
  );

export function tagSummary(
  review: ClassificationReview,
  engine: VocabularyEngine,
) {
  const rows = review.rows();
  const rejected = new Set(
    rows.filter((r) => r.decision === "rejected").map((r) => r.termId),
  );
  const ids = new Set<string>();
  const attention = new Set(
    rows
      .filter((r) => r.needsReview && r.decision === "pending")
      .map((r) => r.label),
  );
  for (const row of rows.filter(
    (r) =>
      r.userDecision === "accepted" ||
      (r.origin === "direct" && !r.needsReview && r.decision !== "rejected"),
  )) {
    const closure = engine.evaluate({
      publication: review.original.scholarlyAssessment.publication,
      decisions: [
        {
          termId: row.termId,
          status: "direct",
          rationale: "Summary",
          evidence: [],
        },
      ],
    }).assignedTermIds;
    if (closure.some((id) => rejected.has(id))) {
      attention.add(row.label);
      continue;
    }
    closure.forEach((id) => ids.add(id));
  }
  const valid = rows.filter((r) => ids.has(r.termId));
  return {
    labels: sortedLabels(valid.map((r) => r.label)),
    direct: valid.filter((r) => r.origin !== "inherited").length,
    inherited: valid.filter((r) => r.origin === "inherited").length,
    uncertain: sortedLabels([...attention]),
    accepted: sortedLabels(
      rows.filter((r) => r.decision === "accepted").map((r) => r.label),
    ),
  };
}
