import type {
  ClassificationResult,
  TermResult,
} from "../vocabulary/classification.ts";
import type { VocabularyEngine } from "../vocabulary/engine.ts";
import type { Publication } from "../pdf/extraction.ts";

export type ReviewDecision = "pending" | "accepted" | "rejected";
export interface ReviewRow {
  termId: string;
  label: string;
  facet: string;
  origin: "direct" | "inherited" | "uncertain" | "rejected";
  existing: boolean;
  needsReview: boolean;
  assessments: TermResult["assessments"];
  causedBy: string[];
  requiredBy: string[];
  decision: ReviewDecision;
  userDecision: ReviewDecision;
}
export interface ReviewedProposal {
  schemaVersion: 1;
  classification: ClassificationResult;
  publication: Publication;
  vocabularyVersion: string;
  existingTags: readonly string[];
  decisions: { termId: string; decision: ReviewDecision }[];
  acceptedTermIds: string[];
  inheritedTermIds: string[];
  additions: { termId: string; label: string }[];
  pendingTermIds: string[];
  complete: boolean;
}

function frozenCopy<T>(value: T): T {
  const copy = JSON.parse(JSON.stringify(value)) as T;
  const freeze = (entry: unknown): void => {
    if (entry && typeof entry === "object") {
      Object.values(entry).forEach(freeze);
      Object.freeze(entry);
    }
  };
  freeze(copy);
  return copy;
}

/** In-memory, identity-bound review. No Zotero APIs or inference dependencies. */
export class ClassificationReview {
  readonly original: ClassificationResult;
  readonly existingTags: readonly string[];
  private readonly decisions = new Map<string, ReviewDecision>();
  // The engine and original publication are immutable for this review. Pairwise
  // dependency checks repeatedly ask for the same single-root closure.
  private readonly resolutions = new Map<
    string,
    ReturnType<VocabularyEngine["evaluate"]>
  >();
  private readonly base: Omit<
    ReviewRow,
    "decision" | "userDecision" | "requiredBy"
  >[];

  constructor(
    private readonly engine: VocabularyEngine,
    result: ClassificationResult,
    existingTags: readonly string[],
  ) {
    if (result.vocabularyVersion !== engine.vocabulary.vocabulary_version)
      throw new Error(
        "Proposal vocabulary version does not match the loaded vocabulary.",
      );
    this.original = frozenCopy(result);
    this.existingTags = frozenCopy([...new Set(existingTags)]);
    const proposed = result.terms.filter((row) => row.status !== "rejected");
    const ids = new Set(proposed.map((row) => row.termId));
    for (const row of proposed)
      for (const id of this.resolve([row.termId]).assignedTermIds) ids.add(id);
    this.base = [...ids].flatMap((id) => {
      const term = engine.get(id);
      if (!term) return [];
      const original = this.original.terms.find((row) => row.termId === id);
      return [
        {
          termId: id,
          label: term.label,
          facet: term.facet,
          origin: original?.status ?? "inherited",
          existing: this.existingTags.includes(term.label),
          needsReview:
            original?.status === "uncertain" ||
            original?.status === "rejected" ||
            (original?.status === "direct" && !original.assessments.length) ||
            !!original?.assessments.some(
              (a) =>
                !(
                  original.status === "inherited" &&
                  a.rejectionScope === "direct_only"
                ) &&
                (!a.rationale || !a.evidence.length),
            ) ||
            this.original.conflicts.some(
              (c) => c.termId === id || c.path?.includes(id),
            ),
          assessments: original?.assessments ?? [],
          causedBy: proposed
            .filter(
              (row) =>
                row.termId !== id &&
                row.status !== "inherited" &&
                this.resolve([row.termId]).assignedTermIds.includes(id),
            )
            .map((row) => row.termId),
        },
      ];
    });
  }

  private resolve(ids: readonly string[]) {
    const key = JSON.stringify(ids);
    const previous = this.resolutions.get(key);
    if (previous) return previous;
    const result = this.engine.evaluate({
      publication: this.original.scholarlyAssessment.publication,
      decisions: ids.map((termId) => ({
        termId,
        status: "direct",
        rationale: "User review",
        evidence: [],
      })),
    });
    if (this.resolutions.size >= 256)
      this.resolutions.delete(this.resolutions.keys().next().value!);
    this.resolutions.set(key, result);
    return result;
  }

  rows(): ReviewRow[] {
    const roots = this.base
      .filter((row) => this.decisions.get(row.termId) === "accepted")
      .map((row) => row.termId);
    const resolved = this.resolve(roots);
    return this.base.map((row) => {
      const requiredBy = [
        ...new Set(
          resolved.terms
            .find((t) => t.termId === row.termId)
            ?.inferencePaths.map((path) => path[0]!) ?? [],
        ),
      ];
      const userDecision = this.decisions.get(row.termId) ?? "pending";
      return {
        ...row,
        causedBy: [...row.causedBy],
        assessments: frozenCopy(row.assessments),
        requiredBy,
        userDecision,
        decision: resolved.assignedTermIds.includes(row.termId)
          ? "accepted"
          : userDecision,
      };
    });
  }

  /** Actions are atomic. Explicit rejected dependencies block acceptance. */
  decide(
    publication: Publication,
    ids: readonly string[],
    decision: ReviewDecision,
  ): string | undefined {
    const own = this.original.scholarlyAssessment.publication;
    if (
      publication.id !== own.id ||
      publication.libraryID !== own.libraryID ||
      publication.key !== own.key
    )
      throw new Error("Review belongs to a different publication.");
    const selected = new Set(ids);
    if ([...selected].some((id) => !this.base.some((row) => row.termId === id)))
      throw new Error("Unknown review proposal.");
    const next = new Map(this.decisions);
    for (const id of selected) next.set(id, decision);
    const accepted = [...next]
      .filter(([, value]) => value === "accepted")
      .map(([id]) => id);
    const closure = this.resolve(accepted).assignedTermIds;
    const blocked = closure.filter((id) => next.get(id) === "rejected");
    if (blocked.length)
      return `Decision unchanged. ${blocked.map((id) => this.engine.get(id)!.label).join(", ")} is required by an accepted classification. Reset or accept the ancestor, or reject its supporting classifications first.`;
    this.decisions.clear();
    next.forEach((value, id) => this.decisions.set(id, value));
  }

  category(publication: Publication, facet: string, decision: ReviewDecision) {
    return this.decide(
      publication,
      this.base.filter((row) => row.facet === facet).map((row) => row.termId),
      decision,
    );
  }
  acceptAll(publication: Publication) {
    const valid = this.base.filter(
      (row) => !row.needsReview && row.origin === "direct",
    );
    return this.decide(
      publication,
      valid.map((row) => row.termId),
      "accepted",
    );
  }
  reset(publication: Publication) {
    return this.decide(
      publication,
      this.base.map((row) => row.termId),
      "pending",
    );
  }
  summary() {
    const rows = this.rows();
    return {
      total: rows.length,
      accepted: rows.filter((r) => r.decision === "accepted").length,
      rejected: rows.filter((r) => r.decision === "rejected").length,
      pending: rows.filter((r) => r.decision === "pending").length,
    };
  }
  reviewed(): ReviewedProposal {
    const rows = this.rows();
    const accepted = rows.filter((row) => row.decision === "accepted");
    return {
      schemaVersion: 1,
      classification: this.original,
      publication: { ...this.original.scholarlyAssessment.publication },
      vocabularyVersion: this.original.vocabularyVersion,
      existingTags: [...this.existingTags],
      decisions: rows.map((row) => ({
        termId: row.termId,
        decision: row.userDecision,
      })),
      acceptedTermIds: accepted.map((row) => row.termId),
      inheritedTermIds: accepted
        .filter((row) => row.requiredBy.length)
        .map((row) => row.termId),
      additions: accepted
        .filter((row) => !row.existing)
        .map(({ termId, label }) => ({ termId, label })),
      pendingTermIds: rows
        .filter((row) => row.decision === "pending")
        .map((row) => row.termId),
      complete: rows.every((row) => row.decision !== "pending"),
    };
  }
}
