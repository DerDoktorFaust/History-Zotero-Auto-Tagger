import {
  embeddedPublications,
  embeddingConfiguration,
} from "../semantic/preembedding.ts";
import { readSemanticSettings } from "../semantic/settings.ts";
import { readLoadedMetadata, type MetadataHost } from "./metadata.ts";
import { metadataFingerprint } from "../history/records.ts";
import type {
  TagManager,
  ApplicationState,
} from "../application/operations.ts";
import { isSkipped } from "../history/batch-selection.ts";
import { PREF_PREFIX, type Preferences } from "../llm/settings.ts";
export const HISTORY_COLUMN = PREF_PREFIX + "classificationColumn";
import type { BatchStorage } from "../batch.ts";
import type { BibliographicItem } from "./api.ts";
import type { HistorySummary } from "../history/records.ts";
export type ClassificationStatus =
  | "Not classified"
  | "Classified"
  | "Embedded"
  | "Needs attention"
  | "Needs review"
  | "Tagged"
  | "Partially applied"
  | "Replaced"
  | "Tags removed"
  | "Source changed"
  | "Failed";
const key = (libraryID: number, itemKey: string) => `${libraryID}:${itemKey}`;
export class HistoryStatusIndex {
  private readonly jobIDs = new Map<string, string>();
  constructor(
    private readonly applicationState?: (
      libraryID: number,
      key: string,
      jobID: string,
    ) => ApplicationState | undefined,
  ) {}
  private entries = new Map<string, HistorySummary["entries"][number]>();
  private invalidated = new Set<string>();
  private unchangedStamps = new Map<string, string>();
  replace(jobs: HistorySummary[]) {
    this.entries.clear();
    this.jobIDs.clear();
    for (const job of [...jobs].sort((a, b) =>
      b.timestamp.localeCompare(a.timestamp),
    ))
      for (const e of job.entries)
        if (
          !isSkipped(e.status) &&
          !["Queued", "Processing"].includes(e.status) &&
          !this.entries.has(key(e.libraryID, e.key))
        ) {
          this.entries.set(key(e.libraryID, e.key), e);
          this.jobIDs.set(key(e.libraryID, e.key), job.id);
        }
  }
  invalidate(libraryID: number, itemKey: string) {
    this.unchangedStamps.delete(key(libraryID, itemKey));
    this.invalidated.add(key(libraryID, itemKey));
  }
  completed(libraryID: number, itemKey: string) {
    this.invalidated.delete(key(libraryID, itemKey));
  }
  acknowledgeMetadata(libraryID: number, itemKey: string, stamp: string) {
    this.unchangedStamps.set(key(libraryID, itemKey), stamp);
  }
  /** Strictly synchronous memory lookups: no Zotero data loading, I/O or inference. */
  status(
    item: Pick<BibliographicItem, "libraryID" | "key"> & {
      dateModified?: string;
    },
    _configuration?: string,
  ): ClassificationStatus {
    void _configuration; // Compatibility recommendations belong to selection/history, not source freshness.
    const id = key(item.libraryID, item.key),
      entry = this.entries.get(id);
    if (!entry) return "Not classified";
    if (
      this.invalidated.has(id) ||
      entry.outdated ||
      (item.dateModified &&
        entry.dateModified &&
        this.unchangedStamps.get(id) !== item.dateModified &&
        item.dateModified !== entry.dateModified)
    )
      return "Source changed";
    if (
      entry.status === "Failed" ||
      entry.status === "Canceled or not processed"
    )
      return "Needs attention";
    const application = this.applicationState?.(
      item.libraryID,
      item.key,
      this.jobIDs.get(id)!,
    );
    if (
      application === "Applied" ||
      application === "Partially applied" ||
      application === "Replaced"
    )
      return application === "Applied" || application === "Replaced"
        ? "Tagged"
        : application;
    if (application === "Undone or removed") return "Tags removed";
    if (
      application === undefined &&
      (entry.applied > 0 || entry.applicationConfirmed)
    )
      return "Tagged";
    if (entry.presentation?.attentionReason) return "Needs attention";
    if (!entry.presentation && entry.status === "Incomplete")
      return "Needs attention";
    return "Classified";
  }
}
export interface ColumnHost {
  ItemTypes?: MetadataHost["ItemTypes"];
  Prefs?: Preferences;
  ItemTreeManager?: {
    registerColumn(options: {
      dataKey: string;
      label: string;
      pluginID: string;
      enabledTreeIDs: string[];
      showInColumnPicker: boolean;
      zoteroPersist: string[];
      dataProvider(item: BibliographicItem): string;
    }): Promise<string | false> | string | false;
    unregisterColumn(key: string): Promise<unknown> | unknown;
  };
  Notifier?: {
    registerObserver(
      observer: { notify(event: string, type: string, ids: number[]): void },
      types: string[],
      id: string,
    ): string;
    unregisterObserver(id: string): void;
    trigger?(
      event: string,
      type: string,
      ids: number[],
      extra?: unknown,
    ): Promise<unknown>;
  };
  Items?: {
    get(
      id: number,
    ): (BibliographicItem & { dateModified?: string }) | undefined;
  };
}
export async function registerHistoryColumn(
  host: ColumnHost,
  storage: BatchStorage,
  pluginID: string,
  configuration: () => string | undefined,
  tagManager?: TagManager,
) {
  if (!host.ItemTreeManager || !storage.summaries) return () => {};
  const index = new HistoryStatusIndex(
    tagManager
      ? (libraryID, key, jobID) => tagManager.cachedState(libraryID, key, jobID)
      : undefined,
  );
  let embedded = embeddedPublications(host.Prefs);
  const embeddingConfig = () => {
    try {
      return embeddingConfiguration(
        readSemanticSettings(host.Prefs!),
        (
          host as ColumnHost & {
            HistoryAutoTaggerVocabularies?: {
              catalog: { active(): { identity: unknown } };
            };
          }
        ).HistoryAutoTaggerVocabularies?.catalog.active().identity,
      );
    } catch {
      return undefined;
    }
  };
  embedded = embedded.filter((e) => e.configuration === embeddingConfig());
  let embeddedByKey = new Map(
    embedded.map((e) => [key(e.libraryID, e.key), e]),
  );
  let currentConfig = configuration(),
    stopped = false;
  let summaries = await storage.summaries();
  const unchangedMetadata = (id: number, fingerprint?: string) => {
    if (!fingerprint || !host.ItemTypes) return undefined;
    const item = host.Items?.get(id);
    if (!item?.dateModified) return undefined;
    try {
      return metadataFingerprint(
        readLoadedMetadata(item, { ItemTypes: host.ItemTypes }),
      ) === fingerprint
        ? item.dateModified
        : undefined;
    } catch {
      return undefined;
    } // Never load Zotero data to decide column status.
  };
  for (const job of summaries)
    for (const e of job.entries) {
      const stamp =
        !e.outdated && unchangedMetadata(e.id, e.metadataFingerprint);
      if (stamp) index.acknowledgeMetadata(e.libraryID, e.key, stamp);
    }
  if (tagManager)
    await tagManager.preload(
      summaries.flatMap((j) =>
        j.entries.map((e) => ({
          id: e.id,
          libraryID: e.libraryID,
          key: e.key,
          title: e.title,
        })),
      ),
    );
  index.replace(summaries);
  let refreshing = Promise.resolve();
  const refresh = () => {
    refreshing = refreshing
      .catch(() => {})
      .then(async () => {
        if (stopped) return;
        const next = await storage.summaries!();
        for (const j of next)
          for (const e of j.entries) {
            const previous = summaries
              .find((old) => old.id === j.id)
              ?.entries.find(
                (p) => p.libraryID === e.libraryID && p.key === e.key,
              );
            if (
              !previous ||
              previous.status !== e.status ||
              previous.applied !== e.applied ||
              previous.approved !== e.approved
            )
              index.completed(e.libraryID, e.key);
          }
        const previous = new Map(
          summaries.flatMap((j) =>
            j.entries.map((e) => [key(e.libraryID, e.key), e] as const),
          ),
        );
        const ids = next.flatMap((j) =>
          j.entries
            .filter(
              (e) =>
                JSON.stringify(previous.get(key(e.libraryID, e.key))) !==
                JSON.stringify(e),
            )
            .map((e) => e.id),
        );
        const present = new Set(
          next.flatMap((j) => j.entries.map((e) => key(e.libraryID, e.key))),
        );
        ids.push(
          ...[...previous.values()]
            .filter((e) => !present.has(key(e.libraryID, e.key)))
            .map((e) => e.id),
        );
        const changedConfig = configuration();
        if (currentConfig !== changedConfig)
          ids.push(...next.flatMap((j) => j.entries.map((e) => e.id)));
        summaries = next;
        index.replace(next);
        currentConfig = changedConfig;
        await host.Notifier?.trigger?.("refresh", "item", ids);
      });
  };
  const options = {
    dataKey: "historyAutoTaggerClassification",
    label: "Classification",
    pluginID,
    enabledTreeIDs: ["main"],
    showInColumnPicker: true,
    zoteroPersist: ["width", "hidden", "sortDirection"],
    dataProvider: (item: BibliographicItem & { dateModified?: string }) => {
      if (!item.isRegularItem()) return "";
      const status = index.status(item);
      if (status !== "Not classified") return status;
      const cached = embeddedByKey.get(key(item.libraryID, item.key));
      return cached?.dateModified && cached.dateModified === item.dateModified
        ? "Embedded"
        : status;
    },
  };
  let registration: string | undefined;
  let enabled = !host.Prefs || host.Prefs.get(HISTORY_COLUMN, true) === true;
  const configure = async () => {
    if (enabled && !registration) {
      const key = await host.ItemTreeManager!.registerColumn(options);
      if (!key) throw new Error("Classification column registration failed.");
      registration = key;
    } else if (!enabled && registration) {
      await host.ItemTreeManager!.unregisterColumn(registration);
      registration = undefined;
    }
  };
  await configure();
  const unsubscribe = storage.subscribe?.(refresh);
  let tagVersion = tagManager?.changeVersion;
  const unsubscribeTags = tagManager?.subscribe(() => {
    if (tagManager.changeVersion === tagVersion) return;
    tagVersion = tagManager.changeVersion;
    const p = tagManager.lastChanged;
    if (p) void host.Notifier?.trigger?.("refresh", "item", [p.id]);
  });
  const observer = host.Notifier?.registerObserver(
    {
      notify(event, _type, ids) {
        if (
          event === "refresh" ||
          !["add", "modify", "delete", "trash"].includes(event)
        )
          return;
        const changed = new Set(ids);
        const retained = embedded.filter(
          (e) =>
            !changed.has(e.id) && !e.sourceIDs.some((id) => changed.has(id)),
        );
        if (retained.length !== embedded.length) {
          embedded = retained;
          host.Prefs?.set?.(
            "extensions.history-zotero-auto-tagger.embeddingStatusV1",
            JSON.stringify({ version: 1, rows: retained }),
            true,
          );
        }
        embeddedByKey = new Map(
          embedded.map((e) => [key(e.libraryID, e.key), e]),
        );
        const affected = new Map<string, { libraryID: number; key: string }>();
        const rows = new Set(ids);
        for (const j of summaries)
          for (const e of j.entries)
            if (rows.has(e.id) || e.sourceIDs?.some((id) => rows.has(id))) {
              const item = host.Items?.get(e.id);
              const onlyParent = !e.sourceIDs?.some((id) => rows.has(id));
              const unchanged =
                event === "modify" &&
                onlyParent &&
                unchangedMetadata(e.id, e.metadataFingerprint);
              if (unchanged) {
                index.acknowledgeMetadata(e.libraryID, e.key, unchanged);
                continue;
              }
              if (
                event === "modify" &&
                onlyParent &&
                item?.dateModified &&
                e.dateModified === item.dateModified
              )
                continue;
              affected.set(key(e.libraryID, e.key), e);
            }
        for (const id of ids) {
          const item = host.Items?.get(id);
          const target = item?.parentItemID
            ? host.Items?.get(item.parentItemID)
            : item;
          if (target && target.id !== id)
            affected.set(key(target.libraryID, target.key), target);
        }
        for (const e of affected.values()) index.invalidate(e.libraryID, e.key);
        void storage.invalidate?.([...affected.values()]).catch(() => {});
        void host.Notifier?.trigger?.("refresh", "item", ids);
      },
    },
    ["item"],
    "history-auto-tagger-status",
  );
  // Reading saved preferences is cheap and happens outside cell rendering.
  const timer = setInterval(() => {
    const beforeEmbedding = embedded;
    embedded = embeddedPublications(host.Prefs).filter(
      (e) => e.configuration === embeddingConfig(),
    );
    if (JSON.stringify(beforeEmbedding) !== JSON.stringify(embedded))
      void host.Notifier?.trigger?.("refresh", "item", [
        ...new Set([...beforeEmbedding, ...embedded].map((e) => e.id)),
      ]);
    embeddedByKey = new Map(embedded.map((e) => [key(e.libraryID, e.key), e]));
    const nextEnabled =
      !host.Prefs || host.Prefs.get(HISTORY_COLUMN, true) === true;
    if (enabled !== nextEnabled) {
      enabled = nextEnabled;
      void configure().catch(() => {});
    }
    const value = configuration();
    if (value !== currentConfig) {
      refresh();
    }
  }, 2000);
  return () => {
    stopped = true;
    clearInterval(timer);
    unsubscribe?.();
    unsubscribeTags?.();
    if (observer) host.Notifier?.unregisterObserver(observer);
    if (registration) void host.ItemTreeManager?.unregisterColumn(registration);
  };
}
