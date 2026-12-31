import { contentFingerprint } from "../vocabulary/fingerprint.ts";
import type { Publication } from "../pdf/extraction.ts";
import { tagKey, type NativeTag } from "./service.ts";

export class OwnershipConflictError extends Error {}

export type TagMode =
  | "add"
  | "replace"
  | "remove_generated"
  | "clear_selected"
  | "clear_library"
  | "undo"
  | "restore";
export type OperationState =
  | "preparing"
  | "ready"
  | "running"
  | "interrupted"
  | "completed"
  | "completed_with_conflicts"
  | "cancelled";
export type ApplicationState =
  | "Not applied"
  | "Applied"
  | "Partially applied"
  | "Replaced"
  | "Undone or removed";
export interface TagTerm extends NativeTag {
  termID?: string;
  vocabulary?: string;
}
export interface TagTarget {
  publication: Publication;
  accepted?: TagTerm[];
  classificationID?: string;
  /** Replacement scope for consolidation; absent retains Phase 6B behavior. */
  replaceClassificationIDs?: string[];
  comparison?: {
    id: string;
    strategy: string;
    sources: string[];
    terms: Record<string, string[]>;
  };
  expectedVocabulary?: string;
  expectedSource?: string;
  expectedSources?: import("../history/batch-selection.ts").SourceSnapshot;
}
export interface TagLibrary {
  id: number;
  name: string;
  type: string;
  groupID?: number;
}
export interface ManagedSnapshot {
  publication: Publication;
  tags: NativeTag[];
  stamp: string;
  source: string;
  category: string;
}
export interface TagAPI {
  validateTarget?(target: TagTarget): Promise<void>;
  snapshot(publication: Publication): Promise<ManagedSnapshot>;
  transaction<T>(action: () => Promise<T>): Promise<T>;
  setTags(publication: Publication, tags: NativeTag[]): Promise<void>;
  libraries(): TagLibrary[];
  publications(libraryID: number): Promise<Publication[]>;
}
export interface OwnedTag extends TagTerm {
  operationID: string;
  classificationID?: string;
  lastOperation: string;
}
export interface Ownership {
  publication: Publication;
  stamp: string;
  operationID: string;
  timestamp: string;
  invalidated?: boolean;
  observed?: NativeTag[];
  touched?: Record<string, string>;
  tags: OwnedTag[];
  applications: Record<string, { accepted: string[]; state: ApplicationState }>;
}
export interface TagRecord {
  previousOperationID?: string;
  ownershipFingerprint?: string;
  version: 1;
  target: TagTarget;
  before: ManagedSnapshot;
  after: NativeTag[];
  ownedBefore: OwnedTag[];
  ownedAfter: OwnedTag[];
  added: NativeTag[];
  removed: NativeTag[];
  retained: NativeTag[];
  conflicts: string[];
  status: "pending" | "committed" | "conflict" | "ambiguous";
  afterStamp?: string;
  committedAt?: string;
}
export interface TagOperation {
  version: 1;
  id: string;
  mode: TagMode;
  state: OperationState;
  createdAt: string;
  completedAt?: string;
  library?: TagLibrary;
  exclusions: string[];
  targets: Publication[];
  verified: boolean;
  undoOf?: string;
  counts: {
    publications: number;
    add: number;
    remove: number;
    preserve: number;
    conflicts: number;
    committed: number;
    actualAdd?: number;
    actualRemove?: number;
    categories: Record<string, number>;
  };
}
export interface TagJournal {
  list(): Promise<TagOperation[]>;
  operation(id: string): Promise<TagOperation>;
  saveOperation(operation: TagOperation): Promise<void>;
  record(id: string, ordinal: number): Promise<TagRecord>;
  saveRecord(id: string, ordinal: number, record: TagRecord): Promise<void>;
  ownership(publication: Publication): Promise<Ownership | undefined>;
  saveOwnership(value: Ownership, expected?: Ownership | null): Promise<void>;
}
const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const identity = (p: Publication) => `${p.libraryID}:${p.key}`;
const sameTag = (a: NativeTag, b: NativeTag) =>
  a.tag === b.tag && a.type === b.type;
const names = (tags: NativeTag[]) => new Set(tags.map((t) => t.tag));
export function validateTags(value: unknown): NativeTag[] {
  if (!Array.isArray(value) || value.length > 10000)
    throw new Error("Invalid tag snapshot.");
  const seen = new Set<string>();
  return value.map((t) => {
    if (
      !t ||
      typeof t.tag !== "string" ||
      !t.tag ||
      t.tag.length > 4096 ||
      ![0, 1].includes(t.type) ||
      seen.has(t.tag)
    )
      throw new Error("Invalid or duplicate snapshot tag.");
    seen.add(t.tag);
    return { tag: t.tag, type: t.type };
  });
}
/** One journal, one worker, bounded one-publication native transactions. The
 * intent/result files and Zotero transaction are deliberately separate commits. */
export class TagManager {
  private static worker?: TagManager;
  current?: { id: string; done: number; total: number; cancel: boolean };
  private readonly listeners = new Set<() => void>();
  private readonly applicationCache = new Map<
    string,
    Ownership["applications"]
  >();
  lastChanged?: Publication;
  changeVersion = 0;
  cachedState(
    libraryID: number,
    key: string,
    classificationID: string,
  ): ApplicationState | undefined {
    const value = this.applicationCache.get(`${libraryID}:${key}`);
    return value
      ? (value[classificationID]?.state ?? "Not applied")
      : undefined;
  }
  async preload(publications: Publication[]) {
    const seen = new Set<string>();
    for (const p of publications) {
      if (seen.has(identity(p))) continue;
      seen.add(identity(p));
      const owner = await this.journal.ownership(p).catch(() => undefined);
      this.applicationCache.set(identity(p), copy(owner?.applications ?? {}));
    }
  }
  private applicationChanged(owner: Ownership) {
    this.applicationCache.set(
      identity(owner.publication),
      copy(owner.applications),
    );
    this.lastChanged = owner.publication;
    this.changeVersion++;
  }
  constructor(
    readonly api: TagAPI,
    readonly journal: TagJournal,
  ) {}
  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
  private changed() {
    this.listeners.forEach((f) => f());
  }
  get busy() {
    return !!TagManager.worker;
  }
  cancel() {
    if (this.current) this.current.cancel = true;
  }
  private async exclusive<T>(action: () => Promise<T>) {
    if (TagManager.worker)
      throw new Error(
        "Another tag-changing operation is active. Wait or cancel it at the next publication boundary.",
      );
    TagManager.worker = this;
    try {
      return await action();
    } finally {
      this.current = undefined;
      TagManager.worker = undefined;
      this.changed();
    }
  }
  private header(
    mode: TagMode,
    targets: Publication[],
    options: {
      library?: TagLibrary;
      exclusions?: string[];
      undoOf?: string;
    } = {},
  ): TagOperation {
    if (new Set(targets.map(identity)).size !== targets.length)
      throw new Error("Duplicate publications in tag operation.");
    if (!targets.length)
      throw new Error("No eligible publications/items selected.");
    return {
      version: 1,
      id: `tags-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      mode,
      state: "preparing",
      createdAt: new Date().toISOString(),
      exclusions: [...new Set(options.exclusions ?? [])],
      targets: copy(targets),
      library: options.library,
      undoOf: options.undoOf,
      verified: false,
      counts: {
        publications: targets.length,
        add: 0,
        remove: 0,
        preserve: 0,
        conflicts: 0,
        committed: 0,
        categories: {},
      },
    };
  }
  private async owner(
    snapshot: ManagedSnapshot,
  ): Promise<Ownership | undefined> {
    const owner = await this.journal.ownership(snapshot.publication);
    return owner && !owner.invalidated && owner.stamp === snapshot.stamp
      ? owner
      : undefined;
  }
  private plan(
    op: TagOperation,
    target: TagTarget,
    before: ManagedSnapshot,
    owner?: Ownership,
  ): TagRecord {
    const accepted = target.accepted ?? [],
      wanted = names(accepted),
      excluded = new Set(op.exclusions);
    const ownedBefore = owner?.tags ?? [];
    const removable = new Set(
      ownedBefore
        .filter(
          (t) =>
            before.tags.some((v) => sameTag(t, v)) &&
            (!target.replaceClassificationIDs ||
              (!!t.classificationID &&
                target.replaceClassificationIDs.includes(t.classificationID))),
        )
        .map((t) => t.tag),
    );
    const removed = before.tags.filter(
      (t) =>
        !excluded.has(t.tag) &&
        (op.mode === "clear_selected" ||
          op.mode === "clear_library" ||
          ((op.mode === "replace" || op.mode === "remove_generated") &&
            removable.has(t.tag) &&
            (op.mode === "remove_generated" || !wanted.has(t.tag)))),
    );
    const remaining = before.tags.filter(
      (t) => !removed.some((v) => v.tag === t.tag),
    );
    const added = ["add", "replace", "restore"].includes(op.mode)
      ? accepted
          .filter((t) => !before.tags.some((v) => v.tag === t.tag))
          .map((t) => ({ tag: t.tag, type: t.type }))
      : [];
    const after = [...remaining, ...added];
    const ownedAfter = ownedBefore
      .filter((t) => after.some((v) => sameTag(t, v)))
      .map((t) =>
        wanted.has(t.tag)
          ? {
              ...t,
              lastOperation: op.id,
              classificationID:
                target.replaceClassificationIDs &&
                t.classificationID &&
                target.replaceClassificationIDs.includes(t.classificationID)
                  ? target.classificationID
                  : t.classificationID,
            }
          : t,
      );
    if (op.mode !== "restore")
      for (const tag of added) {
        const term = accepted.find((t) => t.tag === tag.tag)!;
        ownedAfter.push({
          ...term,
          operationID: op.id,
          lastOperation: op.id,
          classificationID: target.classificationID,
        });
      }
    const conflicts: string[] = [];
    if (target.expectedSource && target.expectedSource !== before.source)
      conflicts.push(
        "Stale classification: publication metadata changed. Reclassify before applying.",
      );
    return {
      version: 1,
      target: copy(target),
      before: copy(before),
      after,
      ownedBefore: copy(ownedBefore),
      ownedAfter,
      added,
      removed,
      retained: remaining,
      conflicts,
      status: conflicts.length ? "conflict" : "pending",
    };
  }
  private count(op: TagOperation, record: TagRecord) {
    op.counts.add += record.added.length;
    op.counts.remove += record.removed.length;
    op.counts.preserve += record.retained.length;
    op.counts.conflicts += record.conflicts.length ? 1 : 0;
    op.counts.categories[record.before.category] =
      (op.counts.categories[record.before.category] ?? 0) + 1;
  }
  async prepare(
    mode: Exclude<TagMode, "undo" | "restore">,
    targets: TagTarget[],
    options: { library?: TagLibrary; exclusions?: string[] } = {},
    guard?: () => Promise<void>,
  ) {
    return this.exclusive(async () => {
      const op = this.header(
        mode,
        targets.map((t) => t.publication),
        options,
      );
      if (
        mode === "clear_library" &&
        (!op.library ||
          targets.some((t) => t.publication.libraryID !== op.library!.id))
      )
        throw new Error(
          "Explicit library selection and exact library scope are required.",
        );
      await this.journal.saveOperation(op);
      this.current = {
        id: op.id,
        done: 0,
        total: targets.length,
        cancel: false,
      };
      for (let i = 0; i < targets.length; i++) {
        if (this.current.cancel)
          throw new Error(
            "Snapshot preparation cancelled. No tags were changed.",
          );
        const target = targets[i]!,
          before = await this.api.snapshot(target.publication);
        if (mode !== "clear_library" && before.category !== "publication")
          throw new Error(
            "Selected-publication operations exclude attachments, notes and annotations.",
          );
        const prior = await this.journal.ownership(before.publication),
          owner = await this.owner(before);
        const record = this.plan(op, target, before, owner);
        record.previousOperationID = prior?.operationID;
        record.ownershipFingerprint = contentFingerprint(prior ?? null);
        try {
          await this.api.validateTarget?.(target);
        } catch {
          record.status = "conflict";
          record.conflicts.push(
            "Classification source attachments changed or cannot be verified. Reclassify before applying.",
          );
        }
        if (
          prior?.tags.length &&
          !owner &&
          ["replace", "remove_generated"].includes(mode)
        )
          record.conflicts.push(
            "Ownership continuity is uncertain after intervening edits. Unverified tags are preserved.",
          );
        this.count(op, record);
        await this.journal.saveRecord(op.id, i, record);
        this.current.done++;
        this.changed();
        if (i % 25 === 24)
          await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
      await guard?.();
      await this.verify(op);
      this.changed();
      return op;
    });
  }
  private async verify(op: TagOperation) {
    for (let i = 0; i < op.targets.length; i++) {
      const record = await this.journal.record(op.id, i);
      if (
        identity(record.target.publication) !== identity(op.targets[i]!) ||
        tagKey(validateTags(record.before.tags)) !== tagKey(record.before.tags)
      )
        throw new Error(
          "Recovery snapshot verification failed; no tags may be changed.",
        );
      validateTags(record.after);
    }
    op.verified = true;
    op.state = "ready";
    await this.journal.saveOperation(op);
    const saved = await this.journal.operation(op.id);
    if (!saved.verified || saved.state !== "ready")
      throw new Error("Recovery snapshot could not be verified.");
  }
  async exclusions(id: string, exclusions: string[]) {
    return this.exclusive(async () => {
      const op = await this.journal.operation(id);
      if (
        op.state !== "ready" ||
        !["clear_selected", "clear_library"].includes(op.mode)
      )
        throw new Error("Exclusions can only change before clearing starts.");
      op.verified = false;
      op.state = "preparing";
      op.exclusions = [...new Set(exclusions)];
      op.counts = {
        publications: op.targets.length,
        add: 0,
        remove: 0,
        preserve: 0,
        conflicts: 0,
        committed: 0,
        categories: {},
      };
      await this.journal.saveOperation(op);
      for (let i = 0; i < op.targets.length; i++) {
        const old = await this.journal.record(op.id, i);
        const record = this.plan(op, old.target, old.before, {
          tags: old.ownedBefore,
        } as Ownership);
        record.previousOperationID = old.previousOperationID;
        record.ownershipFingerprint = old.ownershipFingerprint;
        await this.journal.saveRecord(id, i, record);
        this.count(op, record);
      }
      await this.verify(op);
      this.changed();
      return op;
    });
  }
  /** No startup writes to Zotero and no automatic destructive continuation. */
  async recover() {
    for (const op of await this.journal.list())
      if (op.state === "running" || op.state === "preparing") {
        op.state = "interrupted";
        await this.journal.saveOperation(op);
      }
  }
  private async commitOwnership(
    op: TagOperation,
    record: TagRecord,
    actual: ManagedSnapshot,
    ordinal: number,
  ) {
    const previous = await this.journal.ownership(actual.publication);
    if (previous?.operationID === op.id) {
      this.applicationChanged(previous);
      return;
    }
    if (
      previous &&
      previous.operationID !== record.previousOperationID &&
      previous.operationID !== op.id
    )
      return;
    if (
      record.ownershipFingerprint &&
      contentFingerprint(previous ?? null) !== record.ownershipFingerprint
    ) {
      record.status = "ambiguous";
      record.conflicts.push(
        "Tag provenance changed after the native commit. New ownership was withheld; later edits were preserved.",
      );
      await this.journal.saveRecord(op.id, ordinal, record);
      return;
    }
    const applications = copy(previous?.applications ?? {}),
      present = names(actual.tags);
    for (const [id, application] of Object.entries(applications)) {
      const count = application.accepted.filter((t) => present.has(t)).length;
      if (count !== application.accepted.length)
        application.state = count
          ? "Partially applied"
          : op.mode === "replace"
            ? "Replaced"
            : "Undone or removed";
      if (
        id === record.target.classificationID &&
        ["add", "replace"].includes(op.mode)
      )
        application.state =
          count === application.accepted.length
            ? "Applied"
            : count
              ? "Partially applied"
              : "Not applied";
    }
    if (
      record.target.classificationID &&
      record.target.accepted &&
      ["add", "replace"].includes(op.mode)
    ) {
      const accepted = [...names(record.target.accepted)],
        count = accepted.filter((t) => present.has(t)).length;
      applications[record.target.classificationID] = {
        accepted,
        state:
          count === accepted.length
            ? "Applied"
            : count
              ? "Partially applied"
              : "Not applied",
      };
    }
    // An ambiguous post-crash addition cannot establish exclusive ownership.
    const owned = record.status === "ambiguous" ? [] : record.ownedAfter;
    const touched = { ...previous?.touched };
    for (const tag of [
      ...record.added,
      ...record.removed,
      ...(record.target.accepted ?? []),
    ])
      touched[tag.tag] = op.id;
    const ownership: Ownership = {
      observed: copy(actual.tags),
      touched,
      publication: actual.publication,
      stamp: actual.stamp,
      operationID: op.id,
      timestamp: op.createdAt,
      tags: copy(owned),
      applications,
    };
    try {
      await this.journal.saveOwnership(ownership, previous ?? null);
    } catch (error) {
      if (!(error instanceof OwnershipConflictError)) throw error;
      record.status = "ambiguous";
      record.conflicts.push(
        "Ownership changed during checkpointing. No new ownership was assumed; inspect this operation before undo.",
      );
      await this.journal.saveRecord(op.id, ordinal, record);
      return;
    }
    this.applicationChanged(ownership);
  }
  async execute(id: string, guard?: () => Promise<void>) {
    return this.exclusive(async () => {
      const op = await this.journal.operation(id);
      if (
        !op.verified ||
        !["ready", "interrupted", "cancelled"].includes(op.state)
      )
        throw new Error(
          "A verified recovery snapshot and resumable operation are required.",
        );
      // Verify every intent is readable before modifying even one publication.
      if (
        op.library &&
        !this.api
          .libraries()
          .some(
            (l) =>
              l.id === op.library!.id &&
              l.type === op.library!.type &&
              l.groupID === op.library!.groupID,
          )
      )
        throw new Error(
          "Original library is no longer available and writable.",
        );
      for (let i = 0; i < op.targets.length; i++) {
        const record = await this.journal.record(id, i);
        if (
          identity(record.target.publication) !== identity(op.targets[i]!) ||
          identity(record.before.publication) !==
            identity(record.target.publication) ||
          (op.mode === "clear_library" &&
            record.target.publication.libraryID !== op.library?.id)
        )
          throw new Error("Recovery snapshot scope mismatch. No tags changed.");
      }
      this.current = { id, done: 0, total: op.targets.length, cancel: false };
      op.state = "running";
      await this.journal.saveOperation(op);
      let conflicts = 0,
        committed = 0,
        actualAdd = 0,
        actualRemove = 0;
      try {
        for (let i = 0; i < op.targets.length; i++) {
          if (this.current.cancel) break;
          const record = await this.journal.record(id, i);
          if (record.status === "conflict") {
            conflicts++;
            this.current.done++;
            continue;
          }
          let actual: ManagedSnapshot | undefined;
          await this.api.transaction(async () => {
            const now = await this.api.snapshot(record.target.publication);
            if (
              record.status === "committed" ||
              record.status === "ambiguous"
            ) {
              if (
                record.afterStamp &&
                now.stamp !== record.afterStamp &&
                !record.conflicts.includes(
                  "Later tag edits preserved during recovery.",
                )
              )
                record.conflicts.push(
                  "Later tag edits preserved during recovery.",
                );
              actual = now;
              return;
            }
            if (now.stamp !== record.before.stamp) {
              if (
                tagKey(now.tags) === tagKey(record.after) &&
                now.source === record.before.source
              ) {
                record.status = "ambiguous";
                record.conflicts.push(
                  "Tags match the intended result after an interruption; new ownership is unproven. Undo preserves uncertain additions.",
                );
              } else {
                record.status = "conflict";
                record.conflicts.push(
                  "Publication tags or metadata changed after preview. No changes were made.",
                );
              }
              actual = now;
              return;
            }
            if (
              record.ownershipFingerprint &&
              contentFingerprint(
                (await this.journal.ownership(record.target.publication)) ??
                  null,
              ) !== record.ownershipFingerprint
            ) {
              record.status = "conflict";
              record.conflicts.push(
                "Tag provenance changed after preview. No tags were changed; create a fresh preview.",
              );
              actual = now;
              return;
            }
            try {
              await this.api.validateTarget?.(record.target);
            } catch {
              record.status = "conflict";
              record.conflicts.push(
                "Classification source attachments changed after preview; no changes were made.",
              );
              actual = now;
              return;
            }
            await guard?.();
            if (tagKey(now.tags) !== tagKey(record.after))
              await this.api.setTags(now.publication, record.after);
            actual = await this.api.snapshot(now.publication);
            if (
              tagKey(actual.tags) !== tagKey(record.after) ||
              actual.source !== record.before.source
            )
              throw new Error("Native tag persistence verification failed.");
            record.status = "committed";
            record.afterStamp = actual.stamp;
            record.committedAt = new Date().toISOString();
          });
          await this.journal.saveRecord(id, i, record);
          if ((record as TagRecord).status !== "conflict" && actual) {
            // Do not replace a newer ownership checkpoint when resuming old work.
            if (
              (record.status === "ambiguous" &&
                actual.source === record.before.source) ||
              actual.stamp === record.afterStamp
            )
              await this.commitOwnership(op, record, actual, i);
            committed++;
          }
          if (record.status === "committed") {
            actualAdd += record.added.length;
            actualRemove += record.removed.length;
          }
          if (record.conflicts.length) conflicts++;
          this.current.done++;
          this.changed();
          // Yield between native transactions; keep regular notifications/sync enabled.
          if (i % 25 === 24)
            await new Promise<void>((resolve) => setTimeout(resolve, 0));
        }
        op.counts.actualAdd = actualAdd;
        op.counts.actualRemove = actualRemove;
        op.counts.committed = committed;
        op.counts.conflicts = conflicts;
        op.state = this.current.cancel
          ? "cancelled"
          : conflicts
            ? "completed_with_conflicts"
            : "completed";
        op.completedAt = new Date().toISOString();
        await this.journal.saveOperation(op);
        return op;
      } catch (error) {
        op.state = "interrupted";
        await this.journal.saveOperation(op).catch(() => {});
        throw error;
      }
    });
  }
  async undo(id: string) {
    return this.exclusive(async () => {
      const original = await this.journal.operation(id);
      const op = this.header("undo", original.targets, {
        undoOf: id,
        library: original.library,
      });
      await this.journal.saveOperation(op);
      for (let i = 0; i < original.targets.length; i++) {
        const old = await this.journal.record(id, i);
        let before: ManagedSnapshot;
        try {
          before = await this.api.snapshot(old.target.publication);
        } catch {
          const record: TagRecord = {
            ...old,
            target: { publication: old.target.publication },
            after: old.before.tags,
            added: [],
            removed: [],
            retained: old.before.tags,
            ownedAfter: [],
            conflicts: [
              "Item missing or read-only; this portion cannot be undone.",
            ],
            status: "conflict",
          };
          this.count(op, record);
          await this.journal.saveRecord(op.id, i, record);
          continue;
        }
        const rawOwner = await this.journal.ownership(before.publication),
          owner = await this.owner(before);
        const after = copy(before.tags),
          conflicts: string[] = [];
        const ownedBefore = copy(owner?.tags ?? []),
          ownedAfter = copy(ownedBefore);
        // Pending intent can include a native commit whose journal checkpoint was lost.
        const happened =
          ["committed", "ambiguous"].includes(old.status) ||
          (old.status === "pending" &&
            tagKey(before.tags) === tagKey(old.after) &&
            before.stamp !== old.before.stamp);
        if (happened) {
          for (const added of old.added) {
            const current = after.find((t) => t.tag === added.tag),
              proof = ownedBefore.find(
                (t) => sameTag(t, added) && t.lastOperation === original.id,
              );
            if (!current) continue;
            if (
              old.status === "committed" &&
              proof &&
              sameTag(current, added)
            ) {
              after.splice(after.indexOf(current), 1);
              const oi = ownedAfter.findIndex((t) => t.tag === added.tag);
              if (oi >= 0) ownedAfter.splice(oi, 1);
            } else
              conflicts.push(
                `Preserved ${added.tag}: ownership/type changed or post-crash addition is uncertain.`,
              );
          }
          for (const removed of old.removed) {
            if (
              rawOwner?.touched?.[removed.tag] &&
              (rawOwner.touched[removed.tag] === "external-edit" ||
                (rawOwner.operationID !== old.previousOperationID &&
                  rawOwner.touched[removed.tag] !== original.id))
            ) {
              conflicts.push(`Preserved later operation on ${removed.tag}.`);
              continue;
            }
            if (after.some((t) => t.tag === removed.tag)) {
              conflicts.push(
                `Preserved current ${removed.tag}: it was recreated after removal.`,
              );
              continue;
            }
            after.push(copy(removed));
            const owned = old.ownedBefore.find((t) => sameTag(t, removed));
            if (owned) ownedAfter.push({ ...owned, lastOperation: op.id });
          }
          for (const owned of ownedAfter)
            if (
              owned.lastOperation === original.id &&
              !old.added.some((t) => t.tag === owned.tag)
            ) {
              const prior = old.ownedBefore.find((t) => t.tag === owned.tag);
              if (prior) Object.assign(owned, prior);
            }
        }
        const record: TagRecord = {
          version: 1,
          previousOperationID: rawOwner?.operationID,
          ownershipFingerprint: contentFingerprint(rawOwner ?? null),
          target: {
            publication: before.publication,
            classificationID: old.target.classificationID,
          },
          before,
          after,
          ownedBefore,
          ownedAfter,
          added: after.filter((t) => !before.tags.some((v) => sameTag(t, v))),
          removed: before.tags.filter((t) => !after.some((v) => sameTag(t, v))),
          retained: before.tags.filter((t) => after.some((v) => sameTag(t, v))),
          conflicts,
          status: "pending",
        };
        this.count(op, record);
        await this.journal.saveRecord(op.id, i, record);
      }
      await this.verify(op);
      this.changed();
      return op;
    });
  }
  private readonly externalWrites = new Map<string, Promise<void>>();
  externalChanged(publication: Publication, changedTags?: string[]) {
    const key = identity(publication),
      previous = this.externalWrites.get(key) ?? Promise.resolve();
    const result = previous
      .catch(() => {})
      .then(() => this.reconcileExternal(publication, changedTags));
    this.externalWrites.set(key, result);
    void result
      .finally(() => {
        if (this.externalWrites.get(key) === result)
          this.externalWrites.delete(key);
      })
      .catch(() => {});
    return result;
  }
  private async reconcileExternal(
    publication: Publication,
    notified?: string[],
  ) {
    const owner = await this.journal.ownership(publication);
    if (!owner) return;
    const expected = copy(owner);
    const actual = await this.api.snapshot(publication),
      previous = owner.observed ?? [],
      changed = new Set(notified ?? []);
    for (const tag of [...previous, ...actual.tags])
      if (
        !previous.some((t) => sameTag(t, tag)) ||
        !actual.tags.some((t) => sameTag(t, tag))
      )
        changed.add(tag.tag);
    // Native item-tag notifications identify even a remove/re-add of the same
    // name/type. Unrelated reading-status edits preserve other ownership proofs.
    owner.invalidated =
      notified === undefined && !changed.size && owner.stamp !== actual.stamp;
    owner.tags = owner.tags.filter(
      (t) => !changed.has(t.tag) && actual.tags.some((v) => sameTag(t, v)),
    );
    owner.touched = { ...owner.touched };
    for (const tag of changed) owner.touched[tag] = "external-edit";
    owner.observed = copy(actual.tags);
    owner.stamp = actual.stamp;
    const present = names(actual.tags);
    for (const value of Object.values(owner.applications)) {
      const count = value.accepted.filter((t) => present.has(t)).length;
      value.state =
        count === value.accepted.length
          ? "Applied"
          : count
            ? "Partially applied"
            : value.state === "Replaced"
              ? "Replaced"
              : "Undone or removed";
    }
    await this.journal.saveOwnership(owner, expected);
    this.applicationChanged(owner);
    this.changed();
  }

  async *exportSnapshot(
    id: string,
    libraryID?: number,
  ): AsyncGenerator<string> {
    const op = await this.journal.operation(id);
    yield JSON.stringify({
      format: "history-auto-tagger-tags",
      version: 1,
      library:
        op.library ?? this.api.libraries().find((l) => l.id === libraryID),
      createdAt: op.createdAt,
    }).slice(0, -1) + ',"publications":[';
    let emitted = 0;
    for (let i = 0; i < op.targets.length; i++) {
      const record = await this.journal.record(id, i);
      if (
        libraryID !== undefined &&
        record.before.publication.libraryID !== libraryID
      )
        continue;
      yield (emitted++ ? "," : "") +
        JSON.stringify({
          publication: record.before.publication,
          tags: record.before.tags,
        });
    }
    yield "]}";
  }
  async restore(snapshot: unknown, libraryID: number) {
    return this.exclusive(async () => {
      const value = snapshot as {
        format?: string;
        version?: number;
        library?: TagLibrary;
        publications?: { publication: Publication; tags: NativeTag[] }[];
      };
      const library = this.api.libraries().find((l) => l.id === libraryID);
      if (
        value?.format !== "history-auto-tagger-tags" ||
        value.version !== 1 ||
        !Array.isArray(value.publications) ||
        value.publications.length > 100000 ||
        !library
      )
        throw new Error("Invalid portable tag snapshot or target library.");
      if (
        value.library &&
        (value.library.id !== library.id ||
          value.library.type !== library.type ||
          value.library.groupID !== library.groupID)
      )
        throw new Error(
          "Snapshot belongs to a different library. Cross-library restoration is not permitted.",
        );
      if (value.publications.some((p) => p.publication.libraryID !== libraryID))
        throw new Error(
          "Snapshot contains another library; restore each original library separately.",
        );
      const op = this.header(
        "restore",
        value.publications.map((p) => p.publication),
        { library },
      );
      await this.journal.saveOperation(op);
      for (let i = 0; i < value.publications.length; i++) {
        const original = value.publications[i]!,
          tags = validateTags(original.tags),
          before = await this.api.snapshot(original.publication);
        const record = this.plan(
          op,
          { publication: original.publication, accepted: tags },
          before,
          await this.owner(before),
        );
        const priorOwner = await this.journal.ownership(before.publication);
        record.previousOperationID = priorOwner?.operationID;
        record.ownershipFingerprint = contentFingerprint(priorOwner ?? null);
        for (const tag of tags)
          if (before.tags.some((t) => t.tag === tag.tag && t.type !== tag.type))
            record.conflicts.push(
              `Current type for ${tag.tag} differs; preserved rather than overwritten.`,
            );
        this.count(op, record);
        await this.journal.saveRecord(op.id, i, record);
      }
      await this.verify(op);
      this.changed();
      return op;
    });
  }
  async applicationState(
    publication: Publication,
    classificationID: string,
  ): Promise<ApplicationState> {
    const owner = await this.journal.ownership(publication),
      state = owner?.applications[classificationID];
    if (!state) return "Not applied";
    const actual = await this.api.snapshot(publication),
      present = names(actual.tags),
      count = state.accepted.filter((t) => present.has(t)).length;
    return count === state.accepted.length
      ? "Applied"
      : count
        ? "Partially applied"
        : state.state === "Replaced"
          ? "Replaced"
          : "Undone or removed";
  }
}
