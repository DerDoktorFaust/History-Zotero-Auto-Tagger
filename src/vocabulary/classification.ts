import { compareIds } from "./normalization.ts";
import type { Vocabulary } from "./types.ts";
import type { Publication } from "../pdf/extraction.ts";

export interface Assessment {
  termId: string;
  status: "direct" | "uncertain" | "rejected";
  evidence: readonly string[];
  rationale: string;
  /** A direct-only assessment cannot block inheritance. A cited geographic
   * scope disagreement is reported for review while the implication survives. */
  rejectionScope?: "direct_only" | "direct_only_scope_disagreement";
}

export interface MissingConcept {
  label: string;
  definition?: string;
  rationale: string;
  evidence: readonly string[];
  proposedFacet?: string;
}

export interface ScholarlyAssessment {
  publication: Publication;
  decisions: readonly Assessment[];
  proposedMissingConcepts?: readonly MissingConcept[];
}

export interface TermResult {
  termId: string;
  status: Assessment["status"] | "inherited";
  assessments: Assessment[];
  inferencePaths: string[][];
  blockedInferencePaths: string[][];
}

export interface ClassificationConflict {
  termId: string;
  kind:
    | "review-disagreement"
    | "blocked-implication"
    | "geographic-scope-disagreement";
  path?: string[];
}

export interface ClassificationResult {
  vocabularyIdentity?: import("./types.ts").VocabularyIdentity;
  /** Optional for pre-5C proposals; absent coverage must never imply evaluation. */
  dimensions?: DimensionAssessment[];
  scholarlyAssessment: ScholarlyAssessment;
  vocabularyVersion: string;
  schemaVersion: string;
  terms: TermResult[];
  assignedTermIds: string[];
  conflicts: ClassificationConflict[];
  invalidIds: string[];
}

export interface DimensionAssessment {
  id: string;
  evaluationState?:
    | "classified"
    | "no_applicable_terms"
    | "not_applicable"
    | "uncertain"
    | "not_fully_evaluated";
  status: "classified" | "not_applicable" | "unresolved";
  evaluated: boolean;
  valid: boolean;
  selectedTermIds: string[];
  rationale: string;
  evidence: string[];
  confidence?: number;
  issues: string[];
  queries: string[];
}

export function evaluateAssessment(
  vocabulary: Vocabulary,
  assessment: ScholarlyAssessment,
): ClassificationResult {
  const byId = new Map(vocabulary.terms.map((term) => [term.id, term]));
  const results = new Map<string, TermResult>();
  const conflicts: ClassificationConflict[] = [];
  const invalid = new Set<string>();
  function get(id: string): TermResult {
    let result = results.get(id);
    if (!result) {
      result = {
        termId: id,
        status: "inherited",
        assessments: [],
        inferencePaths: [],
        blockedInferencePaths: [],
      };
      results.set(id, result);
    }
    return result;
  }
  for (const decision of assessment.decisions) {
    if (!byId.has(decision.termId)) {
      invalid.add(decision.termId);
      continue;
    }
    get(decision.termId).assessments.push(decision);
  }
  for (const row of [...results.values()].sort((a, b) =>
    compareIds(a.termId, b.termId),
  )) {
    const decisions =
      byId.get(row.termId)!.facet === "geography"
        ? row.assessments.filter((entry) => !entry.rejectionScope)
        : row.assessments;
    const statuses = new Set(decisions.map((entry) => entry.status));
    if (statuses.size > 1) {
      row.status = "uncertain";
      conflicts.push({ termId: row.termId, kind: "review-disagreement" });
    } else
      row.status =
        decisions[0]?.status ??
        (row.assessments.some((entry) => entry.status === "uncertain")
          ? "uncertain"
          : "rejected");
  }
  function traverse(path: string[]): void {
    const id = path[path.length - 1]!;
    for (const target of [...byId.get(id)!.implies].sort(compareIds)) {
      const next = [...path, target];
      const row = get(target);
      const directOnly =
        row.assessments.length > 0 &&
        row.assessments.every((a) => a.rejectionScope);
      if (
        (row.status === "uncertain" || row.status === "rejected") &&
        !directOnly
      ) {
        row.blockedInferencePaths.push(next);
        conflicts.push({
          termId: target,
          kind: "blocked-implication",
          path: next,
        });
        continue;
      }
      if (
        row.assessments.some(
          (a) => a.rejectionScope === "direct_only_scope_disagreement",
        )
      )
        conflicts.push({
          termId: target,
          kind: "geographic-scope-disagreement",
          path: next,
        });
      if (directOnly) row.status = "inherited";
      row.inferencePaths.push(next);
      traverse(next);
    }
  }
  for (const id of [...results.keys()].sort(compareIds)) {
    if (get(id).status === "direct") traverse([id]);
  }
  const terms = [...results.values()].sort((a, b) =>
    compareIds(a.termId, b.termId),
  );
  return {
    scholarlyAssessment: assessment,
    vocabularyVersion: vocabulary.vocabulary_version,
    schemaVersion: vocabulary.schema_version,
    terms,
    conflicts,
    assignedTermIds: terms
      .filter((row) => row.status === "direct" || row.status === "inherited")
      .map((row) => row.termId),
    invalidIds: [...invalid].sort(compareIds),
  };
}
