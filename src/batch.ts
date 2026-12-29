import {
  isSkipped,
  type SelectionOptions,
  type preflightCounts,
} from "./history/batch-selection.ts";
import type { HistoryEntryInfo, HistorySummary } from "./history/records.ts";
import { classificationCompletion } from "./classification/completion.ts";
import type { Proposal } from "./classification/pipeline.ts";
import type { PublicationMetadata } from "./classification/evidence.ts";
import type { ReviewedProposal } from "./review/state.ts";
import type { ModelSettings } from "./llm/settings.ts";
import type { SemanticSettings } from "./semantic/settings.ts";
import type { AdmissionLimits } from "./classification/adaptive.ts";
import type { QueueSnapshot, JobState } from "./persistent-queue.ts";
import { Cancellation } from "./llm/client.ts";

export type BatchStatus =
  | "Skipped unchanged"
  | "Skipped outside mode"
  | "Queued"
  | "Processing"
  | "Completed with notices"
  | "Incomplete"
  | "Completed"
  | "Completed with unresolved issues"
  | "Failed"
  | "Canceled or not processed";
export interface BatchEntry {
  compactDiagnosticRecord?: { version: 1; fingerprint: string; slot: 0 | 1 };
  applicationState?: import("./application/operations.ts").ApplicationState;
  checkpointElapsedMs?: number;
  attempts?: number;
  infrastructureFailure?: boolean;
  skipReason?: string;
  previousClassification?: { jobID: string; status: BatchStatus };
  startedAt?: string;
  completedAt?: string;
  history?: HistoryEntryInfo;
  id: number;
  libraryID: number;
  key: string;
  title: string;
  status: BatchStatus;
  metadata?: PublicationMetadata;
  proposal?: Proposal;
  review?: ReviewedProposal;
  error?: string;
  elapsedMs?: number;
  applied: number;
}
export interface Batch {
  alternativeModel?: boolean;
  preservedSources?: string[];
  queue?: {
    version: 1;
    state: JobState;
    startedAt?: string;
    reason?: string;
    snapshot: QueueSnapshot;
  };
  selection?: {
    options: SelectionOptions;
    counts: ReturnType<typeof preflightCounts>;
  };
  historyVersion?: 1;
  completedAt?: string;
  configuration?: {
    inference: ModelSettings;
    embedding?: SemanticSettings;
    admission?: AdmissionLimits;
  };
  version: 1;
  pluginVersion: string;
  id: string;
  timestamp: string;
  entries: BatchEntry[];
  rejected: string[];
  elapsedMs: number;
  finished: boolean;
}
export interface BatchStorage {
  comparisons?: {
    list(): Promise<import("./comparison/model.ts").SavedComparison[]>;
    save(value: import("./comparison/model.ts").SavedComparison): Promise<void>;
    delete(id: string): Promise<void>;
  };
  save(batch: Batch, entry?: BatchEntry): Promise<void>;
  /** Read-only ordinary records, one publication at a time; no diagnostics. */
  statistics?(id: string): AsyncIterable<{
    entry: BatchEntry;
    unavailable?: boolean;
    connection?: string;
  }>;
  recover?(): Promise<void>;
  list(): Promise<Batch[]>;
  summaries?(): Promise<HistorySummary[]>;
  load?(id: string): Promise<Batch | undefined>;
  delete?(id: string): Promise<void>;
  clear?(): Promise<void>;
  compactDiagnostics?(
    id: string,
    entry: BatchEntry,
  ): Promise<
    | import("./classification/compact-diagnostics.ts").CompactDiagnostics
    | undefined
  >;
  diagnostics?(id: string): Promise<Record<string, unknown> | undefined>;
  invalidate?(items: { libraryID: number; key: string }[]): Promise<void>;
  subscribe?(listener: () => void): () => void;
}
export class BatchQueue {
  paused = false;
  stopping = false;
  readonly cancel = new Cancellation();
  private wake?: () => void;
  private static worker?: BatchQueue;
  private executing = false;
  private interrupted = false;
  get active() {
    return this.executing;
  }
  interrupt() {
    this.interrupted = true;
    this.stop(true);
  }
  constructor(
    readonly batch: Batch,
    private readonly save: (entry?: BatchEntry) => Promise<void>,
    private readonly changed: () => void,
  ) {}
  pause() {
    this.paused = true;
    this.changed();
  }
  resume() {
    this.paused = false;
    this.wake?.();
    this.changed();
  }
  stop(immediate = false) {
    this.stopping = true;
    if (immediate) this.cancel.cancel();
    this.resume();
  }
  async execute(
    process: (entry: BatchEntry, cancel: Cancellation) => Promise<void>,
  ) {
    if (this.executing || BatchQueue.worker)
      throw new Error("A batch execution worker is already active.");
    this.executing = true;
    BatchQueue.worker = this;
    const start = Date.now(),
      priorElapsed = this.batch.elapsedMs;
    const persistent = this.batch.queue;
    let consecutiveInfrastructure = 0,
      pausedMs = 0;
    const state = async (value: JobState, reason?: string) => {
      if (!persistent) return;
      persistent.state = value;
      persistent.reason = reason;
      this.batch.finished = [
        "completed",
        "completed_with_failures",
        "cancelled",
      ].includes(value);
      await this.save();
      this.changed();
    };
    try {
      if (persistent) {
        persistent.startedAt ??= new Date().toISOString();
        this.batch.completedAt = undefined;
        await state("running");
      }
      for (const entry of this.batch.entries) {
        if (
          isSkipped(entry.status) ||
          (persistent && entry.status !== "Queued")
        )
          continue;
        if (this.paused && !this.stopping) {
          await state("paused", persistent?.reason);
          const pausedAt = Date.now();
          if (this.paused && !this.stopping)
            await new Promise<void>((resolve) => {
              this.wake = resolve;
            });
          pausedMs += Date.now() - pausedAt;
          if (!this.stopping) await state("running");
        }
        if (this.stopping || this.cancel.stopped) break;
        entry.status = "Processing";
        entry.attempts = (entry.attempts ?? 0) + 1;
        entry.error = undefined;
        entry.infrastructureFailure = false;
        const began = Date.now();
        entry.startedAt = new Date(began).toISOString();
        if (persistent) await this.save(entry);
        this.changed();
        const previous = {
          proposal: entry.proposal,
          metadata: entry.metadata,
          review: entry.review,
          history: entry.history,
        };
        try {
          await process(entry, this.cancel);
          entry.status = entry.proposal
            ? classificationCompletion(entry.proposal)
            : "Completed";
        } catch {
          if (!entry.proposal && previous.proposal)
            Object.assign(entry, previous);
          entry.status = this.cancel.stopped
            ? "Canceled or not processed"
            : "Failed";
          entry.error ??= this.cancel.stopped
            ? "Canceled during processing."
            : "Publication processing failed. Check connection, attachment access and local diagnostics.";
        }
        if (entry.infrastructureFailure) {
          consecutiveInfrastructure++;
          entry.error =
            "Inference infrastructure unavailable; bounded request retries exhausted. Partial results, if any, are retained.";
          entry.status = entry.proposal ? "Incomplete" : "Failed";
        } else consecutiveInfrastructure = 0;
        entry.completedAt = new Date().toISOString();
        entry.elapsedMs = Date.now() - began;
        this.batch.elapsedMs = priorElapsed + Date.now() - start - pausedMs;
        entry.checkpointElapsedMs = this.batch.elapsedMs;
        // The atomic publication record contains both compact results and status.
        // A failed write aborts execution; no subsequent publication is scheduled.
        await this.save(persistent ? entry : undefined);
        this.changed();
        if (persistent && consecutiveInfrastructure >= 3) {
          await state(
            "paused",
            "Three consecutive infrastructure failures. Check the server and credentials, then explicitly resume or retry failures.",
          );
          return;
        }
      }
      if (this.interrupted) {
        for (const e of this.batch.entries)
          if (e.status === "Canceled or not processed") {
            e.status = "Queued";
            await this.save(e);
          }
      }
      this.batch.elapsedMs = priorElapsed + Date.now() - start - pausedMs;
      this.batch.completedAt = this.interrupted
        ? undefined
        : new Date().toISOString();
      if (persistent) {
        await state(
          this.interrupted
            ? "interrupted"
            : this.stopping || this.cancel.stopped
              ? "cancelled"
              : this.batch.entries.some(
                    (e) =>
                      e.status === "Failed" ||
                      e.status === "Incomplete" ||
                      e.infrastructureFailure,
                  )
                ? "completed_with_failures"
                : "completed",
        );
      }
    } catch (error) {
      if (persistent) {
        persistent.state = "interrupted";
        persistent.reason =
          "Checkpoint or execution failed. Reopen saved history to reconcile durable results before resuming.";
        this.batch.finished = false;
      }
      throw error;
    } finally {
      this.executing = false;
      BatchQueue.worker = undefined;
      if (!persistent) {
        for (const e of this.batch.entries)
          if (e.status === "Queued" || e.status === "Processing")
            e.status = "Canceled or not processed";
        this.batch.elapsedMs = Date.now() - start;
        this.batch.finished = true;
        this.batch.completedAt = new Date().toISOString();
        await this.save();
      }
      this.changed();
    }
  }
}
