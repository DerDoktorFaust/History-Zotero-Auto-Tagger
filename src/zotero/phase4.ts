import { shareSafeDiagnosticReport } from "../share-safe-report.ts";
import { attentionReason } from "../manager/model.ts";
import {
  readLargeDocumentPolicy,
  largeDocumentConfirmation,
  type LargeDocumentPolicy,
} from "../document/policy.ts";
import {
  compactDiagnosticReport,
  diagnosticEntries,
  type DiagnosticScope,
} from "../compact-report.ts";
import { openTagManagement } from "./tag-management-window.ts";
import type { TagManager, TagTarget } from "../application/operations.ts";
import {
  queueSnapshot,
  resumeConflict,
  retryFailures,
  type QueueSnapshot,
} from "../persistent-queue.ts";
import { ComparisonService } from "../comparison/service.ts";
import type { ComparisonActions } from "./comparison-panel.ts";
import { modelIdentity, observeModel } from "../comparison/identity.ts";
import { modelResults, modelPreflight } from "../comparison/selection.ts";
import { readProfiles, type ConnectionProfile } from "../llm/profiles.ts";
import { connectionSnapshot } from "../llm/profiles.ts";
import { openBatchSelectionWindow } from "./batch-selection-window.ts";
import {
  inspectSelection,
  preflightCounts,
  selectionEntries,
  sourceSnapshot,
  CLASSIFICATION_REVISION,
  type SourceSnapshot,
} from "../history/batch-selection.ts";
import { metadataFingerprint } from "../history/records.ts";
import {
  ClassificationManager,
  type ManagerJob,
  type BatchActions,
} from "./classification-manager.ts";
import { acceptValidProposals } from "./bulk-review.ts";
import {
  recordEntryContext,
  recordApplication,
  historicalChanges,
  historyConfiguration,
  methodFingerprint,
} from "./history-context.ts";
import { compactBatch, historyMarkdown } from "../history/records.ts";
import {
  BatchQueue,
  type Batch,
  type BatchEntry,
  type BatchStorage,
} from "../batch.ts";
import { jsonReport } from "../batch-reports.ts";
import { ClassificationReview } from "../review/state.ts";

import { readAdmissionLimits } from "../classification/adaptive.ts";
import {
  assertSemanticAuthorization,
  readSemanticSettings,
} from "../semantic/settings.ts";
import {
  disabledSemantic,
  type SemanticRetrieval,
} from "../semantic/service.ts";
import { nativeSemanticRetrieval, type SemanticHost } from "./semantic.ts";
import { makePassages } from "../classification/evidence.ts";
import {
  cachedVocabularyFingerprint,
  EMBEDDING_INDEX,
  EMBEDDING_JOB,
  embeddingConfiguration,
  embeddingEpoch,
  embeddedPublications,
  retainedDocumentCache,
  type EmbeddedPublication,
} from "../semantic/preembedding.ts";
import type { PrepareApplication, PreparedApplication } from "./tag-store.ts";
import type { BibliographicItem, PromptService } from "./api.ts";
import type { DocumentExtraction } from "../document/extraction.ts";
import type { DocumentOptions } from "../document/types.ts";
import { publicationMetadata, type MetadataHost } from "./metadata.ts";
import { Cancellation, LocalModelClient } from "../llm/client.ts";
import { activeConnection, type ConnectionHost } from "../llm/profiles.ts";
import { endpoint, PREF_PREFIX } from "../llm/settings.ts";
import { zoteroTransport } from "./local-transport.ts";
import { classifyPublication } from "../classification/pipeline.ts";
import { formatDocument } from "../classification/diagnostics.ts";
import { openReviewWindow, type ReviewSurface } from "./review-window.ts";
import { existingItemTags } from "./review-source.ts";
import type { VocabularyEngine } from "../vocabulary/engine.ts";
import { attachmentLabel } from "../pdf/diagnostics.ts";
import { publicationIdentity } from "./pdf-source.ts";

export interface Phase4Host extends MetadataHost, ConnectionHost, SemanticHost {
  HistoryAutoTaggerTags?: TagManager;
  HistoryAutoTaggerImportTags?(parent: Window): Promise<unknown | undefined>;
  HistoryAutoTaggerBatches?: BatchStorage & {
    export(
      name: string,
      chunks: Iterable<string> | AsyncIterable<string>,
      parent: Window,
    ): Promise<string | void>;
  };
  Items?: {
    get(id: number): BibliographicItem | undefined;
    getByLibraryAndKey?(
      libraryID: number,
      key: string,
    ): BibliographicItem | undefined;
  };
  ProgressWindow?: new (options: {
    window: Window | null;
    closeOnClick: boolean;
  }) => { changeHeadline(text: string): void; show(): void; close(): void };
}
const TITLE = "History Zotero Auto-Tagger";

export class Phase4Commands {
  get statisticsBusy() {
    return (
      !!this.run ||
      !!this.queue?.active ||
      this.bulkRunning ||
      this.applying ||
      !!this.host.HistoryAutoTaggerTags?.busy
    );
  }
  private run?: Cancellation;
  private queue?: BatchQueue;
  private pluginVersion = "unknown";
  private lastEngine?: VocabularyEngine;
  private readonly batchWindows = new Set<{ close(): void }>();
  private readonly openBatchReviews = new Map<string, ReviewSurface>();
  private applying = false;
  private bulkRunning = false;
  private manager?: ClassificationManager;
  private tagIssue?: string;
  private async refreshTagIssues() {
    try {
      const manager = this.host.HistoryAutoTaggerTags;
      if (!manager) return;
      const issues = (await manager.journal.list()).filter(
        (op) =>
          op.state === "interrupted" ||
          op.state === "completed_with_conflicts" ||
          (op.state === "preparing" && manager.current?.id !== op.id),
      );
      this.tagIssue = issues.length
        ? `Tag Application History: ${issues.length} operations need attention. Review conflicts or recover interrupted tag changes.`
        : undefined;
    } catch {
      this.tagIssue =
        "Tag Application History is unavailable; existing recovery records were preserved.";
    }
  }
  private activeManagerJob?: ManagerJob;
  private liveProgress?: ManagerJob["live"];
  private saveBatch(batch: Batch, entry?: BatchEntry) {
    if (!this.host.HistoryAutoTaggerBatches)
      return Promise.reject(new Error("Batch persistence unavailable."));
    return this.host.HistoryAutoTaggerBatches.save(batch, entry);
  }
  private rootURI?: string;
  private readonly reviews = new Set<ReviewSurface>();
  configureReview(rootURI: string, version?: string) {
    this.rootURI = rootURI;
    if (version) this.pluginVersion = version;
  }
  shutdown() {
    this.host.HistoryAutoTaggerTags?.cancel();
    if (this.queue?.active) this.queue.interrupt();
    else this.cancel();
    for (const window of this.batchWindows) window.close();
    this.batchWindows.clear();
    for (const review of this.reviews) review.close();
    this.reviews.clear();
  }
  constructor(
    private readonly host: Phase4Host,
    private readonly prompt: PromptService,
    private readonly extraction: DocumentExtraction,
    private readonly prepareApplication?: PrepareApplication,
    private readonly copyTags?: (text: string) => void,
  ) {}
  get busy() {
    return (
      !!this.run ||
      !!this.queue?.active ||
      this.bulkRunning ||
      this.applying ||
      !!this.host.HistoryAutoTaggerTags?.busy
    );
  }
  cancel() {
    if (this.queue?.active) this.queue.stop(true);
    else this.run?.cancel();
  }

  async generateEmbeddings(
    parent: Window,
    items: readonly BibliographicItem[],
    engine: VocabularyEngine,
    regenerate = false,
  ) {
    if (this.busy || this.queue?.active) return;
    const cancel = new Cancellation();
    this.run = cancel;
    let progress:
      | InstanceType<NonNullable<Phase4Host["ProgressWindow"]>>
      | undefined;
    const counts = { newly: 0, previous: 0, partial: 0, failed: 0 };
    const completed: EmbeddedPublication[] = [];
    const attempted = new Set<number>();
    let saveCheckpoint: ((state: string) => void) | undefined;
    const prior = embeddedPublications(this.host.Prefs);
    try {
      if (!this.host.Prefs.set)
        throw new Error("Persistent embedding checkpoints are unavailable.");
      const settings = readSemanticSettings(this.host.Prefs);
      const cache = this.host.HistoryAutoTaggerSemantic?.documents;
      if (!cache) throw new Error("Document embedding cache is unavailable.");
      const configuration = embeddingConfiguration(settings, engine.identity);
      if (this.host.ProgressWindow) {
        progress = new this.host.ProgressWindow({
          window: parent,
          closeOnClick: false,
        });
        progress.show();
      }
      const checkpoint = (state: string) =>
        this.host.Prefs.set!(
          EMBEDDING_JOB,
          JSON.stringify({
            version: 1,
            state,
            ids: items.map((i) => i.id),
            regenerate,
            configuration,
            counts,
            completed: completed.map((r) => r.id),
          }),
          true,
        );
      saveCheckpoint = checkpoint;
      checkpoint("running");
      let expectedEpoch = embeddingEpoch(this.host.Prefs);
      for (const item of items) {
        cancel.check();
        attempted.add(item.id);
        if (embeddingEpoch(this.host.Prefs) !== expectedEpoch)
          throw new Error(
            "Embedding cache changed during preparation; rerun Generate embeddings to recheck coverage.",
          );
        progress?.changeHeadline(`Embedding ${item.getDisplayTitle()}`);
        try {
          const stamp = (item as BibliographicItem & { dateModified?: string })
            .dateModified;
          const metadata = await publicationMetadata(item, this.host);
          const sources = await this.extraction.inspectSources(
            metadata.publication,
          );
          const source = sources ? sourceSnapshot(sources) : undefined;
          const vocabularyCache =
            this.host.HistoryAutoTaggerSemantic!.cacheFor?.(engine) ??
            this.host.HistoryAutoTaggerSemantic!.cache;
          const vocabularyFingerprint = await cachedVocabularyFingerprint(
            vocabularyCache,
            settings,
            engine,
          );
          const cached = prior.find(
            (r) =>
              r.libraryID === item.libraryID &&
              r.key === item.key &&
              r.configuration === configuration &&
              vocabularyFingerprint !== undefined &&
              r.vocabularyFingerprint === vocabularyFingerprint &&
              r.epoch === embeddingEpoch(this.host.Prefs) &&
              r.metadataFingerprint === metadataFingerprint(metadata) &&
              source?.complete &&
              r.sourceFingerprint === source.fingerprint,
          );
          if (cached && !regenerate) {
            counts.previous++;
            completed.push({ ...cached, dateModified: stamp });
          } else {
            const document = await this.extraction.extract(
              metadata.publication,
              this.options(parent, cancel, true),
            );
            const passages = makePassages(metadata, document);
            const inputs = passages
              .filter(
                (p) =>
                  p.source?.retrievalEligible !== false &&
                  ["title", "abstract", "body"].includes(p.kind),
              )
              .map((p) => p.text);
            const protectedCache = retainedDocumentCache(
              cache,
              inputs,
              regenerate,
            );
            const result = await nativeSemanticRetrieval(
              this.host,
              settings,
              protectedCache,
            ).prepare(engine, passages, cancel, (text) =>
              progress?.changeHeadline(text),
            );
            cancel.check();
            if (
              (item as BibliographicItem & { dateModified?: string })
                .dateModified !== stamp
            )
              throw new Error(
                "Publication changed during embedding preparation.",
              );
            const saved = (await cache.read()) as
              | { entries?: { input: string }[] }
              | undefined;
            const durable = new Set(saved?.entries?.map((e) => e.input));
            const durableVocabulary = await cachedVocabularyFingerprint(
              vocabularyCache,
              settings,
              engine,
            );
            const complete =
              source?.complete === true &&
              durableVocabulary !== undefined &&
              result.diagnostics.status === "success" &&
              !result.diagnostics.cacheWriteFailed &&
              !result.diagnostics.documentCache?.writeFailed &&
              inputs.every((input) => durable.has(input)) &&
              document.attachments?.some((a) => a.status === "processed") &&
              !document.incomplete &&
              !document.attachments.some(
                (a) =>
                  a.attachment.format !== "unsupported" &&
                  ["failed", "skipped"].includes(a.status),
              );
            if (complete) {
              if (result.diagnostics.documentCache?.embedded) counts.newly++;
              else counts.previous++;
              completed.push({
                id: item.id,
                libraryID: item.libraryID,
                key: item.key,
                dateModified: (
                  item as BibliographicItem & { dateModified?: string }
                ).dateModified,
                sourceIDs: document.attachments!.map((a) => a.attachment.id),
                configuration,
                vocabularyFingerprint: durableVocabulary,
                sourceFingerprint: source?.complete
                  ? source.fingerprint
                  : undefined,
                metadataFingerprint: metadataFingerprint(metadata),
                epoch: embeddingEpoch(this.host.Prefs),
              });
            } else if (
              result.diagnostics.status === "success" ||
              inputs.some((input) => durable.has(input))
            )
              counts.partial++;
            else counts.failed++;
          }
        } catch {
          cancel.check();
          counts.failed++;
        }
        // Each publication is a recovery boundary. Reselecting the saved job's
        // publications rechecks durable caches and skips compatible work.
        const epoch = embeddingEpoch(this.host.Prefs);
        expectedEpoch = epoch;
        this.host.Prefs.set(
          EMBEDDING_INDEX,
          JSON.stringify({
            version: 1,
            rows: [
              ...prior.filter((r) => r.epoch === epoch && !attempted.has(r.id)),
              ...completed.map((r) => ({ ...r, epoch })),
            ],
          }),
          true,
        );
        checkpoint("running");
      }
      checkpoint("completed");
    } catch (error) {
      saveCheckpoint?.("interrupted");
      this.prompt.alert(
        parent,
        TITLE,
        cancel.stopped
          ? "Embedding preparation interrupted. Completed vectors remain cached; rerun Generate embeddings to resume."
          : error instanceof Error
            ? error.message
            : "Embedding preparation failed.",
      );
    } finally {
      progress?.close();
      this.run = undefined;
      this.prompt.alert(
        parent,
        TITLE,
        `Embedding preparation: ${counts.newly} newly embedded; ${counts.previous} previously embedded; ${counts.partial} partially embedded; ${counts.failed} failed; ${items.length - counts.newly - counts.previous - counts.partial - counts.failed} unprocessed. Partial coverage can indicate insufficient cache capacity; increase the document cache limit in settings. Classification results and tags were preserved.`,
      );
    }
  }

  private options(
    parent: Window | null,
    cancel: Cancellation,
    unattended = false,
    policy: LargeDocumentPolicy = readLargeDocumentPolicy(this.host.Prefs),
  ): DocumentOptions {
    return {
      signal: cancel,
      unattended,
      choose: (candidates) => {
        if (unattended) return candidates[0] ?? null;
        const selected = { value: 0 };
        const accepted = this.prompt.select?.(
          parent,
          TITLE,
          "Choose one locally available document for analysis.",
          candidates.map(
            (c) => c.format.toUpperCase() + " — " + attachmentLabel(c),
          ),
          selected,
        );
        return accepted ? (candidates[selected.value] ?? null) : null;
      },
      confirmLarge: (candidate) =>
        largeDocumentConfirmation(
          policy,
          unattended,
          () =>
            this.prompt.confirm?.(
              parent,
              TITLE,
              `Large ${candidate.format.toUpperCase()} attachment. Read its local embedded text?`,
            ) ?? false,
        ),
    };
  }

  async classify(
    parent: Window | null,
    items: readonly BibliographicItem[],
    engine: VocabularyEngine,
    rejected: string[] = [],
  ): Promise<void> {
    if (this.busy) return;
    this.lastEngine = engine;
    if (!items.length && !rejected.length) return;
    // Every selection is a durable batch, including a single publication.
    return this.classifyBatch(parent, [...items], engine, rejected);
  }

  private recordExtractedSources(
    entry: BatchEntry,
    document: import("../document/types.ts").DocumentEvidence,
  ) {
    entry.history ??= {};
    entry.history.sourceSnapshot = document.attachments
      ? sourceSnapshot(document.attachments.map((a) => a.attachment))
      : undefined;
  }

  private async captureSourceContext(
    entry: BatchEntry,
    item: BibliographicItem,
  ) {
    let snapshot: SourceSnapshot | undefined;
    try {
      const candidates = await this.extraction.inspectSources(
        publicationIdentity(item),
      );
      if (candidates) snapshot = sourceSnapshot(candidates);
    } catch {
      /* Freshness remains unknown; extraction has its existing fallback. */
    }
    entry.history ??= {};
    if (
      !snapshot?.complete ||
      (entry.history.sourceSnapshot &&
        snapshot.fingerprint !== entry.history.sourceSnapshot.fingerprint)
    )
      entry.history.outdated = true;
  }

  private retainedReview(
    batch: Batch,
    entry: BatchEntry,
    parent: Window | null,
  ) {
    const persist = () => {
      void this.saveBatch(batch).catch(() =>
        this.prompt.alert(
          parent,
          TITLE,
          "Could not save review/application history. Keep this window open and retry.",
        ),
      );
    };
    return {
      compare: parent
        ? () =>
            this.managerFor(parent).compare(parent, batch.id, [
              `${entry.libraryID}:${entry.key}`,
            ])
        : undefined,
      manage: parent
        ? () => this.tagManagement(parent, [], { batch, entries: [entry] })
        : undefined,
      exportDiagnostics: parent
        ? () => this.exportCompact(batch, [entry], parent, "single")
        : undefined,
      snapshot: entry.review,
      changed: (snapshot: import("../review/state.ts").ReviewedProposal) => {
        entry.review = snapshot;
        persist();
      },
      applied: (
        delta: number,
        labels?: readonly string[],
        action?: "apply" | "undo",
      ) => {
        recordApplication(entry, delta, labels, action);
        persist();
      },
    };
  }
  private async exportCompact(
    batch: Batch,
    entries: BatchEntry[],
    parent: Window,
    scope: DiagnosticScope = "selected",
  ) {
    const storage = this.host.HistoryAutoTaggerBatches;
    if (!storage) throw new Error("Export storage is unavailable.");
    const selected = [...diagnosticEntries(batch, scope, entries)];
    try {
      const destination = await storage.export(
        `${batch.id}-compact-diagnostics-${scope}.json`,
        compactDiagnosticReport(batch, selected, storage, scope),
        parent,
      );
      if (destination)
        this.prompt.alert(
          parent,
          TITLE,
          `Compact Diagnostics saved to ${destination}`,
        );
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.prompt.alert(
        parent,
        TITLE,
        `Compact Diagnostics export failed. ${detail}`,
      );
    }
  }
  private resolveHistoryItem(entry: BatchEntry) {
    const item =
      this.host.Items?.getByLibraryAndKey?.(entry.libraryID, entry.key) ??
      this.host.Items?.get(entry.id);
    return item?.libraryID === entry.libraryID &&
      item.key === entry.key &&
      !item.deleted
      ? item
      : undefined;
  }
  private async confirmHistoricalApplication(
    entry: BatchEntry,
    parent: Window,
    jobID?: string,
  ) {
    const summary = (
      await this.host.HistoryAutoTaggerBatches?.summaries?.()
    )?.find((j) => j.id === jobID);
    if (
      summary?.entries.some(
        (e) =>
          e.libraryID === entry.libraryID && e.key === entry.key && e.outdated,
      )
    )
      entry.history = { ...entry.history, outdated: true };
    const item = this.resolveHistoryItem(entry);
    if (!item || item.id !== entry.id)
      throw new Error(
        "Original publication is inaccessible; this history is read-only.",
      );
    const changes = historicalChanges(
      entry,
      await publicationMetadata(item, this.host),
      historyConfiguration(
        this.host,
        this.host.HistoryAutoTaggerVocabularies?.catalog.active().identity ??
          this.lastEngine?.identity,
      ),
      (item as BibliographicItem & { dateModified?: string }).dateModified,
    );
    if (
      changes.length &&
      !this.prompt.confirm?.(
        parent,
        TITLE,
        changes.join("\n") +
          "\nApply this historical proposal after explicit review anyway? Attachment contents have not been re-extracted or revalidated.",
      )
    )
      throw new Error(
        "Historical application canceled. Reclassify to refresh this proposal.",
      );
    return item;
  }

  private comparisonActions(parent: Window): ComparisonActions {
    const storage = this.host.HistoryAutoTaggerBatches!;
    const engine = () => {
      const active =
        this.host.HistoryAutoTaggerVocabularies?.catalog.active() ??
        this.lastEngine;
      if (!active) throw new Error("Active vocabulary unavailable.");
      return active;
    };
    const service = new ComparisonService(storage, engine);
    return {
      label: (id, fingerprint) =>
        (
          this.host.HistoryAutoTaggerVocabularies?.catalog.resolve(
            fingerprint ?? "",
          ) ??
          (engine().identity.fingerprint === fingerprint ? engine() : undefined)
        )?.get(id)?.label ?? id,
      dimensionLabel: (id) =>
        engine().vocabulary.facets.find((f) => f.id === id)?.name ?? id,
      summaries: () => storage.summaries?.() ?? Promise.resolve([]),
      saved: () => storage.comparisons?.list() ?? Promise.resolve([]),
      load: (a, b, scope) => service.load(a, b, scope),
      save: async (c, scope) => {
        await service.save(c, scope);
      },
      delete: (id) =>
        storage.comparisons?.delete(id) ??
        Promise.reject(new Error("Comparison persistence unavailable.")),
      export: async (name, chunks) => {
        await storage.export(name, chunks, parent);
      },
      preview: async (c, strategy, keys) => {
        const tags = this.host.HistoryAutoTaggerTags;
        if (!tags || !this.rootURI)
          throw new Error("Phase 6B tag management unavailable.");
        const prepared = await service.prepare(
          c,
          strategy,
          keys,
          tags,
          async (entry) => {
            const item = this.resolveHistoryItem(entry);
            if (
              !item ||
              item.id !== entry.id ||
              !entry.history?.metadataFingerprint ||
              entry.history.outdated
            )
              throw new Error("Publication is stale or inaccessible.");
            const metadata = await publicationMetadata(item, this.host);
            if (
              metadataFingerprint(metadata) !==
              entry.history.metadataFingerprint
            )
              throw new Error("Publication metadata changed.");
            const sources = await this.extraction.inspectSources(
              metadata.publication,
            );
            if (
              !sources ||
              !entry.history.sourceSnapshot?.complete ||
              sourceSnapshot(sources).fingerprint !==
                entry.history.sourceSnapshot.fingerprint
            )
              throw new Error(
                "Source attachments changed or cannot be verified.",
              );
          },
          this.pluginVersion,
          () => this.statisticsBusy,
        );
        const note = `${prepared.selected} selected publications; ${prepared.operation.targets.length} eligible; ${prepared.exclusions.length} excluded for incomplete/incompatible results, conflicts or source changes. These are actual current Zotero tag changes. Proposed-set differences are shown separately in Comparison. ${prepared.exclusions.slice(0, 10).join(" ")}`;
        const window = await openTagManagement(
          parent,
          this.rootURI,
          tags,
          prepared.operation.targets,
          this.prompt,
          {
            initialOperation: prepared.operation,
            comparisonNotice: note,
            proposals: async () => {
              throw new Error(
                "Use the comparison’s prepared operation or create a fresh comparison preview.",
              );
            },
            changed: async () => {
              await this.refreshTagIssues();
              this.manager?.refresh();
            },
            export: async (name, chunks) => {
              await storage.export(name, chunks, parent);
            },
            importSnapshot: () =>
              this.host.HistoryAutoTaggerImportTags?.(parent) ??
              Promise.reject(new Error("Import unavailable.")),
          },
        );
        this.batchWindows.add(window);
      },
    };
  }

  private managerFor(parent: Window) {
    if (!this.rootURI || !this.host.HistoryAutoTaggerBatches)
      throw new Error("Classification history is unavailable.");
    if (!this.manager) {
      const storage = this.host.HistoryAutoTaggerBatches;
      this.manager = new ClassificationManager({
        rootURI: this.rootURI,
        comparisons: this.comparisonActions(parent),
        statistics: this.host.HistoryAutoTaggerStatistics
          ? () => this.host.HistoryAutoTaggerStatistics!.open(parent)
          : undefined,
        storage,
        prompt: this.prompt,
        tagIssue: () => this.tagIssue,
        active: () => (this.queue ? this.activeManagerJob : undefined),
        tags: this.host.HistoryAutoTaggerTags
          ? () => this.tagManagement(parent, [])
          : undefined,
        applicationRevision: () =>
          this.host.HistoryAutoTaggerTags?.changeVersion ?? 0,
        applicationState: (e, id) =>
          this.host.HistoryAutoTaggerTags?.cachedState(e.libraryID, e.key, id),
        load: async (id) => {
          const queue = this.queue?.batch.id === id ? this.queue : undefined;
          const batch = queue?.batch ?? (await storage.load?.(id));
          if (!batch)
            throw new Error("Saved results are missing or unreadable.");
          const fallback =
            this.host.HistoryAutoTaggerVocabularies?.catalog.active() ??
            this.lastEngine;
          if (!fallback) throw new Error("Original vocabulary is unavailable.");
          return this.prepareManagerJob(
            parent,
            batch,
            this.historicalEngine(batch, fallback),
            queue,
          );
        },
      });
      this.batchWindows.add(this.manager);
    }
    return this.manager;
  }

  async classificationManager(parent: Window | null) {
    if (!parent) return;
    try {
      await this.refreshTagIssues();
      await this.managerFor(parent).open(parent);
    } catch (error) {
      this.prompt.alert(
        parent,
        TITLE,
        error instanceof Error
          ? error.message
          : "Classification Manager unavailable.",
      );
    }
  }
  async savedBatches(parent: Window | null, engine?: VocabularyEngine) {
    if (engine) this.lastEngine = engine;
    if (parent) {
      await this.refreshTagIssues();
      await this.managerFor(parent).open(parent, "history");
    }
  }

  private historicalEngine(
    batch: Batch,
    fallback: VocabularyEngine,
  ): VocabularyEngine {
    const identities = batch.entries.flatMap((e) =>
      e.proposal?.result.vocabularyIdentity
        ? [e.proposal.result.vocabularyIdentity]
        : e.history?.vocabulary
          ? [e.history.vocabulary]
          : [],
    );
    const fingerprint =
      batch.queue?.snapshot.vocabulary.fingerprint ??
      identities[0]?.fingerprint;
    if (!fingerprint) {
      if (
        this.host.HistoryAutoTaggerVocabularies &&
        fallback.identity.id !== "builtin-history"
      )
        return this.host.HistoryAutoTaggerVocabularies.catalog.builtin;
      return fallback;
    }
    if (identities.some((i) => i.fingerprint !== fingerprint))
      throw new Error(
        "History uses multiple vocabulary snapshots; review separately.",
      );
    const engine =
      this.host.HistoryAutoTaggerVocabularies?.catalog.resolve(fingerprint) ??
      (fallback.identity.fingerprint === fingerprint ? fallback : undefined);
    if (!engine)
      throw new Error(
        "The vocabulary definition snapshot for this history is unavailable; it cannot be reinterpreted using the active vocabulary.",
      );
    return engine;
  }

  private async manageResultSelection(
    parent: Window,
    batch: Batch,
    entries: BatchEntry[],
  ) {
    if (
      entries.some((entry) => !entry.proposal && entry.previousClassification)
    ) {
      const items = entries
        .map((entry) => this.resolveHistoryItem(entry))
        .filter((item): item is BibliographicItem => !!item);
      if (!items.length)
        throw new Error("Selected publications are unavailable.");
      return this.tagManagement(parent, items);
    }
    if (
      this.host.HistoryAutoTaggerBatches?.load &&
      !(await this.host.HistoryAutoTaggerBatches.load(batch.id))
    )
      throw new Error(
        "Saved results were removed or expired. Reopen an available classification from History.",
      );
    return this.tagManagement(parent, [], { batch, entries });
  }

  private async prepareManagerJob(
    parent: Window,
    batch: Batch,
    engine: VocabularyEngine,
    queue?: BatchQueue,
  ) {
    for (const entry of batch.entries)
      if (entry.proposal && !entry.history?.tags)
        entry.history = {
          ...entry.history,
          tags: entry.proposal.result.terms
            .filter((t) => ["direct", "inherited"].includes(t.status))
            .map((t) => ({
              id: t.termId,
              label: engine.get(t.termId)?.label ?? t.termId,
              origin: t.status,
            })),
        };
    let lastBulkOperation: string | undefined;
    let lastBulkKeys: string[] | undefined;
    const actions: BatchActions = {
      bulkApplicationKeys: () => lastBulkKeys,
      acceptAllApply:
        this.host.HistoryAutoTaggerTags &&
        this.host.HistoryAutoTaggerBatches?.load
          ? async (progress) => {
              if (this.busy || !batch.finished)
                throw new Error("Wait until processing finishes.");
              if (
                [...this.openBatchReviews.keys()].some((key) =>
                  key.startsWith(batch.id + ":"),
                )
              )
                throw new Error(
                  "Close individual reviews before bulk acceptance.",
                );
              this.bulkRunning = true;
              try {
                const saved = await this.host.HistoryAutoTaggerBatches?.load?.(
                  batch.id,
                );
                if (!saved?.finished)
                  throw new Error(
                    "Completed results must be durably saved before application.",
                  );
                const vocabulary = this.historicalEngine(saved, engine);
                const candidates: BatchEntry[] = [];
                for (const entry of saved.entries) {
                  if (
                    !entry.proposal ||
                    !entry.metadata ||
                    entry.history?.outdated ||
                    attentionReason(entry) ||
                    [
                      "Failed",
                      "Canceled or not processed",
                      "Queued",
                      "Processing",
                    ].includes(entry.status)
                  )
                    continue;
                  try {
                    const item = this.resolveHistoryItem(entry);
                    if (!item) continue;
                    const current = await publicationMetadata(item, this.host);
                    if (
                      !entry.history?.metadataFingerprint ||
                      metadataFingerprint(current) !==
                        entry.history.metadataFingerprint
                    )
                      continue;
                    if (entry.history.sourceSnapshot) {
                      const sources = await this.extraction.inspectSources(
                        current.publication,
                      );
                      if (
                        !sources ||
                        sourceSnapshot(sources).fingerprint !==
                          entry.history.sourceSnapshot.fingerprint
                      )
                        continue;
                    }
                    await this.host.HistoryAutoTaggerTags!.api.validateTarget?.(
                      {
                        publication: current.publication,
                      },
                    );
                    await this.host.HistoryAutoTaggerTags!.api.snapshot(
                      current.publication,
                    );
                    candidates.push(entry);
                  } catch {
                    /* Ineligible publications are excluded, never force-applied. */
                  }
                }
                this.applying = true;
                try {
                  for (let i = 0; i < candidates.length; i += 25) {
                    const chunk = candidates.slice(i, i + 25);
                    acceptValidProposals(chunk, vocabulary);
                    for (const entry of chunk)
                      await this.saveBatch(saved, entry);
                    progress(
                      `Saving accepted classifications: ${Math.min(i + 25, candidates.length)} / ${candidates.length}`,
                    );
                  }
                  for (const entry of saved.entries) {
                    const current = batch.entries.find(
                      (e) =>
                        e.libraryID === entry.libraryID && e.key === entry.key,
                    );
                    if (current) current.review = entry.review;
                  }
                } finally {
                  this.applying = false;
                }
                const accepted = candidates.filter(
                  (e) => e.review?.acceptedTermIds.length,
                );
                if (!accepted.length)
                  throw new Error(
                    "No eligible validated classifications are available to apply.",
                  );
                await this.tagManagement(
                  parent,
                  [],
                  { batch: saved, entries: accepted },
                  {
                    progress,
                    completed: (id) => {
                      lastBulkOperation = id;
                      lastBulkKeys = accepted.map(
                        (e) => `${e.libraryID}:${e.key}`,
                      );
                    },
                  },
                );
                if (
                  accepted.every(
                    (e) =>
                      this.host.HistoryAutoTaggerTags!.cachedState(
                        e.libraryID,
                        e.key,
                        batch.id,
                      ) === "Applied",
                  )
                )
                  lastBulkKeys = accepted.map((e) => `${e.libraryID}:${e.key}`);
                for (const entry of batch.entries)
                  entry.applicationState =
                    this.host.HistoryAutoTaggerTags!.cachedState(
                      entry.libraryID,
                      entry.key,
                      batch.id,
                    ) ?? entry.applicationState;
              } finally {
                this.bulkRunning = false;
              }
            }
          : undefined,
      undoAllApply: this.host.HistoryAutoTaggerTags
        ? async (progress) => {
            if (this.busy) throw new Error("Wait for current work to finish.");
            if (!lastBulkOperation) {
              await this.tagManagement(parent, []);
              return;
            }
            const manager = this.host.HistoryAutoTaggerTags!;
            this.applying = true;
            try {
              progress("Preparing verified undo preview…");
              const undo = await manager.undo(lastBulkOperation);
              if (
                !this.prompt.confirm?.(
                  parent,
                  TITLE,
                  `Undo this batch application? Add ${undo.counts.add}; remove ${undo.counts.remove}; preserve ${undo.counts.preserve}. Manual and newer edits remain protected.`,
                )
              )
                return;
              const result = await manager.execute(undo.id);
              progress(
                result.state === "completed"
                  ? "Batch tag application undone."
                  : "Undo needs attention; open Tag Application History.",
              );
              for (const entry of batch.entries)
                entry.applicationState =
                  manager.cachedState(entry.libraryID, entry.key, batch.id) ??
                  entry.applicationState;
            } finally {
              this.applying = false;
            }
          }
        : undefined,
      compare: (entries) =>
        this.managerFor(parent).compare(
          parent,
          batch.id,
          entries?.map((e) => `${e.libraryID}:${e.key}`),
        ),
      anotherModel: async (entries) => {
        const items = entries
          .map((e) => this.resolveHistoryItem(e))
          .filter((item): item is BibliographicItem => !!item);
        if (!items.length)
          throw new Error("Selected publications are unavailable.");
        await this.classifyWithAnotherModel(
          parent,
          items,
          this.host.HistoryAutoTaggerVocabularies?.catalog.active() ?? engine,
        );
      },
      reclassify: async (entries) => {
        if (this.busy)
          throw new Error(
            "Finish or cancel the current classification before starting another run.",
          );
        const items = entries
          .map((e) => this.resolveHistoryItem(e))
          .filter((item): item is BibliographicItem => !!item);
        if (!items.length)
          throw new Error("Selected publications are unavailable.");
        await this.classify(
          parent,
          items,
          this.host.HistoryAutoTaggerVocabularies?.catalog.active() ?? engine,
        );
      },
      applicationState: (entry) =>
        this.host.HistoryAutoTaggerTags?.cachedState(
          entry.libraryID,
          entry.key,
          batch.id,
        ) ?? entry.applicationState,
      accept: async (entries) => {
        if (this.busy)
          throw new Error(
            "Wait until classification finishes before accepting batch proposals.",
          );
        if (
          [...this.openBatchReviews.keys()].some((k) =>
            k.startsWith(batch.id + ":"),
          )
        )
          throw new Error(
            "Close individual reviews for this batch before changing bulk decisions.",
          );
        if (
          !this.prompt.confirm?.(
            parent,
            TITLE,
            `Accept validated, unambiguous proposals for ${entries.length} selected publications? Explicit rejections and uncertainty remain unchanged. No tags will be applied.`,
          )
        )
          return;
        this.applying = true;
        let accepted = 0,
          skipped = 0;
        try {
          for (let start = 0; start < entries.length; start += 25) {
            const chunk = entries.slice(start, start + 25),
              result = acceptValidProposals(chunk, engine);
            accepted += result.accepted;
            skipped += result.skipped;
            if (batch.queue)
              for (const entry of chunk) await this.saveBatch(batch, entry);
            this.manager?.message(
              `Saving review decisions: ${Math.min(entries.length, start + 25)} / ${entries.length} publications. No tags applied.`,
            );
            await new Promise<void>((resolve) => setTimeout(resolve, 0));
          }
          if (!batch.queue) await this.saveBatch(batch);
          this.manager?.message(
            `Accepted decisions saved for ${accepted} publications; ${skipped} retained for individual attention. No tags applied.`,
          );
        } finally {
          this.applying = false;
        }
      },
      manage: this.host.HistoryAutoTaggerTags
        ? (entries) => this.manageResultSelection(parent, batch, entries)
        : undefined,
      resume: batch.queue
        ? async (retry = false) => {
            if (this.busy)
              throw new Error("A classification worker is already active.");
            const durable = await this.host.HistoryAutoTaggerBatches!.load!(
              batch.id,
            );
            if (!durable?.queue) throw new Error("Durable queue unavailable.");
            await this.resumeBatch(parent, durable, engine, retry);
          }
        : undefined,
      cancel: batch.queue
        ? async () => {
            if (this.busy)
              throw new Error(
                "Use the active batch window to cancel running work.",
              );
            batch.queue!.state = "cancelled";
            batch.finished = true;
            batch.completedAt = new Date().toISOString();
            await this.saveBatch(batch);
          }
        : undefined,
      review: async (entry) => {
        if (!entry.proposal || !entry.metadata) return;
        const key = batch.id + ":" + entry.libraryID + ":" + entry.key;
        if (this.openBatchReviews.has(key)) return;
        const item = this.resolveHistoryItem(entry);
        let prepared: PreparedApplication | undefined;
        const review = await openReviewWindow(
          parent,
          this.rootURI!,
          () => {},
          (closed) => {
            prepared?.dispose();
            this.openBatchReviews.delete(key);
            if (closed) this.reviews.delete(closed);
          },
          this.copyTags,
        );
        this.openBatchReviews.set(key, review);
        this.reviews.add(review);
        try {
          const changes = item
            ? historicalChanges(
                entry,
                await publicationMetadata(item, this.host),
                historyConfiguration(
                  this.host,
                  this.host.HistoryAutoTaggerVocabularies?.catalog.active()
                    .identity ?? this.lastEngine?.identity,
                ),
                (item as BibliographicItem & { dateModified?: string })
                  .dateModified,
              )
            : ["Publication is missing or inaccessible; review is read-only."];
          if (changes.length)
            this.prompt.alert(
              parent,
              TITLE,
              changes.join("\n") +
                "\nAttachment contents were not re-extracted; no inference was requested.",
            );
          if (item && item.id === entry.id) {
            prepared = await this.prepareApplication?.(
              entry.metadata.publication,
              engine,
              { classificationID: batch.id },
            );
          }
          const create = prepared?.create;
          review.show(
            entry.proposal,
            entry.metadata,
            item ? await existingItemTags(item) : [],
            engine,
            create
              ? (state) => {
                  const application = create(state);
                  const preview = application.preview.bind(application);
                  application.preview = async () => {
                    await this.confirmHistoricalApplication(
                      entry,
                      parent,
                      batch.id,
                    );
                    return preview();
                  };
                  const apply = application.apply.bind(application);
                  application.apply = async (plan) => {
                    await this.confirmHistoricalApplication(
                      entry,
                      parent,
                      batch.id,
                    );
                    return apply(plan);
                  };
                  return application;
                }
              : undefined,
            this.retainedReview(batch, entry, parent),
          );
        } catch (error) {
          review.fail(
            error instanceof Error ? error.message : "Review unavailable.",
          );
        }
      },
      apply: async (entries) => {
        if (this.host.HistoryAutoTaggerTags)
          return this.manageResultSelection(parent, batch, entries);
        if (this.busy)
          throw new Error(
            "Wait until classification finishes before applying tags.",
          );
        if (
          [...this.openBatchReviews.keys()].some((k) =>
            k.startsWith(batch.id + ":"),
          )
        )
          throw new Error(
            "Close this batch’s individual reviews before applying tags to multiple publications. Decisions are retained.",
          );
        const approved = entries.filter(
          (e) => e.proposal && e.metadata && e.review?.acceptedTermIds.length,
        );
        if (!approved.length)
          throw new Error(
            "Select reviewed publications with explicitly approved classifications.",
          );
        if (
          !this.prompt.confirm?.(
            parent,
            TITLE,
            `Apply explicitly approved classifications to ${approved.length} selected publications? Existing tags are preserved. Unapproved proposals will not be applied.`,
          )
        )
          return;
        this.applying = true;
        try {
          for (const entry of approved) {
            let prepared: PreparedApplication | undefined;
            try {
              const item = await this.confirmHistoricalApplication(
                entry,
                parent,
                batch.id,
              );
              if (
                !item ||
                item.key !== entry.key ||
                item.libraryID !== entry.libraryID
              )
                throw new Error("Publication inaccessible.");
              const review = new ClassificationReview(
                engine,
                entry.proposal!.result,
                await existingItemTags(item),
              );
              for (const decision of ["rejected", "accepted"] as const)
                for (const d of entry.review!.decisions.filter(
                  (d) => d.decision === decision,
                ))
                  review.decide(
                    entry.metadata!.publication,
                    [d.termId],
                    d.decision,
                  );
              prepared = await this.prepareApplication?.(
                entry.metadata!.publication,
                engine,
                { classificationID: batch.id },
              );
              if (!prepared) throw new Error("Application unavailable.");
              const application = prepared.create(review),
                plan = await application.preview();
              const receipt = await application.apply(plan);
              recordApplication(
                entry,
                receipt.added.length,
                receipt.added,
                "apply",
              );
              await this.saveBatch(batch);
            } catch {
              this.prompt.alert(
                parent,
                TITLE,
                "Approved tags could not be applied to one selected publication. Other results remain available.",
              );
            } finally {
              prepared?.dispose();
            }
          }
        } finally {
          this.applying = false;
        }
      },
      export: async (entries, format, scope) => {
        if (!entries.length)
          throw new Error("Select at least one publication.");
        const selection = {
          value:
            format === "share-safe"
              ? 5
              : format === "compact"
                ? 4
                : format === "full"
                  ? 3
                  : 0,
        };
        if (
          !format &&
          !this.prompt.select?.(
            parent,
            TITLE,
            "Choose a reporting level. Compact and full developer diagnostics may contain private research material. Review share-safe reports before posting.",
            [
              "Export Classification History — JSON and Markdown",
              "Export Classification History — JSON",
              "Export Classification History — Markdown",
              "Export Full Developer Diagnostics (private research material)",
              "Export Compact Diagnostics (private research material)",
              "Export Share-Safe Support Diagnostics",
            ],
            selection,
          )
        )
          return;
        const storage = this.host.HistoryAutoTaggerBatches!;
        if (selection.value === 5) {
          await storage.export(
            "share-safe-diagnostics.json",
            shareSafeDiagnosticReport(batch, entries, storage),
            parent,
          );
          return;
        }
        if (selection.value === 4) {
          await this.exportCompact(
            batch,
            entries,
            parent,
            scope ??
              (entries.length === batch.entries.length
                ? "batch"
                : entries.length === 1
                  ? "single"
                  : "selected"),
          );
          return;
        }
        const report = compactBatch({ ...batch, entries });
        if (selection.value === 3) {
          const retained = await storage.diagnostics?.(batch.id);
          const detailed = entries.map((e) => ({
            ...e,
            proposal: e.proposal
              ? {
                  ...e.proposal,
                  diagnostics:
                    e.proposal.diagnostics ??
                    (retained?.[`${e.libraryID}:${e.key}`] as
                      | import("../classification/trace.ts").ClassificationDiagnostics
                      | undefined),
                }
              : undefined,
          }));
          if (!detailed.some((e) => e.proposal?.diagnostics))
            throw new Error(
              "Detailed diagnostics were not retained for these results. They cannot be recreated from compact history.",
            );
          await storage.export(
            batch.id + "-full-developer-diagnostics.json",
            jsonReport({ ...batch, entries: detailed }, engine),
            parent,
          );
        } else {
          if (selection.value !== 2)
            await storage.export(
              batch.id + "-classification-history.json",
              [JSON.stringify(report, null, 2)],
              parent,
            );
          if (selection.value !== 1)
            await storage.export(
              batch.id + "-classification-history.md",
              [historyMarkdown(report)],
              parent,
            );
        }
      },
    };
    const job: ManagerJob = {
      batch,
      queue,
      actions,
      live: queue ? this.liveProgress : undefined,
    };
    if (queue) this.activeManagerJob = job;
    return job;
  }

  private async batchWindow(
    parent: Window,
    batch: Batch,
    engine: VocabularyEngine,
    queue?: BatchQueue,
  ) {
    const job = await this.prepareManagerJob(parent, batch, engine, queue);
    const manager = this.managerFor(parent);
    manager.attach(job);
    await manager.open(parent);
    return { refresh: () => manager.refresh(), close: () => manager.close() };
  }

  async classifyWithAnotherModel(
    parent: Window | null,
    items: readonly BibliographicItem[],
    engine: VocabularyEngine,
  ) {
    if (this.busy || !parent || !items.length) return;
    const profiles = readProfiles(this.host.Prefs).profiles;
    const selected = { value: 0 };
    if (
      !this.prompt.select?.(
        parent,
        TITLE,
        "Choose a saved connection for this job. The globally active connection will stay unchanged.",
        profiles.map(
          (p) => `${p.connectionName} — ${p.modelIdentifier} (${p.provider})`,
        ),
        selected,
      )
    )
      return;
    const profile = profiles[selected.value];
    if (!profile) return;
    await this.classifyBatch(parent, [...items], engine, [], profile);
  }

  private async classifyBatch(
    parent: Window | null,
    items: BibliographicItem[],
    engine: VocabularyEngine,
    rejected: string[],
    selectedProfile?: ConnectionProfile,
  ) {
    if (!parent || !this.rootURI || !this.host.HistoryAutoTaggerBatches) {
      this.prompt.alert(
        parent,
        TITLE,
        "Batch storage or native window unavailable.",
      );
      return;
    }
    const cancel = new Cancellation();
    this.run = cancel;
    try {
      const storage = this.host.HistoryAutoTaggerBatches;
      if (!storage.summaries)
        throw new Error("History summary index unavailable.");
      const summaries = await storage.summaries();
      const configurationFingerprint = historyConfiguration(
        this.host,
        engine.identity,
        selectedProfile,
      );
      const alternateIndex = selectedProfile
        ? modelResults(summaries, modelIdentity(selectedProfile))
        : undefined;
      const plan = await openBatchSelectionWindow(
        parent,
        this.rootURI,
        this.host.Prefs,
        cancel,
        async (progress) => {
          if (alternateIndex) {
            const rows = [];
            for (const item of items) {
              cancel.check();
              const metadata = await publicationMetadata(item, this.host);
              const candidates = await this.extraction.inspectSources(
                metadata.publication,
              );
              rows.push(
                modelPreflight(
                  {
                    id: item.id,
                    libraryID: item.libraryID,
                    key: item.key,
                    title: item.getDisplayTitle(),
                  },
                  alternateIndex,
                  {
                    metadataFingerprint: metadataFingerprint(metadata),
                    source: candidates ? sourceSnapshot(candidates) : undefined,
                    configurationFingerprint,
                    revision: CLASSIFICATION_REVISION,
                  },
                ),
              );
              progress(rows.length, items.length);
              if (rows.length % 25 === 0)
                await new Promise<void>((r) => setTimeout(r, 0));
            }
            return rows;
          }
          return inspectSelection(
            items,
            summaries,
            async (item, previous) => {
              if (!previous) return {};
              const metadata = await publicationMetadata(item, this.host);
              const candidates = previous.entry.sourceSnapshot
                ? await this.extraction.inspectSources(metadata.publication)
                : undefined;
              return {
                metadataFingerprint: metadataFingerprint(metadata),
                source: candidates ? sourceSnapshot(candidates) : undefined,
                configurationFingerprint,
                revision: CLASSIFICATION_REVISION,
              };
            },
            () => cancel.check(),
            progress,
          );
        },
        selectedProfile
          ? `${selectedProfile.connectionName} — ${selectedProfile.modelIdentifier}`
          : undefined,
      );
      if (!plan) return;
      const selectedKeys = new Set(
        items.map((item) => `${item.libraryID}:${item.key}`),
      );
      const batch: Batch = {
        version: 1,
        preservedSources: selectedProfile
          ? summaries
              .filter((job) =>
                job.entries.some((e) =>
                  selectedKeys.has(`${e.libraryID}:${e.key}`),
                ),
              )
              .map((job) => job.id)
          : undefined,
        alternativeModel: !!selectedProfile,
        pluginVersion: this.pluginVersion,
        id: "batch-" + Date.now() + "-" + Math.random().toString(36).slice(2),
        timestamp: new Date().toISOString(),
        entries: selectionEntries(plan.decisions),
        rejected,
        elapsedMs: 0,
        finished: false,
        selection: {
          options: plan.options,
          counts: preflightCounts(plan.decisions),
        },
      };
      if (!plan.decisions.some((d) => d.process)) {
        batch.finished = true;
        batch.completedAt = new Date().toISOString();
        await this.saveBatch(batch);
        await this.batchWindow(parent, batch, engine);
        return;
      }
      const { settings, token } = selectedProfile
        ? connectionSnapshot(
            selectedProfile,
            this.host.HistoryAutoTaggerCredentials,
          )
        : activeConnection(this.host);
      assertSemanticAuthorization(this.host.Prefs);
      const target = endpoint(settings.apiBaseURL);
      if (
        target.lan &&
        settings.trustedEndpoint !== target.base &&
        !this.prompt.confirm?.(
          parent,
          TITLE,
          `Send selected publication metadata and excerpts to ${settings.connectionName} (${settings.apiBaseURL}) for this batch?${target.encrypted ? "" : " HTTP is unencrypted, including tokens."}`,
        )
      )
        return;
      let embeddingSettings:
        | ReturnType<typeof readSemanticSettings>
        | undefined;
      let semantic: SemanticRetrieval | undefined;
      try {
        const config = readSemanticSettings(this.host.Prefs);
        embeddingSettings = config;
        if (config.enabled) {
          const endpointInfo = endpoint(config.apiBaseURL);
          if (
            endpointInfo.lan &&
            config.trustedEndpoint !== endpointInfo.base &&
            !this.prompt.confirm?.(
              parent,
              TITLE,
              `Send vocabulary descriptions and selected publication passages to ${config.apiBaseURL} for this batch?${endpointInfo.encrypted ? "" : " HTTP is unencrypted, including tokens."}`,
            )
          )
            throw new Error("Permission unavailable.");
          semantic = nativeSemanticRetrieval(this.host, config);
        }
      } catch {
        semantic = {
          prepare: async () => ({
            matches: new Map(),
            diagnostics: {
              ...disabledSemantic(),
              enabled: true,
              status: "fallback",
              failureStage: "configuration",
              error: "Embedding settings or endpoint permission unavailable.",
            },
          }),
        };
      }
      const admissionLimits = readAdmissionLimits(this.host.Prefs);
      const diagnostics =
        this.host.Prefs.get(PREF_PREFIX + "developerDiagnostics", true) ===
        true;
      batch.configuration = {
        inference: settings,
        embedding: embeddingSettings,
        admission: admissionLimits,
      };
      batch.queue = {
        version: 1,
        state: "queued",
        snapshot: queueSnapshot({
          inference: settings,
          embedding: embeddingSettings ?? readSemanticSettings(this.host.Prefs),
          admission: admissionLimits,
          vocabulary: engine.identity,
          revision: CLASSIFICATION_REVISION,
          configurationFingerprint,
          diagnostics,
          largeDocumentPolicy: readLargeDocumentPolicy(this.host.Prefs),
        }),
      };
      const selectedItems = new Map(items.map((item) => [item.id, item]));
      for (const entry of batch.entries)
        entry.history = {
          ...entry.history,
          configurationFingerprint,
          modelIdentity: modelIdentity(settings),
          methodFingerprint: methodFingerprint(this.host, settings),
          classificationRevision: CLASSIFICATION_REVISION,
          vocabulary: engine.identity,
          dateModified: (
            selectedItems.get(entry.id) as
              | (BibliographicItem & { dateModified?: string })
              | undefined
          )?.dateModified,
        };
      await this.saveBatch(batch);
      await this.executeBatch(parent, batch, engine, settings, token, semantic);
    } catch {
      this.prompt.alert(
        parent,
        TITLE,
        "Batch stopped because its configuration, interface or result storage was unavailable. Retained results can be reopened from the item menu.",
      );
    } finally {
      this.queue = undefined;
      this.run = undefined;
    }
  }

  private currentQueueSnapshot(
    engine: VocabularyEngine,
    selected?: ConnectionProfile,
  ): QueueSnapshot {
    const { settings } = selected
      ? connectionSnapshot(selected, this.host.HistoryAutoTaggerCredentials)
      : activeConnection(this.host);
    return queueSnapshot({
      largeDocumentPolicy: readLargeDocumentPolicy(this.host.Prefs),
      inference: settings,
      embedding: readSemanticSettings(this.host.Prefs),
      admission: readAdmissionLimits(this.host.Prefs),
      vocabulary: engine.identity,
      revision: CLASSIFICATION_REVISION,
      configurationFingerprint: historyConfiguration(
        this.host,
        engine.identity,
      ),
      diagnostics:
        this.host.Prefs.get(PREF_PREFIX + "developerDiagnostics", true) ===
        true,
    });
  }

  private async resumeBatch(
    parent: Window,
    batch: Batch,
    engine: VocabularyEngine,
    retry: boolean,
  ) {
    const snapshot = batch.queue!.snapshot;
    if (
      batch.alternativeModel &&
      !readProfiles(this.host.Prefs).profiles.some(
        (p) => p.id === snapshot.inference.id,
      )
    )
      throw new Error(
        "Restore the saved connection profile before resuming this job.",
      );
    const conflict = resumeConflict(
      snapshot,
      this.currentQueueSnapshot(
        engine,
        batch.alternativeModel
          ? readProfiles(this.host.Prefs).profiles.find(
              (p) => p.id === snapshot.inference.id,
            )
          : undefined,
      ),
    );
    if (conflict) throw new Error(conflict);
    const { settings, token } = connectionSnapshot(
      snapshot.inference,
      this.host.HistoryAutoTaggerCredentials,
    );
    // No discovery/probe requests on resume. Semantic retrieval retains its existing
    // lazy offline cache path and secure endpoint-bound credential lookup.
    const semantic = snapshot.embedding.enabled
      ? nativeSemanticRetrieval(this.host, snapshot.embedding)
      : undefined;
    const referenced =
      retry &&
      (
        (await this.host.HistoryAutoTaggerBatches?.comparisons?.list()) ?? []
      ).some((c) =>
        [c.original, c.alternative, ...(c.sources ?? [])].includes(batch.id),
      );
    const dependency =
      retry &&
      ((await this.host.HistoryAutoTaggerBatches?.summaries?.()) ?? []).some(
        (job) => job.preservedSources?.includes(batch.id),
      );
    if (retry && (batch.alternativeModel || referenced || dependency)) {
      batch = JSON.parse(JSON.stringify(batch)) as Batch;
      const oldID = batch.id;
      batch.preservedSources = [
        ...new Set([...(batch.preservedSources ?? []), oldID]),
      ];
      batch.id =
        "batch-" + Date.now() + "-" + Math.random().toString(36).slice(2);
      batch.timestamp = new Date().toISOString();
      batch.entries = batch.entries
        .filter(
          (e) =>
            e.status === "Failed" ||
            e.status === "Incomplete" ||
            e.status === "Canceled or not processed" ||
            e.infrastructureFailure,
        )
        .map((e) => ({
          id: e.id,
          libraryID: e.libraryID,
          key: e.key,
          title: e.title,
          status: "Queued",
          applied: 0,
          previousClassification: { jobID: oldID, status: e.status },
          history: {
            modelIdentity: modelIdentity(snapshot.inference),
            methodFingerprint: e.history?.methodFingerprint,
            configurationFingerprint: snapshot.configurationFingerprint,
          },
        }));
      batch.finished = false;
      batch.completedAt = undefined;
      batch.queue!.state = "queued";
      await this.saveBatch(batch);
    } else if (retry) retryFailures(batch);
    await this.executeBatch(parent, batch, engine, settings, token, semantic);
  }

  private async executeBatch(
    parent: Window,
    batch: Batch,
    engine: VocabularyEngine,
    settings: import("../llm/settings.ts").ModelSettings,
    token: string | undefined,
    semantic: SemanticRetrieval | undefined,
  ) {
    if (this.queue) throw new Error("A batch worker is already active.");
    let surface: { refresh(): void; close?: () => void } | undefined;
    const queue = new BatchQueue(
      batch,
      (entry) => this.saveBatch(batch, entry),
      () => surface?.refresh(),
    );
    this.queue = queue;
    this.run = queue.cancel;
    this.liveProgress = {
      stage: "Preparing publication",
      requestLimit: settings.maxRequests,
    };
    try {
      surface = await this.batchWindow(parent, batch, engine, queue);
      await queue.execute(async (entry, signal) => {
        const item = this.resolveHistoryItem(entry);
        if (!item) {
          entry.error =
            "Publication deleted, moved or inaccessible. Restore the original library/key to retry.";
          throw new Error("Publication unavailable.");
        }
        const start = Date.now();
        if (this.liveProgress) {
          this.liveProgress.stage = "Reading publication metadata";
          this.liveProgress.requests = 0;
          this.liveProgress.embeddings = undefined;
        }
        const metadata = await publicationMetadata(item, this.host);
        if (
          entry.history?.metadataFingerprint &&
          entry.history.metadataFingerprint !== metadataFingerprint(metadata)
        )
          entry.history.outdated = true;
        if (
          entry.history?.dateModified &&
          entry.history.dateModified !==
            (item as BibliographicItem & { dateModified?: string }).dateModified
        )
          entry.history.outdated = true;
        entry.metadata = metadata;
        entry.id = item.id;
        // Re-extract only pending/failed work. Completed rows remain untouched.
        entry.proposal = undefined;
        entry.review = undefined;
        recordEntryContext(entry, this.host, engine, item);
        if (this.liveProgress)
          this.liveProgress.stage = "Extracting local document text";
        const document = await this.extraction.extract(
          entry.metadata.publication,
          this.options(
            parent,
            signal,
            true,
            batch.queue!.snapshot.largeDocumentPolicy,
          ),
        );
        this.recordExtractedSources(entry, document);
        signal.check();
        const transport = zoteroTransport(settings, token);
        entry.proposal = await classifyPublication(
          engine,
          entry.metadata,
          document,
          new LocalModelClient(settings, async (...args) => {
            try {
              if (this.liveProgress)
                this.liveProgress.requests =
                  (this.liveProgress.requests ?? 0) + 1;
              surface?.refresh();
              const response = await transport(...args);
              if (response.status >= 200 && response.status < 300)
                observeModel(entry.history?.modelIdentity, response.body);
              if (
                [401, 403, 404, 408, 429].includes(response.status) ||
                response.status >= 500
              )
                entry.infrastructureFailure = true;
              if (response.status >= 200 && response.status < 300)
                entry.infrastructureFailure = false;
              return response;
            } catch (error) {
              if (!signal.stopped) entry.infrastructureFailure = true;
              throw error;
            }
          }),
          signal,
          (text) => {
            if (this.liveProgress) this.liveProgress.stage = text;
            surface?.refresh();
          },
          start,
          {
            semantic: semantic
              ? {
                  prepare: async (...args) => {
                    const result = await semantic.prepare(...args),
                      cache = result.diagnostics.documentCache;
                    if (this.liveProgress)
                      this.liveProgress.embeddings = cache
                        ? `${cache.reused} document inputs reused · ${cache.embedded} newly embedded`
                        : "Document embedding reuse not reported";
                    surface?.refresh();
                    return result;
                  },
                }
              : undefined,
            admissionLimits: batch.queue!.snapshot.admission,
            diagnostics: batch.queue!.snapshot.diagnostics,
          },
        );
        if (
          entry.proposal.semantic?.status === "fallback" &&
          entry.proposal.semantic.failureStage !== "semantic ranking" &&
          !/No substantive source passages/u.test(
            entry.proposal.semantic.error ?? "",
          )
        )
          entry.infrastructureFailure = true;
        await this.captureSourceContext(entry, item);
        recordEntryContext(entry, this.host, engine, item);
      });
    } finally {
      this.queue = undefined;
      this.run = undefined;
      surface?.refresh();
    }
  }

  async tagManagement(
    parent: Window | null,
    items: readonly BibliographicItem[],
    retained?: { batch: Batch; entries: BatchEntry[] },
    inline?: { progress(text: string): void; completed(id: string): void },
  ) {
    const manager = this.host.HistoryAutoTaggerTags,
      storage = this.host.HistoryAutoTaggerBatches;
    if (!parent || !this.rootURI || !manager || !storage) return;
    const publications = retained
      ? retained.entries.map((e) => ({
          id: e.id,
          libraryID: e.libraryID,
          key: e.key,
          title: e.title,
        }))
      : items
          .filter((i) => i.isRegularItem() && !i.deleted && !i.isFeedItem)
          .map(publicationIdentity);
    const targets = async (
      mode: "add" | "replace" = "add",
    ): Promise<TagTarget[]> => {
      if (this.busy && !inline)
        throw new Error(
          "Wait for classification or application to finish before applying saved results.",
        );
      const groups: { batch: Batch; entries: BatchEntry[] }[] = retained
        ? [retained]
        : [];
      if (!retained) {
        const summaries = (await storage.summaries?.()) ?? [];
        const selected = new Set(
          publications.map((p) => `${p.libraryID}:${p.key}`),
        );
        const seen = new Set<string>();
        for (const summary of summaries.sort((a, b) =>
          b.timestamp.localeCompare(a.timestamp),
        )) {
          const keys = summary.entries
            .filter(
              (e) =>
                selected.has(`${e.libraryID}:${e.key}`) &&
                !seen.has(`${e.libraryID}:${e.key}`) &&
                ![
                  "Queued",
                  "Processing",
                  "Skipped unchanged",
                  "Skipped outside mode",
                ].includes(e.status),
            )
            .map((e) => `${e.libraryID}:${e.key}`);
          if (!keys.length) continue;
          keys.forEach((k) => seen.add(k));
          const batch = await storage.load?.(summary.id);
          if (batch)
            groups.push({
              batch,
              entries: batch.entries.filter((e) =>
                keys.includes(`${e.libraryID}:${e.key}`),
              ),
            });
        }
      }
      const result: TagTarget[] = [];
      for (const group of groups) {
        const fallback =
          this.host.HistoryAutoTaggerVocabularies?.catalog.active() ??
          this.lastEngine;
        if (!fallback) throw new Error("Vocabulary snapshot unavailable.");
        const engine = this.historicalEngine(group.batch, fallback);
        for (const entry of group.entries) {
          if (
            !entry.proposal ||
            !entry.metadata ||
            !entry.review ||
            (!entry.review.acceptedTermIds.length &&
              !(mode === "replace" && entry.review.complete))
          )
            continue;
          const item = this.resolveHistoryItem(entry);
          if (
            !item ||
            !entry.history?.metadataFingerprint ||
            entry.history.outdated
          )
            throw new Error(
              `Stale or inaccessible proposal for ${entry.title}. Reclassify before applying.`,
            );
          const current = await publicationMetadata(item, this.host);
          if (
            metadataFingerprint(current) !== entry.history.metadataFingerprint
          )
            throw new Error(
              `Publication changed since classification: ${entry.title}.`,
            );
          if (entry.history.sourceSnapshot) {
            const sources = await this.extraction.inspectSources(
              current.publication,
            );
            if (
              !sources ||
              sourceSnapshot(sources).fingerprint !==
                entry.history.sourceSnapshot.fingerprint
            )
              throw new Error(
                `Source attachment state changed or is unverifiable: ${entry.title}. Reclassify before applying.`,
              );
          }
          const review = new ClassificationReview(
            engine,
            entry.proposal.result,
            await existingItemTags(item),
          );
          for (const decision of ["rejected", "accepted"] as const)
            for (const d of entry.review.decisions.filter(
              (d) => d.decision === decision,
            )) {
              const error = review.decide(
                current.publication,
                [d.termId],
                decision,
              );
              if (error) throw new Error(error);
            }
          result.push({
            publication: current.publication,
            classificationID: group.batch.id,
            expectedSource: entry.history.metadataFingerprint,
            expectedSources: entry.history.sourceSnapshot,
            accepted: review.reviewed().acceptedTermIds.map((id) => ({
              tag: engine.get(id)!.label,
              type: 0,
              termID: id,
              vocabulary: engine.identity.fingerprint,
            })),
          });
        }
      }
      if (!result.length)
        throw new Error(
          "No saved, current, explicitly accepted classifications were found. Review and accept proposed tags first.",
        );
      return result;
    };
    if (inline) {
      if (this.applying || this.run || this.queue?.active || manager.busy)
        throw new Error("Another worker is active.");
      this.applying = true;
      const unsubscribe = manager.subscribe(() => {
        if (manager.current)
          inline.progress(
            `Tag application: ${manager.current.done} / ${manager.current.total} publications`,
          );
      });
      try {
        inline.progress("Preparing verified additive tag preview…");
        const selected = await targets("add");
        const alreadyApplied = await Promise.all(
          selected.map(async (target) => {
            const owner = await manager.journal.ownership(target.publication);
            const current = await manager.api.snapshot(target.publication);
            const application = target.classificationID
              ? owner?.applications[target.classificationID]
              : undefined;
            return (
              owner?.stamp === current.stamp &&
              application?.state === "Applied" &&
              JSON.stringify([...application.accepted].sort()) ===
                JSON.stringify((target.accepted ?? []).map((t) => t.tag).sort())
            );
          }),
        );
        if (alreadyApplied.length && alreadyApplied.every(Boolean)) {
          await manager.preload(selected.map((t) => t.publication));
          inline.progress("Tags Applied");
          return;
        }
        const operation = await manager.prepare("add", selected);
        if (!operation.verified)
          throw new Error(
            "Recovery snapshot verification failed. No tags changed.",
          );
        if (
          !this.prompt.confirm?.(
            parent,
            TITLE,
            `Apply accepted tags to ${operation.counts.publications} eligible publications? Add ${operation.counts.add}; preserve ${operation.counts.preserve}; conflicts ${operation.counts.conflicts}. Existing manual tags are preserved. A verified recovery snapshot and undo are available.`,
          )
        ) {
          inline.progress(
            "Tag application cancelled; accepted results remain saved.",
          );
          return;
        }
        const result = await manager.execute(operation.id);
        inline.completed(result.id);
        inline.progress(
          result.state === "completed" && !result.counts.conflicts
            ? "Tags Applied"
            : "Tag application needs attention; inspect Tag Application History.",
        );
      } finally {
        unsubscribe();
        this.applying = false;
        await this.refreshTagIssues();
      }
      return;
    }
    const window = await openTagManagement(
      parent,
      this.rootURI,
      manager,
      publications,
      this.prompt,
      {
        changed: async () => {
          if (retained)
            for (const entry of retained.entries)
              entry.applicationState =
                manager.cachedState(
                  entry.libraryID,
                  entry.key,
                  retained.batch.id,
                ) ?? entry.applicationState;
          await this.refreshTagIssues();
          this.manager?.refresh();
        },
        proposals: targets,
        export: async (name, chunks) => {
          await storage.export(name, chunks, parent);
        },
        importSnapshot: () =>
          this.host.HistoryAutoTaggerImportTags?.(parent) ??
          Promise.reject(new Error("Native snapshot import is unavailable.")),
      },
    );
    this.batchWindows.add(window);
  }

  async epubDiagnostic(
    parent: Window | null,
    item: BibliographicItem,
  ): Promise<void> {
    if (this.busy) return;
    const cancel = new Cancellation();
    this.run = cancel;
    try {
      const document = await this.extraction.extract(
        publicationIdentity(item),
        this.options(parent, cancel),
        "epub",
      );
      cancel.check();
      this.showReport(parent, formatDocument(document));
    } catch {
      if (!parent?.closed)
        this.prompt.alert(
          parent,
          TITLE,
          "EPUB extraction cancelled or failed.",
        );
    } finally {
      this.run = undefined;
    }
  }

  private showReport(parent: Window | null, report: string): void {
    // Native modal prompts are verified by Zotero's own UI. Paginate on
    // line boundaries where possible, retaining every proposal and reference.
    const pages: string[] = [];
    let page = "";
    for (const line of report.split("\n")) {
      const parts = line.match(/[\s\S]{1,1600}/g) ?? [""];
      for (const part of parts) {
        if (page && page.length + part.length + 1 > 1800) {
          pages.push(page);
          page = "";
        }
        page += (page ? "\n" : "") + part;
      }
    }
    if (page || !pages.length) pages.push(page);
    for (let i = 0; i < pages.length; i++) {
      const text = `Page ${i + 1}/${pages.length}\n\n${pages[i]}`;
      if (i + 1 === pages.length || !this.prompt.confirm)
        this.prompt.alert(parent, TITLE, text);
      else if (!this.prompt.confirm(parent, TITLE, text + "\n\nContinue?"))
        break;
    }
  }
}
