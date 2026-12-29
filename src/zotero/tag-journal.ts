import { contentFingerprint } from "../vocabulary/fingerprint.ts";
import type { Publication } from "../pdf/extraction.ts";
import type {
  Ownership,
  TagJournal,
  TagOperation,
  TagRecord,
} from "../application/operations.ts";
import {
  validateTags,
  OwnershipConflictError,
} from "../application/operations.ts";
import type { SemanticFiles } from "./semantic.ts";
import { safeJSON } from "../batch-reports.ts";

/** Profile-local operation records, using the same atomic temporary-path pattern
 * as Phase 6A. No Zotero database tables are written by this journal. */
export function nativeTagJournal(
  profile: string,
  files: SemanticFiles,
): TagJournal {
  const base = profile + "/history-auto-tagger-tags-",
    index = base + "index-v1.json";
  let writes = Promise.resolve();
  const id = (value: string) => {
    if (!/^[a-zA-Z0-9-]+$/u.test(value))
      throw new Error("Invalid tag operation ID.");
    return value;
  };
  const publication = (p: Publication) => {
    if (
      !p ||
      !Number.isSafeInteger(p.libraryID) ||
      p.libraryID < 1 ||
      !/^[a-zA-Z0-9]+$/u.test(p.key)
    )
      throw new Error("Invalid tag publication identity.");
    return `${p.libraryID}-${p.key}`;
  };
  const operationPath = (value: string) => base + id(value) + ".json";
  const recordPath = (value: string, ordinal: number) => {
    if (!Number.isSafeInteger(ordinal) || ordinal < 0)
      throw new Error("Invalid publication ordinal.");
    return base + id(value) + `-publication-${ordinal}.json`;
  };
  const enqueue = (action: () => Promise<void>) => {
    const result = writes.catch(() => {}).then(action);
    writes = result;
    return result;
  };
  async function atomic(path: string, value: unknown) {
    const json = safeJSON(value),
      snapshot = JSON.parse(json);
    await files.writeJSON(path, snapshot, { tmpPath: path + ".tmp" });
    if (safeJSON(await files.readJSON(path)) !== json)
      throw new Error(
        "Tag recovery snapshot verification failed. No destructive operation may proceed.",
      );
  }
  const withChecksum = <T extends object>(value: T) => ({
    ...value,
    checksum: contentFingerprint(value),
  });
  function checked<T>(value: unknown): T {
    if (!value || typeof value !== "object")
      throw new Error("Tag recovery record is unreadable.");
    const { checksum, ...record } = value as Record<string, unknown>;
    if (typeof checksum !== "string" || contentFingerprint(record) !== checksum)
      throw new Error(
        "Tag recovery record checksum mismatch; original file preserved.",
      );
    return record as T;
  }
  async function ids(): Promise<string[]> {
    if (!(await files.exists(index))) return [];
    const values = await files.readJSON(index);
    if (
      !Array.isArray(values) ||
      !values.every((v) => typeof v === "string" && id(v))
    )
      throw new Error(
        "Tag operation index is unreadable; original files were preserved.",
      );
    return values;
  }
  async function operation(value: string) {
    const result = checked<TagOperation>(
      await files.readJSON(operationPath(value)),
    );
    if (
      !result ||
      result.version !== 1 ||
      result.id !== value ||
      !Array.isArray(result.targets) ||
      !result.counts ||
      !Array.isArray(result.exclusions)
    )
      throw new Error(
        "Tag operation record is incomplete; original files were preserved.",
      );
    result.targets.forEach(publication);
    return result;
  }
  return {
    async list() {
      await writes.catch(() => {});
      const result: TagOperation[] = [];
      for (const value of await ids()) {
        try {
          result.push(await operation(value));
        } catch {
          /* Isolate corrupt headers; other recovery snapshots remain accessible. */
        }
      }
      return result.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },
    async operation(value) {
      await writes.catch(() => {});
      return operation(value);
    },
    saveOperation(value) {
      const snapshot = JSON.parse(safeJSON(value)) as TagOperation;
      return enqueue(async () => {
        snapshot.targets.forEach(publication);
        await atomic(operationPath(snapshot.id), withChecksum(snapshot));
        const values = await ids();
        if (!values.includes(snapshot.id))
          await atomic(index, [...values, snapshot.id]);
      });
    },
    async record(value, ordinal) {
      await writes.catch(() => {});
      const record = checked<TagRecord>(
        await files.readJSON(recordPath(value, ordinal)),
      );
      if (
        !record ||
        record.version !== 1 ||
        !record.before ||
        !record.target ||
        !Array.isArray(record.ownedBefore) ||
        !Array.isArray(record.ownedAfter) ||
        !["pending", "committed", "conflict", "ambiguous"].includes(
          record.status,
        )
      )
        throw new Error(
          "Publication recovery snapshot is unreadable. No tag changes are allowed.",
        );
      publication(record.target.publication);
      validateTags(record.before.tags);
      validateTags(record.after);
      return record;
    },
    saveRecord(value, ordinal, record) {
      const snapshot = JSON.parse(safeJSON(record));
      return enqueue(() =>
        atomic(recordPath(value, ordinal), withChecksum(snapshot)),
      );
    },
    async ownership(p) {
      await writes.catch(() => {});
      const path = base + "owner-" + publication(p) + ".json";
      if (!(await files.exists(path))) return undefined;
      const owner = checked<Ownership>(await files.readJSON(path));
      if (
        !owner ||
        owner.publication.libraryID !== p.libraryID ||
        owner.publication.key !== p.key ||
        !Array.isArray(owner.tags) ||
        !owner.applications
      )
        throw new Error(
          "Ownership record is unreadable. No generated-tag ownership may be assumed.",
        );
      return owner;
    },
    saveOwnership(owner, expected) {
      const snapshot = JSON.parse(safeJSON(owner));
      const previous =
        expected === undefined ? undefined : contentFingerprint(expected);
      return enqueue(async () => {
        const path = base + "owner-" + publication(owner.publication) + ".json";
        const actual = (await files.exists(path))
          ? checked<Ownership>(await files.readJSON(path))
          : null;
        if (previous !== undefined && contentFingerprint(actual) !== previous)
          throw new OwnershipConflictError(
            "Ownership changed during checkpointing; original recovery records preserved.",
          );
        await atomic(path, withChecksum(snapshot));
      });
    },
  };
}
