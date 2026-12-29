import { processingPresentation } from "../classification/presentation.ts";
import {
  assessFreshness,
  CLASSIFICATION_REVISION,
  publicationKey,
} from "../history/batch-selection.ts";
import { attentionReason, outcome } from "../manager/model.ts";
import type { VocabularyCatalog } from "../vocabulary/catalog.ts";
import type {
  StatisticsHistory,
  StatisticsPublication,
  StatisticsScope,
  StatisticsSnapshot,
  PerformanceRow,
} from "./types.ts";
import { usageKey } from "./model.ts";
export interface StatisticsSource {
  comparisons?(scope: StatisticsScope): Promise<
    {
      id: string;
      createdAt: string;
      summary: import("../comparison/model.ts").Comparison["summary"];
    }[]
  >;
  references(
    scope: StatisticsScope,
  ): Promise<{ id: number; libraryID: number; key: string }[]>;
  publication(
    reference: { id: number; libraryID: number; key: string },
    verifySources: boolean,
  ): Promise<StatisticsPublication>;
  history(
    scope: StatisticsScope,
    references: ReadonlyMap<number, string>,
  ): AsyncIterable<StatisticsHistory>;
  configuration(): string | undefined;
  busy(): boolean;
  subscribe?(changed: () => void): () => void;
  yield?(): Promise<void>;
}
type Latest = {
  jobID: string;
  timestamp: string;
  entry: Pick<
    import("../batch.ts").BatchEntry,
    "id" | "libraryID" | "key" | "status" | "applied" | "completedAt"
  > & {
    history?: import("../history/records.ts").HistoryEntryInfo;
    vocabulary?: import("../vocabulary/types.ts").VocabularyIdentity;
    ids: readonly string[];
    attention: boolean;
    applicationRecorded: boolean;
    acceptedIDs?: readonly string[];
  };
};
function latestProjection(record: StatisticsHistory): Latest {
  const e = record.entry!,
    h = e.history;
  return {
    jobID: record.jobID,
    timestamp: record.timestamp,
    entry: {
      id: e.id,
      libraryID: e.libraryID,
      key: e.key,
      status: e.status,
      applied: e.applied,
      completedAt: e.completedAt,
      vocabulary: h?.vocabulary ?? e.proposal?.result.vocabularyIdentity,
      ids: e.proposal?.result.assignedTermIds ?? [],
      attention: !!attentionReason(e),
      applicationRecorded: !!h?.applicationEvents?.length,
      acceptedIDs: e.review?.acceptedTermIds,
      history: h
        ? {
            metadataFingerprint: h.metadataFingerprint,
            configurationFingerprint: h.configurationFingerprint,
            classificationRevision: h.classificationRevision,
            dateModified: h.dateModified,
            outdated: h.outdated,
            sourceSnapshot: h.sourceSnapshot,
            vocabulary: h.vocabulary,
          }
        : undefined,
    },
  };
}
const finite = (n: unknown) =>
  typeof n === "number" && Number.isFinite(n) && n >= 0 ? n : undefined;
function performance(record: StatisticsHistory): PerformanceRow | undefined {
  const e = record.entry;
  if (!e) return;
  const p = e.proposal,
    cache = p?.semantic?.documentCache;
  return {
    jobID: record.jobID,
    timestamp: e.startedAt ?? record.timestamp,
    publication: publicationKey(e),
    model: p?.model ?? record.model ?? "Not recorded",
    connection: record.connection ?? "Not recorded",
    vocabulary: e.history?.vocabulary ?? p?.result.vocabularyIdentity,
    outcome: record.unavailable ? "unavailable" : outcome(e),
    attention: !record.unavailable && !!attentionReason(e),
    attentionReason: record.unavailable ? undefined : attentionReason(e),
    informationalNotices:
      !record.unavailable &&
      processingPresentation(e).status ===
        "Completed with informational notices",
    ms: finite(e.elapsedMs ?? p?.timing?.totalMs),
    requests: finite(p?.inference?.requests),
    embeddingRequests: finite(p?.semantic?.requests),
    hits: finite(cache?.reused),
    misses: finite(cache?.embedded),
    avoided: finite(cache?.requestsAvoided),
  };
}
/** Cached compact aggregates, never native tags/full proposals/developer reports.
 * Invalidations mark data stale; only an explicit calculation reads native data. */
export class StatisticsService {
  private revision = 0;
  private cache?: StatisticsSnapshot;
  private pending?: Promise<StatisticsSnapshot>;
  private stopped = false;
  private readonly listeners = new Set<() => void>();
  private readonly unsubscribe?: () => void;
  constructor(
    readonly catalog: VocabularyCatalog,
    private readonly source: StatisticsSource,
  ) {
    const stop = source.subscribe?.(() => this.invalidate());
    const vocab = catalog.subscribe(() => this.invalidate());
    this.unsubscribe = () => {
      stop?.();
      vocab();
    };
  }
  subscribe(fn: () => void) {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }
  invalidate() {
    this.revision++;
    const notify = this.cache && !this.cache.dirty;
    if (this.cache) this.cache.dirty = true;
    if (notify) this.listeners.forEach((fn) => fn());
  }
  peek(scope: StatisticsScope) {
    if (
      this.cache &&
      this.cache.scope.libraryID === scope.libraryID &&
      this.cache.scope.collectionID === scope.collectionID
    ) {
      if (
        this.cache.configuration !== this.source.configuration() ||
        this.cache.activeVocabulary.fingerprint !==
          this.catalog.active().identity.fingerprint
      )
        this.cache.dirty = true;
      return this.cache;
    }
  }
  async calculate(
    scope: StatisticsScope,
    refresh = false,
  ): Promise<StatisticsSnapshot> {
    if (this.stopped) throw new Error("Statistics service is closed.");
    const cached = this.peek(scope);
    if (cached && !refresh) return cached;
    if (this.pending) {
      await this.pending;
      return this.calculate(scope, refresh);
    }
    if (this.source.busy())
      throw new Error(
        "Statistics refresh is deferred while classification or tag processing is active. Refresh after processing finishes.",
      );
    const pending = this.collect(scope);
    this.pending = pending;
    try {
      const result = await pending;
      if (!this.stopped) this.cache = result;
      return result;
    } finally {
      this.pending = undefined;
    }
  }
  private async collect(scope: StatisticsScope): Promise<StatisticsSnapshot> {
    const revision = this.revision,
      configuration = this.source.configuration();
    const result: StatisticsSnapshot = {
      scope: { ...scope },
      calculatedAt: new Date().toISOString(),
      configuration,
      activeVocabulary: { ...this.catalog.active().identity },
      revision,
      dirty: false,
      publications: [],
      tags: new Map(),
      ambiguousLabels: new Set(),
      owned: new Map(),
      proposals: new Map(),
      performance: [],
      counts: {
        totalTags: 0,
        ownedTags: 0,
        tagsUnavailable: 0,
        ownershipUnavailable: 0,
        missingHistoryRecords: 0,
        legacyJobs: 0,
      },
      warnings: [],
    };
    try {
      result.comparisons = (await this.source.comparisons?.(scope)) ?? [];
    } catch {
      result.warnings.push(
        "Saved comparison summaries are unavailable; other statistics cover readable records only.",
      );
    }
    const refs = (await this.source.references(scope)).filter(
      (r) => r.libraryID === scope.libraryID,
    );
    if (new Set(refs.map(publicationKey)).size !== refs.length)
      throw new Error("Duplicate publication identities in statistics scope.");
    const identities = new Map(refs.map((r) => [r.id, r.key]));
    const latest = new Map<string, Latest>(),
      attempts = new Map<string, Latest>(),
      unknown = new Set<string>();
    const engineSet = new Map(
      this.catalog
        .list()
        .map((v) => [v.fingerprint, this.catalog.resolve(v.fingerprint)!]),
    );
    const newer = (a: Latest, b: Latest | undefined) =>
      !b ||
      (a.entry?.completedAt ?? a.timestamp) >
        (b.entry?.completedAt ?? b.timestamp);
    let work = 0;
    const pause = async () => {
      if (this.stopped) throw new Error("Statistics calculation stopped.");
      if (this.source.busy())
        throw new Error(
          "Statistics refresh stopped because processing started. The previous snapshot remains available.",
        );
      if (++work % 25 === 0)
        await (this.source.yield?.() ??
          new Promise<void>((r) => setTimeout(r, 0)));
    };
    for await (const record of this.source.history(scope, identities)) {
      const e = record.entry;
      if (!e) {
        result.counts.legacyJobs++;
        continue;
      }
      if (
        e.libraryID !== scope.libraryID ||
        (scope.collectionID && identities.get(e.id) !== e.key)
      )
        continue;
      const key = publicationKey(e);
      if (record.unavailable) {
        result.counts.missingHistoryRecords++;
        unknown.add(key);
      }
      const row = performance(record);
      if (row) result.performance.push(row);
      if (
        !record.unavailable &&
        ![
          "Queued",
          "Processing",
          "Skipped unchanged",
          "Skipped outside mode",
        ].includes(e.status) &&
        (e.status !== "Canceled or not processed" ||
          !!e.startedAt ||
          !!e.proposal)
      ) {
        const projection = latestProjection(record);
        if (newer(projection, attempts.get(key))) attempts.set(key, projection);
        if (e.proposal?.result && newer(projection, latest.get(key)))
          latest.set(key, projection);
      }
      const v = e.history?.vocabulary ?? e.proposal?.result.vocabularyIdentity;
      if (v) {
        const engine = this.catalog.resolve(v.fingerprint);
        if (engine) engineSet.set(v.fingerprint, engine);
      }
      await pause();
    }
    // Retain only IDs and counts after streaming history. Source definitions are
    // resolved through the existing catalog, never guessed from another version.
    const add = (map: StatisticsSnapshot["tags"], key: string, id: number) => {
      let count = map.get(key);
      if (!count) map.set(key, (count = { ids: [] }));
      count.ids.push(id);
    };
    for (const ref of refs) {
      const key = publicationKey(ref),
        saved = latest.get(key),
        last = attempts.get(key),
        e = saved?.entry;
      let p: StatisticsPublication;
      try {
        p = await this.source.publication(ref, !!e?.history?.sourceSnapshot);
      } catch {
        p = { ...ref, ownershipAvailable: false };
      }
      if (p.libraryID !== scope.libraryID || p.key !== ref.key)
        throw new Error(
          "Publication identity changed during statistics calculation; refresh again.",
        );
      const tags = p.tags
        ? new Map(p.tags.map((t) => [t.tag, t.type]))
        : undefined;
      if (!tags) result.counts.tagsUnavailable++;
      else {
        result.counts.totalTags += tags.size;
        for (const label of tags.keys()) add(result.tags, label, ref.id);
      }
      const owner = p.ownership;
      const validOwner =
        owner &&
        owner.publication.libraryID === ref.libraryID &&
        owner.publication.key === ref.key &&
        !owner.invalidated &&
        !!p.stamp &&
        owner.stamp === p.stamp;
      if (!p.ownershipAvailable || !tags) result.counts.ownershipUnavailable++;
      if (validOwner && tags) {
        const seen = new Set<string>();
        for (const t of owner.tags)
          if (!seen.has(t.tag) && tags.get(t.tag) === t.type) {
            seen.add(t.tag);
            result.counts.ownedTags++;
            const original = t.vocabulary
              ? this.catalog.resolve(t.vocabulary)
              : undefined;
            if (original)
              engineSet.set(original.identity.fingerprint, original);
            const term = t.termID ? original?.get(t.termID) : undefined;
            if (!term || term.label !== t.tag)
              result.ambiguousLabels.add(t.tag);
            if (term && term.label === t.tag)
              add(result.owned, usageKey(t.vocabulary!, term.id), ref.id);
          }
      }
      let classification: StatisticsSnapshot["publications"][number]["classification"];
      if (!e)
        classification =
          unknown.has(key) || result.counts.legacyJobs
            ? "history_unknown"
            : "never";
      else {
        const h = e.history;
        const freshness = assessFreshness(
          { ...ref, title: "" },
          {
            jobID: saved!.jobID,
            timestamp: saved!.timestamp,
            entry: { ...e, title: "", approved: 0, ...h },
          },
          {
            metadataFingerprint: p.metadataFingerprint,
            source: p.source,
            configurationFingerprint: configuration,
            revision: CLASSIFICATION_REVISION,
          },
        );
        const vocab = e.vocabulary;
        classification =
          h?.outdated ||
          freshness.sourceChanged ||
          freshness.configurationChanged ||
          (!!vocab && vocab.fingerprint !== result.activeVocabulary.fingerprint)
            ? "stale"
            : freshness.freshness === "unchanged" &&
                !!vocab &&
                !unknown.has(key)
              ? "current"
              : "unknown";
        const engine = vocab
          ? this.catalog.resolve(vocab.fingerprint)
          : undefined;
        const ids = new Set(e.ids);
        if (engine && vocab)
          for (const id of ids)
            if (engine.get(id))
              add(result.proposals, usageKey(vocab.fingerprint, id), ref.id);
      }
      let application: StatisticsSnapshot["publications"][number]["application"] =
        "none";
      if (e) {
        const state = owner?.applications[saved!.jobID];
        const definition = e.vocabulary
          ? this.catalog.resolve(e.vocabulary.fingerprint)
          : undefined;
        const accepted = e.acceptedIDs?.map((id) => definition?.get(id)?.label);
        if (!p.ownershipAvailable || !tags) application = "unknown";
        else if (accepted?.some((label) => label === undefined))
          application = "unknown";
        else if (state && accepted) {
          const confirmed = new Set(state.accepted);
          const present = accepted.filter(
            (label) => confirmed.has(label!) && tags.has(label!),
          ).length;
          application =
            accepted.length === 0
              ? state.accepted.length === 0 && state.state === "Applied"
                ? "applied"
                : "unapplied"
              : present === accepted.length
                ? "applied"
                : present
                  ? "partial"
                  : "unapplied";
        } else if (state && state.accepted.length === 0)
          application = state.state === "Applied" ? "applied" : "unapplied";
        else if (state) {
          const present = state.accepted.filter((t) => tags.has(t)).length;
          application =
            present === state.accepted.length
              ? "applied"
              : present
                ? "partial"
                : "unapplied";
        } else
          application =
            e.applied > 0 || e.applicationRecorded ? "unknown" : "unapplied";
      }
      result.publications.push({
        id: ref.id,
        key: ref.key,
        classification,
        saved: !!e,
        application,
        failed: last?.entry?.status === "Failed",
        attention: !!last?.entry.attention,
      });
      await pause();
    }
    if (result.counts.legacyJobs)
      result.warnings.push(
        "Some legacy or unreadable jobs cannot be scoped by publication. Missing history is unknown, not proof of never being classified.",
      );
    if (result.counts.missingHistoryRecords)
      result.warnings.push(
        "Some ordinary history records are unavailable; saved-result counts are lower bounds.",
      );
    if (result.counts.tagsUnavailable)
      result.warnings.push(
        "Some current tag data could not be read; assignment totals are unavailable.",
      );
    if (result.counts.ownershipUnavailable)
      result.warnings.push(
        "Some ownership records are unavailable; total ownership is unavailable and proven term counts are lower bounds.",
      );
    result.warnings.push(
      "Performance covers retained attempts, including historical publications no longer in this library scope. A retry replaces the earlier attempt within a job. Missing metrics are not zero.",
    );
    result.dirty =
      revision !== this.revision ||
      configuration !== this.source.configuration();
    // Keep archived definitions needed to disambiguate labels, without copying them.
    this.known = Array.from(engineSet.values());
    return result;
  }
  known: import("../vocabulary/engine.ts").VocabularyEngine[] = [];
  dispose() {
    this.stopped = true;
    this.unsubscribe?.();
    this.listeners.clear();
    this.cache = undefined;
  }
}
