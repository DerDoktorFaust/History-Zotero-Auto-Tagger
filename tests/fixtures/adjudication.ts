import type { VocabularyEngine } from "../../src/vocabulary/engine.ts";
export interface AdjudicationPayload {
  expectedIds: string[];
  dimensions: { id: string; rule: string; candidates: { id: string }[] }[];
  checkDimensions: string[];
  evidence: { ref: string; text: string }[];
}
/** Coherent fixture negatives must not reject ancestors required by the known
 * fixture positives. These are test judgments, never production defaults. */
export function candidateReply(
  engine: VocabularyEngine,
  p: AdjudicationPayload,
  positives: readonly string[] = [],
  ref = "M-abstract-1",
) {
  const closure = new Set(
    engine.evaluate({
      publication: { id: 1, libraryID: 1, key: "MOCK0001", title: "Fixture" },
      decisions: positives.map((termId) => ({
        termId,
        status: "direct" as const,
        rationale: "Fixture positive.",
        evidence: [],
      })),
    }).assignedTermIds,
  );
  return {
    decisions: p.expectedIds.map((id) => ({
      id,
      score: closure.has(id) ? 3 : 0,
      rationale: closure.has(id)
        ? "Substantive historical inquiry."
        : "No substantive treatment in this dimension.",
      evidence: closure.has(id) ? [ref] : [],
    })),
    checks: p.checkDimensions.map((id) => ({
      id,
      status: "not_applicable",
      rationale: "No substantive treatment in the supplied evidence.",
    })),
  };
}

export function yearScope(start: number, end: number, ref: string) {
  return {
    start: { unit: "year", value: start, era: "CE", qualifier: "whole" },
    end: { unit: "year", value: end, era: "CE", qualifier: "whole" },
    evidence: [ref],
  };
}
