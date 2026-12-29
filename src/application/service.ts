import type { Publication } from "../pdf/extraction.ts";
import {
  ClassificationReview,
  type ReviewedProposal,
} from "../review/state.ts";
import { sortedLabels } from "../review/summary.ts";
import type { VocabularyEngine } from "../vocabulary/engine.ts";
export interface NativeTag {
  tag: string;
  type: number;
}
export interface ItemSnapshot {
  publication: Publication;
  revision: string;
  content: string;
  tags: NativeTag[];
}
export interface TagStore {
  snapshot(publication: Publication): Promise<ItemSnapshot>;
  transaction<T>(action: () => Promise<T>): Promise<T>;
  change(
    publication: Publication,
    additions: readonly string[],
    removals: readonly string[],
  ): Promise<void>;
}
export interface ApplicationPlan {
  additions: readonly string[];
  alreadyPresent: readonly string[];
  unresolved: readonly string[];
  accepted: readonly string[];
}
export interface ApplicationReceipt {
  added: readonly string[];
  alreadyPresent: readonly string[];
  unresolved: readonly string[];
  count: number;
}
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
export const tagKey = (tags: readonly NativeTag[]) =>
  JSON.stringify(
    [...tags].sort((a, b) => a.tag.localeCompare(b.tag) || a.type - b.type),
  );
const sameIdentity = (a: Publication, b: Publication) =>
  a.id === b.id && a.libraryID === b.libraryID && a.key === b.key;

export interface DurableApplication {
  apply(
    before: ItemSnapshot,
    terms: { tag: string; type: number; termID: string }[],
    validate: () => Promise<void>,
  ): Promise<string>;
  undo(operationID: string): Promise<void>;
}
/** One review, one optimistic baseline, one immediate undo receipt. No inference. */
export class TagApplication {
  private busy = false;
  private persistentOperation?: string;
  private plan?: {
    display: ApplicationPlan;
    boundary: string;
    revision: string;
    before: ItemSnapshot;
  };
  private undoState?: {
    before: ItemSnapshot;
    after: ItemSnapshot;
    added: string[];
    receipt: ApplicationReceipt;
  };
  private baseline: ItemSnapshot;
  constructor(
    private readonly engine: VocabularyEngine,
    private readonly store: TagStore,
    baseline: ItemSnapshot,
    private readonly review: ClassificationReview,
    private readonly durable?: DurableApplication,
  ) {
    this.baseline = copy(baseline);
    if (
      !sameIdentity(
        baseline.publication,
        review.original.scholarlyAssessment.publication,
      ) ||
      JSON.stringify(sortedLabels(baseline.tags.map((t) => t.tag))) !==
        JSON.stringify(sortedLabels(review.existingTags))
    )
      throw new Error(
        "The publication changed before its review opened. Classify it again.",
      );
  }
  private boundary(): ReviewedProposal {
    const boundary = this.review.reviewed();
    if (
      boundary.schemaVersion !== 1 ||
      boundary.vocabularyVersion !==
        this.engine.vocabulary.vocabulary_version ||
      boundary.classification.vocabularyVersion !== boundary.vocabularyVersion
    )
      throw new Error(
        "Vocabulary version changed. Classify this publication again.",
      );
    // Recreate the review through the deterministic engine; never trust cached additions/labels.
    const rebuilt = new ClassificationReview(
      this.engine,
      boundary.classification,
      boundary.existingTags,
    );
    const seen = new Set<string>();
    for (const decision of boundary.decisions) {
      if (
        seen.has(decision.termId) ||
        !this.engine.get(decision.termId) ||
        !["accepted", "rejected", "pending"].includes(decision.decision)
      )
        throw new Error("Invalid reviewed canonical decision.");
      seen.add(decision.termId);
    }
    for (const value of ["accepted", "rejected"] as const) {
      const message = rebuilt.decide(
        boundary.publication,
        boundary.decisions
          .filter((d) => d.decision === value)
          .map((d) => d.termId),
        value,
      );
      if (message) throw new Error(message);
    }
    const resolved = rebuilt.reviewed();
    if (
      JSON.stringify([...resolved.acceptedTermIds].sort()) !==
      JSON.stringify([...boundary.acceptedTermIds].sort())
    )
      throw new Error("Reviewed inheritance is inconsistent.");
    return resolved;
  }
  private labels(boundary: ReviewedProposal) {
    return sortedLabels(
      boundary.acceptedTermIds.map((id) => {
        const term = this.engine.get(id);
        if (!term) throw new Error("Unknown canonical term.");
        return term.label;
      }),
    );
  }
  private async exclusive<T>(action: () => Promise<T>): Promise<T> {
    if (this.busy) throw new Error("A tag operation is already in progress.");
    this.busy = true;
    try {
      return await action();
    } finally {
      this.busy = false;
    }
  }
  async preview(): Promise<ApplicationPlan> {
    return this.exclusive(async () => {
      const boundary = this.boundary();
      const before = await this.store.snapshot(boundary.publication);
      if (
        !sameIdentity(before.publication, this.baseline.publication) ||
        before.revision !== this.baseline.revision
      )
        throw new Error(
          "Stale review: this item changed. Classify it again before applying tags.",
        );
      const accepted = this.labels(boundary);
      const existing = new Set(before.tags.map((t) => t.tag));
      const display = Object.freeze({
        additions: Object.freeze(accepted.filter((t) => !existing.has(t))),
        alreadyPresent: Object.freeze(accepted.filter((t) => existing.has(t))),
        unresolved: Object.freeze(
          sortedLabels(
            boundary.pendingTermIds.map((id) => this.engine.get(id)!.label),
          ),
        ),
        accepted: Object.freeze(accepted),
      });
      this.plan = {
        display,
        boundary: JSON.stringify(boundary),
        revision: before.revision,
        before: copy(before),
      };
      return display;
    });
  }
  async apply(display: ApplicationPlan): Promise<ApplicationReceipt> {
    return this.exclusive(async () => {
      const plan = this.plan;
      if (
        !plan ||
        plan.display !== display ||
        plan.boundary !== JSON.stringify(this.boundary())
      )
        throw new Error(
          "Review decisions changed. Preview the exact additions again.",
        );
      if (this.durable) {
        const validate = async () => {
          const now = await this.store.snapshot(this.baseline.publication);
          if (
            now.content !== plan.before.content ||
            tagKey(now.tags) !== tagKey(plan.before.tags) ||
            plan.boundary !== JSON.stringify(this.boundary())
          )
            throw new Error(
              "Publication or decisions changed after preview. No tags applied.",
            );
        };
        this.persistentOperation = await this.durable.apply(
          plan.before,
          this.boundary().acceptedTermIds.map((id) => ({
            tag: this.engine.get(id)!.label,
            type: 0,
            termID: id,
          })),
          validate,
        );
        const persisted = await this.store.snapshot(this.baseline.publication);
        this.baseline = copy(persisted);
        this.plan = undefined;
        return Object.freeze({
          added: Object.freeze([...display.additions]),
          alreadyPresent: Object.freeze([...display.alreadyPresent]),
          unresolved: Object.freeze([...display.unresolved]),
          count: display.additions.length,
        });
      }
      let saved: ItemSnapshot | undefined;
      await this.store.transaction(async () => {
        if (plan.boundary !== JSON.stringify(this.boundary()))
          throw new Error("Review changed after preview.");
        const now = await this.store.snapshot(this.baseline.publication);
        if (
          now.revision !== plan.revision ||
          !sameIdentity(now.publication, plan.before.publication)
        )
          throw new Error(
            "Stale preview: the publication changed. No tags were applied.",
          );
        if (display.additions.length)
          await this.store.change(now.publication, display.additions, []);
        saved = await this.store.snapshot(now.publication);
        if (plan.boundary !== JSON.stringify(this.boundary()))
          throw new Error("Review changed during application.");
        this.verify(plan.before, saved, [
          ...plan.before.tags,
          ...display.additions.map((tag) => ({ tag, type: 0 })),
        ]);
      });
      const persisted = await this.store.snapshot(this.baseline.publication);
      this.verify(plan.before, persisted, saved!.tags);
      const receipt = Object.freeze({
        added: Object.freeze([...display.additions]),
        alreadyPresent: Object.freeze([...display.alreadyPresent]),
        unresolved: Object.freeze([...display.unresolved]),
        count: display.additions.length,
      });
      this.baseline = copy(persisted);
      this.plan = undefined;
      if (receipt.count)
        this.undoState = {
          before: copy(plan.before),
          after: copy(persisted),
          added: [...display.additions],
          receipt,
        };
      return receipt;
    });
  }
  private verify(before: ItemSnapshot, after: ItemSnapshot, tags: NativeTag[]) {
    if (
      !sameIdentity(before.publication, after.publication) ||
      before.content !== after.content ||
      tagKey(after.tags) !== tagKey(tags)
    )
      throw new Error(
        "Tag persistence verification failed. Inspect current tags before retrying.",
      );
  }
  get canUndo() {
    return !!this.undoState || !!this.persistentOperation;
  }
  async undo(): Promise<readonly string[]> {
    return this.exclusive(async () => {
      if (this.durable && this.persistentOperation) {
        const current = await this.store.snapshot(this.baseline.publication);
        await this.durable.undo(this.persistentOperation);
        const after = await this.store.snapshot(this.baseline.publication);
        this.baseline = copy(after);
        this.persistentOperation = undefined;
        this.plan = undefined;
        return current.tags
          .filter((t) => !after.tags.some((a) => a.tag === t.tag))
          .map((t) => t.tag);
      }
      const undo = this.undoState;
      if (!undo) throw new Error("No tag application is available to undo.");
      await this.store.transaction(async () => {
        const current = await this.store.snapshot(undo.after.publication);
        if (current.revision !== undo.after.revision)
          throw new Error("Undo refused: this item changed after application.");
        await this.store.change(current.publication, [], undo.added);
        this.verify(
          undo.before,
          await this.store.snapshot(current.publication),
          undo.before.tags,
        );
      });
      this.verify(
        undo.before,
        await this.store.snapshot(undo.after.publication),
        undo.before.tags,
      );
      this.baseline = copy(await this.store.snapshot(undo.after.publication));
      this.undoState = undefined;
      this.plan = undefined;
      return Object.freeze([...undo.added]);
    });
  }
}
export function formatApplication(receipt: ApplicationReceipt): string {
  return [
    `Tags actually added: ${receipt.added.length ? sortedLabels(receipt.added).join("; ") : "None"}`,
    `Accepted tags already present: ${receipt.alreadyPresent.length ? sortedLabels(receipt.alreadyPresent).join("; ") : "None"}`,
    `Number of tags added: ${receipt.count}`,
    `Unresolved terms not applied: ${receipt.unresolved.length ? sortedLabels(receipt.unresolved).join("; ") : "None"}`,
  ].join("\n");
}
