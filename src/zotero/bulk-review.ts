import { ClassificationReview } from "../review/state.ts";
import type { BatchEntry } from "../batch.ts";
import type { VocabularyEngine } from "../vocabulary/engine.ts";
import { attentionReason } from "../manager/model.ts";
/** Explicit UI action using the existing review rules; never accepts uncertainty,
 * overrides a rejection or writes Zotero tags. Application remains Phase 6B. */
export function acceptValidProposals(
  entries: BatchEntry[],
  engine: VocabularyEngine,
) {
  let accepted = 0,
    skipped = 0;
  for (const entry of entries) {
    if (
      !entry.proposal ||
      !entry.metadata ||
      attentionReason(entry) ||
      entry.history?.outdated
    ) {
      skipped++;
      continue;
    }
    try {
      const review = new ClassificationReview(
        engine,
        entry.proposal.result,
        entry.review?.existingTags ?? [],
      );
      for (const decision of ["rejected", "accepted"] as const)
        for (const d of entry.review?.decisions.filter(
          (d) => d.decision === decision,
        ) ?? []) {
          const error = review.decide(
            entry.metadata.publication,
            [d.termId],
            decision,
          );
          if (error) throw new Error(error);
        }
      const ids = review
        .rows()
        .filter(
          (row) =>
            row.origin === "direct" &&
            !row.needsReview &&
            row.userDecision === "pending",
        )
        .map((row) => row.termId);
      if (ids.length) {
        const error = review.decide(
          entry.metadata.publication,
          ids,
          "accepted",
        );
        if (error) {
          skipped++;
          continue;
        }
      }
      entry.review = review.reviewed();
      accepted++;
    } catch {
      skipped++;
    }
  }
  return { accepted, skipped };
}
