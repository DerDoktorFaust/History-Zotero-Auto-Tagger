import { sourceSnapshot } from "../history/batch-selection.ts";
import { historyFingerprint, metadataFingerprint } from "../history/records.ts";
import { tagKey, type NativeTag } from "../application/service.ts";
import type { TagManager } from "../application/operations.ts";
import type { BatchStorage, BatchEntry } from "../batch.ts";
import type { StatisticsSource } from "../statistics/service.ts";
import type { StatisticsScope } from "../statistics/types.ts";
import { publicationMetadata } from "./metadata.ts";
import type { AttachmentCandidate, Publication } from "../pdf/extraction.ts";

type Item = Parameters<typeof publicationMetadata>[0] & {
  dateModified: string;
  deleted?: boolean;
  isFeedItem?: boolean;
  getTags(): { tag: string; type?: number }[];
  loadDataType(type: string): Promise<void>;
};
interface Collection {
  id: number;
  libraryID: number;
  name: string;
  loadDataType(type: string): Promise<void>;
  getChildItems(asIDs: boolean, includeTrashed: boolean): number[];
}
export interface NativeStatisticsHost {
  Libraries: {
    getAll(): { libraryID: number; name: string; libraryType: string }[];
  };
  Collections?: { getAsync(id: number): Promise<Collection | undefined> };
  Items: {
    getAll(
      libraryID: number,
      top: boolean,
      deleted: boolean,
      ids: boolean,
    ): Promise<number[]>;
    getAsync(id: number): Promise<Item | undefined>;
  };
  ItemTypes: { getName(id: number): string };
  getMainWindow?(): {
    ZoteroPane?: {
      getSelectedLibraryIDs(): number[];
      getSelectedCollection?(): Collection | false;
      selectItems?(
        ids: number[],
        options: { inLibraryRoot: boolean },
      ): Promise<boolean>;
    };
  };
  Notifier?: {
    registerObserver(
      observer: { notify(event: string, type: string): void },
      types: string[],
      id: string,
    ): string;
    unregisterObserver(id: string): void;
  };
}
export function statisticsLibraries(host: NativeStatisticsHost) {
  return host.Libraries.getAll()
    .filter((l) => ["user", "group"].includes(l.libraryType))
    .map((l) => ({ libraryID: l.libraryID, libraryName: l.name }));
}
export function selectedStatisticsScope(
  host: NativeStatisticsHost,
  collection = false,
): StatisticsScope | undefined {
  const pane = host.getMainWindow?.()?.ZoteroPane,
    ids = pane?.getSelectedLibraryIDs();
  if (!ids || ids.length !== 1) return;
  const library = statisticsLibraries(host).find((l) => l.libraryID === ids[0]);
  if (!library) return;
  if (!collection) return library;
  const selected = pane?.getSelectedCollection?.();
  if (!selected || selected.libraryID !== library.libraryID) return;
  return {
    ...library,
    collectionID: selected.id,
    collectionName: selected.name,
  };
}
export async function selectStatisticsPublications(
  host: NativeStatisticsHost,
  scope: StatisticsScope,
  ids: number[],
  expectedKeys?: ReadonlyMap<number, string>,
) {
  if (!ids.length) throw new Error("No publications match this statistic.");
  const verified: number[] = [];
  // Revalidate stable scope at click time; moved/deleted/child items never leak in.
  let allowed: Set<number> | undefined;
  if (scope.collectionID) {
    const c = await host.Collections?.getAsync(scope.collectionID);
    if (!c || c.libraryID !== scope.libraryID)
      throw new Error("The selected collection is unavailable.");
    await c.loadDataType("childItems");
    allowed = new Set(c.getChildItems(true, false));
  }
  for (const id of new Set(ids)) {
    const item = await host.Items.getAsync(id);
    if (
      item &&
      item.libraryID === scope.libraryID &&
      !item.deleted &&
      !item.isFeedItem &&
      item.isRegularItem() &&
      (!expectedKeys || expectedKeys.get(id) === item.key) &&
      (!allowed || allowed.has(id))
    )
      verified.push(id);
    if (verified.length % 25 === 0)
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
  const pane = host.getMainWindow?.()?.ZoteroPane;
  if (!verified.length || !pane?.selectItems)
    throw new Error(
      "Native publication selection is unavailable; refresh statistics and use Zotero's library view.",
    );
  if (!(await pane.selectItems(verified, { inLibraryRoot: true })))
    throw new Error("Zotero could not select these publications.");
}
export function nativeStatisticsSource(
  host: NativeStatisticsHost,
  storage: BatchStorage,
  tags: TagManager | undefined,
  inspect: (p: Publication) => Promise<AttachmentCandidate[] | undefined>,
  configuration: () => string | undefined,
  busy: () => boolean,
): StatisticsSource {
  return {
    async comparisons(scope) {
      if (scope.collectionID) return [];
      return ((await storage.comparisons?.list()) ?? []).flatMap((c) => {
        const entry = c.statistics?.find(
          (s) => s.libraryID === scope.libraryID,
        );
        return entry
          ? [{ id: c.id, createdAt: c.createdAt, summary: entry.summary }]
          : [];
      });
    },
    configuration,
    busy,
    async references(scope) {
      if (
        !statisticsLibraries(host).some((l) => l.libraryID === scope.libraryID)
      )
        throw new Error("Choose one available personal or group library.");
      let ids: number[];
      if (scope.collectionID) {
        const c = await host.Collections?.getAsync(scope.collectionID);
        if (!c || c.libraryID !== scope.libraryID)
          throw new Error(
            "Collection is unavailable or belongs to another library.",
          );
        await c.loadDataType("childItems");
        ids = c.getChildItems(true, false);
      } else ids = await host.Items.getAll(scope.libraryID, true, false, true);
      const result: { id: number; libraryID: number; key: string }[] = [];
      let i = 0;
      for (const id of new Set(ids)) {
        const item = await host.Items.getAsync(id);
        if (
          item &&
          item.libraryID === scope.libraryID &&
          !item.deleted &&
          !item.isFeedItem &&
          item.isRegularItem()
        )
          result.push({ id, libraryID: item.libraryID, key: item.key });
        if (++i % 25 === 0) {
          if (busy())
            throw new Error("Refresh after active processing finishes.");
          await new Promise<void>((r) => setTimeout(r, 0));
        }
      }
      return result;
    },
    async publication(ref, verifySources) {
      const item = await host.Items.getAsync(ref.id);
      if (
        !item ||
        item.libraryID !== ref.libraryID ||
        item.key !== ref.key ||
        item.deleted ||
        !item.isRegularItem()
      )
        throw new Error("Publication changed during calculation.");
      const result: import("../statistics/types.ts").StatisticsPublication = {
        ...ref,
        ownershipAvailable: !!tags,
      };
      try {
        const m = await publicationMetadata(item, host);
        result.metadataFingerprint = metadataFingerprint(m);
      } catch {
        /* Explicit unknown freshness. */
      }
      result.dateModified = item.dateModified;
      try {
        await item.loadDataType("tags");
        result.tags = item
          .getTags()
          .map((t) => ({ tag: t.tag, type: t.type ?? 0 }));
      } catch {
        /* Counts unavailable. */
      }
      if (result.tags && result.metadataFingerprint)
        result.stamp = historyFingerprint([
          result.metadataFingerprint,
          item.dateModified,
          tagKey(result.tags as NativeTag[]),
        ]);
      if (tags) {
        try {
          result.ownership = await tags.journal.ownership({
            ...ref,
            title: "",
          });
        } catch {
          result.ownershipAvailable = false;
        }
      }
      if (verifySources) {
        try {
          const inventory = await inspect({ ...ref, title: "" });
          if (inventory) result.source = sourceSnapshot(inventory);
        } catch {
          /* Source freshness unavailable. */
        }
      }
      return result;
    },
    async *history(scope, references) {
      if (!storage.summaries) {
        yield { jobID: "unavailable", timestamp: "", unavailable: true };
        return;
      }
      const jobs = await storage.summaries();
      for (const job of jobs) {
        if (job.legacy) {
          yield { jobID: job.id, timestamp: job.timestamp, unavailable: true };
          continue;
        }
        const wanted = job.entries.filter(
          (e) =>
            e.libraryID === scope.libraryID &&
            (!scope.collectionID || references.get(e.id) === e.key),
        );
        if (!wanted.length) continue;
        const received = new Set<string>();
        try {
          if (!storage.statistics)
            throw new Error("Ordinary streaming history unavailable.");
          for await (const record of storage.statistics(job.id)) {
            const e = record.entry;
            if (
              e.libraryID !== scope.libraryID ||
              (scope.collectionID && references.get(e.id) !== e.key)
            )
              continue;
            received.add(e.key);
            yield {
              jobID: job.id,
              timestamp: job.timestamp,
              model: job.model,
              ...record,
            };
          }
        } catch {
          /* Preserve other jobs and identify every unavailable row below. */
        }
        for (const e of wanted)
          if (!received.has(e.key))
            yield {
              jobID: job.id,
              timestamp: job.timestamp,
              model: job.model,
              entry: { ...e, applied: e.applied } as BatchEntry,
              unavailable: true,
            };
      }
    },
    subscribe(changed) {
      const observer = host.Notifier?.registerObserver(
        {
          notify: (event) => {
            if (event !== "refresh") changed();
          },
        },
        ["item", "item-tag", "collection", "collection-item"],
        "history-auto-tagger-statistics",
      );
      const history = storage.subscribe?.(changed),
        ownership = tags?.subscribe(changed);
      return () => {
        if (observer) host.Notifier?.unregisterObserver(observer);
        history?.();
        ownership?.();
      };
    },
  };
}
