import type { VocabularyEngine } from "../vocabulary/engine.ts";
import type { CandidateRecord, AdjudicationBatch } from "./adjudication.ts";

export interface AdmissionDimensionSummary {
  id: string;
  lexicalBaseline: number;
  lexicalPreserved: number;
  additionalSemantic: number;
  both: number;
  additionalAdaptive: number;
  semanticExpansionClassifications: string[];
  admittedWithoutJudgment: string[];
  unadjudicatedBudget: string[];
}
/** Attribution is conservative: final DIRECT assignments of additional semantic
 * candidates. Shared inherited ancestors are not claimed as semantic gains. */
export function admissionSummary(
  engine: VocabularyEngine,
  inventory: readonly CandidateRecord[],
  batches: readonly AdjudicationBatch[],
  budgetExhausted: boolean,
): AdmissionDimensionSummary[] {
  const contextBlocked = new Set(
    batches
      .filter((b) => b.status === "context_blocked")
      .flatMap((b) => b.plannedIds),
  );
  const serviceStopped = batches.some((b) => b.status === "service_failed");
  return engine.vocabulary.facets.map((f) => {
    const rows = inventory.filter((c) => c.dimension === f.id);
    const missing = rows.filter(
      (c) =>
        c.admitted && !c.judgment && c.adjudicationStatus !== "deterministic",
    );
    return {
      id: f.id,
      lexicalBaseline: rows.filter((c) => c.lexicalBaselineAdmission).length,
      lexicalPreserved: rows.filter(
        (c) => c.lexicalBaselineAdmission && c.admitted,
      ).length,
      additionalSemantic: rows.filter((c) => c.semanticExpansion && c.admitted)
        .length,
      additionalAdaptive: rows.filter((c) => c.adaptive?.admitted).length,
      both: rows.filter((c) => c.admissionRoute === "both").length,
      semanticExpansionClassifications: rows
        .filter((c) => c.semanticExpansion && c.assignmentSource === "direct")
        .map((c) => c.id),
      admittedWithoutJudgment: missing.map((c) => c.id),
      unadjudicatedBudget:
        budgetExhausted && !serviceStopped
          ? missing.filter((c) => !contextBlocked.has(c.id)).map((c) => c.id)
          : [],
    };
  });
}
