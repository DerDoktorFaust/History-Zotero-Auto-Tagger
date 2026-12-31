import {
  embeddedPublications,
  EMBEDDING_INDEX,
  embeddingEpoch,
  migrateEmbeddingSource,
  embeddingConfiguration,
} from "../semantic/preembedding.ts";
import { readSemanticSettings } from "../semantic/settings.ts";
import { readLoadedMetadata, type MetadataHost } from "./metadata.ts";
import { metadataFingerprint } from "../history/records.ts";
import type {
  TagManager,
  ApplicationState,
} from "../application/operations.ts";
import {
  latestClassifications,
  type SourceSnapshot,
} from "../history/batch-selection.ts";
import { PREF_PREFIX, type Preferences } from "../llm/settings.ts";
export const HISTORY_COLUMN = PREF_PREFIX + "classificationColumn";
import type { BatchStorage } from "../batch.ts";
import type { NativeItem } from "./pdf-source.ts";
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
  constructor(
    private readonly applicationState?: (
      libraryID: number,
      key: string,
      jobID: string,
    ) => ApplicationState | undefined,
  ) {}
  private entries = latestClassifications([]);
  private invalidated = new Set<string>();
  private unchangedStamps = new Map<string, string>();
  replace(jobs: HistorySummary[]) {
    this.entries = latestClassifications(jobs);
  }
  entry(item: Pick<NativeItem, "libraryID" | "key">) {
    return this.entries.get(key(item.libraryID, item.key))?.entry;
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
    item: Pick<NativeItem, "libraryID" | "key"> & {
      dateModified?: string;
    },
    _configuration?: string,
  ): ClassificationStatus {
    void _configuration; // Compatibility recommendations belong to selection/history, not source freshness.
    const id = key(item.libraryID, item.key),
      previous = this.entries.get(id),
      entry = previous?.entry;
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
      previous.jobID,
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
      dataProvider(item: NativeItem): string;
    }): Promise<string | false> | string | false;
    unregisterColumn(key: string): Promise<unknown> | unknown;
  };
  Notifier?: {
    registerObserver(
      observer: {
        notify(
          event: string,
          type: string,
          ids: number[],
          extra?: Record<number, { parentItemID?: number }>,
        ): void;
      },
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
    get(id: number): NativeItem | false | undefined;
    getLibraryAndKeyFromID?(
      id: number,
    ): { libraryID: number; key: string } | false;
    getIDFromLibraryAndKey?(libraryID: number, key: string): number | false;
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
  const getItem = (id: number) => {
    try {
      return host.Items?.get(id) || undefined;
    } catch {
      return undefined; // A registered item can be unloaded.
    }
  };
  const readEmbedded = (config: string | undefined) =>
    embeddedPublications(host.Prefs)
      .filter((e) => e.configuration === config)
      .map((e) =>
        migrateEmbeddingSource(
          e,
          (id) => host.Items?.getLibraryAndKeyFromID?.(id) || getItem(id),
        ),
      );
  let config = embeddingConfig();
  let embeddingPreference = host.Prefs?.get(EMBEDDING_INDEX, true);
  let epoch = embeddingEpoch(host.Prefs);
  let embedded = readEmbedded(config);
  let embeddedByKey = new Map(
    embedded.map((e) => [key(e.libraryID, e.key), e]),
  );

  const observedEmbeddingMetadata = new Map<
    number,
    {
      stamp?: string;
      fingerprint: string;
    }
  >();

  const fullTextFile = (item: NativeItem) =>
    !item.deleted &&
    item.isFileAttachment?.() &&
    (item.isPDFAttachment?.() || item.isEPUBAttachment?.()) &&
    typeof item.attachmentPath === "string" &&
    !item.attachmentPath.startsWith("AAAA");
  const changedSource = (item: NativeItem, snapshot?: SourceSnapshot) => {
    const used = snapshot?.attachmentKeys;
    if (!used) return false;
    try {
      const children = item.getAttachments?.(false);
      if (!children) return false;
      const findID = host.Items?.getIDFromLibraryAndKey;
      if (used.length && findID)
        return used.some((key) => {
          const id = findID.call(host.Items, item.libraryID, key);
          return !id || !children.includes(id);
        });
      if (used.length) return false;
      return children.some((id) => {
        const child = getItem(id);
        return (
          child &&
          fullTextFile(child) &&
          !snapshot.availableKeys?.includes(child.key) &&
          child.fileExistsCached?.() === true
        );
      });
    } catch {
      return false; // Child data may be unloaded. Never load it from a cell.
    }
  };
  let currentConfig = configuration(),
    stopped = false;
  let summaries = await storage.summaries();
  const loadedMetadataFingerprint = (item: NativeItem) => {
    if (!host.ItemTypes) return undefined;
    try {
      return metadataFingerprint(
        readLoadedMetadata(item, { ItemTypes: host.ItemTypes }),
      );
    } catch {
      return undefined;
    }
  };
  for (const { entry } of latestClassifications(summaries).values()) {
    if (entry.outdated || !entry.metadataFingerprint) continue;
    const item = getItem(entry.id);
    if (
      item?.dateModified &&
      item.dateModified !== entry.dateModified &&
      loadedMetadataFingerprint(item) === entry.metadataFingerprint
    )
      index.acknowledgeMetadata(entry.libraryID, entry.key, item.dateModified);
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
        const previousJobs = new Map(
          summaries.map((j) => [
            j.id,
            new Map(j.entries.map((e) => [key(e.libraryID, e.key), e])),
          ]),
        );
        for (const j of next)
          for (const e of j.entries) {
            const previous = previousJobs
              .get(j.id)
              ?.get(key(e.libraryID, e.key));
            if (
              !previous ||
              previous.status !== e.status ||
              previous.applied !== e.applied ||
              previous.approved !== e.approved ||
              previous.sourceSnapshot?.fingerprint !==
                e.sourceSnapshot?.fingerprint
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
    dataProvider: (item: NativeItem) => {
      if (!item.isRegularItem()) return "";
      const status = index.status(item);
      if (status !== "Not classified")
        return changedSource(item, index.entry(item)?.sourceSnapshot)
          ? "Source changed"
          : status;
      const cached = embeddedByKey.get(key(item.libraryID, item.key));
      if (!cached) return status;
      const observed = observedEmbeddingMetadata.get(item.id);
      const fingerprint =
        observed?.stamp === item.dateModified
          ? observed?.fingerprint
          : undefined;
      if (
        fingerprint
          ? fingerprint !== cached.metadataFingerprint
          : cached.dateModified !== item.dateModified &&
            loadedMetadataFingerprint(item) !== cached.metadataFingerprint
      )
        return status;
      return changedSource(item, cached.sourceSnapshot)
        ? "Source changed"
        : "Embedded";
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
      notify(event, _type, ids, extra) {
        if (
          event === "refresh" ||
          !["add", "modify", "delete", "trash"].includes(event)
        )
          return;
        const redraw = new Set(ids);
        const affected = [];
        for (const id of ids) {
          const previousParent = extra?.[id]?.parentItemID;
          if (previousParent) redraw.add(previousParent);
          const item = getItem(id);
          if (!item) continue;
          const entry = index.entry(item);
          if (entry) {
            const observed =
              entry.metadataFingerprint && loadedMetadataFingerprint(item);
            if (
              !item.deleted &&
              observed &&
              observed === entry.metadataFingerprint
            ) {
              if (item.dateModified)
                index.acknowledgeMetadata(
                  item.libraryID,
                  item.key,
                  item.dateModified,
                );
            } else if (
              item.deleted ||
              (observed
                ? observed !== entry.metadataFingerprint
                : !!entry.dateModified &&
                  !!item.dateModified &&
                  item.dateModified !== entry.dateModified)
            ) {
              index.invalidate(item.libraryID, item.key);
              affected.push(item);
            }
          }
          if (embeddedByKey.has(key(item.libraryID, item.key))) {
            const fingerprint = loadedMetadataFingerprint(item);
            if (fingerprint)
              observedEmbeddingMetadata.set(id, {
                stamp: item.dateModified,
                fingerprint,
              });
          }
          if (!item.parentItemID || !item.isAttachment?.()) continue;
          const parent = getItem(item.parentItemID);
          if (!parent?.isRegularItem()) continue;
          redraw.add(parent.id);
          const source =
            index.entry(parent)?.sourceSnapshot ??
            embeddedByKey.get(key(parent.libraryID, parent.key))
              ?.sourceSnapshot;
          if (
            source?.attachmentKeys?.length === 0 &&
            !source.availableKeys?.includes(item.key) &&
            fullTextFile(item) &&
            item.fileExistsCached?.() !== true &&
            (event === "add" || event === "modify")
          ) {
            void item
              .fileExists?.()
              .then((exists) => {
                if (exists && !stopped)
                  return host.Notifier?.trigger?.("refresh", "item", [
                    parent.id,
                  ]);
              })
              .catch(() => {});
          }
        }
        if (affected.length)
          void storage.invalidate?.(affected).catch(() => {});
        void host.Notifier?.trigger?.("refresh", "item", [...redraw]);
      },
    },
    ["item"],
    "history-auto-tagger-status",
  );
  // Reading saved preferences is cheap and happens outside cell rendering.
  const timer = setInterval(() => {
    const nextConfig = embeddingConfig();
    const nextPreference = host.Prefs?.get(EMBEDDING_INDEX, true);
    const nextEpoch = embeddingEpoch(host.Prefs);
    if (
      nextConfig !== config ||
      nextPreference !== embeddingPreference ||
      nextEpoch !== epoch
    ) {
      const before = embedded;
      config = nextConfig;
      embeddingPreference = nextPreference;
      epoch = nextEpoch;
      embedded = readEmbedded(config);
      observedEmbeddingMetadata.clear();
      embeddedByKey = new Map(
        embedded.map((e) => [key(e.libraryID, e.key), e]),
      );
      void host.Notifier?.trigger?.("refresh", "item", [
        ...new Set([...before, ...embedded].map((e) => e.id)),
      ]);
    }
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
