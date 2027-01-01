import { processingPresentation } from "../classification/presentation.ts";
import type { Batch, BatchEntry } from "../batch.ts";
import type { HistorySummary } from "../history/records.ts";

export type ResultFilter =
  | "all"
  | "successful"
  | "attention"
  | "failed"
  | "unapplied"
  | "applied";
export const entryKey = (e: Pick<BatchEntry, "libraryID" | "key">) =>
  `${e.libraryID}:${e.key}`;
export function attentionReason(e: BatchEntry): string | undefined {
  return processingPresentation(e).attentionReason;
}
export function outcome(e: BatchEntry) {
  return entryOutcome(e);
}
function entryOutcome(
  e: BatchEntry,
  needsAttention?: boolean,
):
  | "successful"
  | "partial"
  | "failed"
  | "skipped"
  | "pending"
  | "running"
  | "unprocessed" {
  if (e.status.startsWith("Skipped")) return "skipped";
  if (e.status === "Queued") return "pending";
  if (e.status === "Processing") return "running";
  if (e.status === "Canceled or not processed") return "unprocessed";
  if (e.status === "Failed") return "failed";
  if (needsAttention ?? !!attentionReason(e)) return "partial";
  return "successful";
}
export function proposedCount(e: BatchEntry): number {
  return (
    e.proposal?.result.assignedTermIds.length ?? e.history?.tags?.length ?? 0
  );
}
export function isApplied(e: BatchEntry): boolean {
  return e.applicationState ? e.applicationState === "Applied" : e.applied > 0;
}
export function resultMatches(
  e: BatchEntry,
  filter: ResultFilter,
  query: string,
): boolean {
  const match =
    filter === "all" ||
    (filter === "successful" && outcome(e) === "successful") ||
    (filter === "attention" &&
      (!!attentionReason(e) || e.applicationState === "Partially applied")) ||
    (filter === "failed" && e.status === "Failed") ||
    (filter === "applied" && isApplied(e)) ||
    (filter === "unapplied" && !!e.proposal && !isApplied(e));
  if (!match) return false;
  const text = query.trim().toLocaleLowerCase();
  return (
    !text ||
    `${e.title} ${(Array.isArray(e.metadata?.creators) ? e.metadata.creators : []).join(" ")}`
      .toLocaleLowerCase()
      .includes(text)
  );
}
export function jobState(batch: Batch): string {
  if (batch.queue) {
    if (["completed", "completed_with_failures"].includes(batch.queue.state))
      return batch.entries.some((e) => !!attentionReason(e))
        ? "completed_with_failures"
        : "completed";
    return batch.queue.state;
  }
  if (
    batch.finished &&
    batch.entries.some((e) => e.status === "Canceled or not processed")
  )
    return "cancelled";
  return batch.finished
    ? batch.entries.some((e) => !!attentionReason(e))
      ? "completed_with_failures"
      : "completed"
    : "running";
}
export const stateLabel = (state: string) =>
  ({
    queued: "Queued",
    running: "Processing",
    paused: "Paused",
    interrupted: "Interrupted",
    completed: "Completed",
    completed_with_failures: "Completed with failures",
    cancelled: "Cancelled",
  })[state] ?? state;
export function jobDescription(batch: Batch): string {
  return batch.entries.length === 1
    ? batch.entries[0]!.title
    : `${batch.entries.length.toLocaleString()} publications${batch.entries[0] ? " · " + batch.entries[0].title : ""}`;
}
export function vocabularyLabel(batch: Batch): string {
  const v =
    batch.queue?.snapshot.vocabulary ??
    batch.entries.find(
      (e) => e.history?.vocabulary || e.proposal?.result.vocabularyIdentity,
    )?.history?.vocabulary ??
    batch.entries.find((e) => e.proposal?.result.vocabularyIdentity)?.proposal
      ?.result.vocabularyIdentity;
  return v
    ? `${v.name} ${v.version}`
    : (batch.entries.find((e) => e.proposal)?.proposal?.result
        .vocabularyVersion ?? "Not recorded");
}
export function overview(batch: Batch, now = Date.now()) {
  const counts = {
    successful: 0,
    partial: 0,
    failed: 0,
    skipped: 0,
    pending: 0,
    running: 0,
    unprocessed: 0,
  };
  let attention = 0,
    notices = 0,
    assignments = 0,
    reused = 0,
    embedded = 0,
    embeddingKnown = false;
  const samples: number[] = [];
  let current: BatchEntry | undefined;
  for (const e of batch.entries) {
    const presentation = processingPresentation(e);
    const status = entryOutcome(e, !!presentation.attentionReason);
    counts[status]++;
    if (presentation.status === "Completed with informational notices")
      notices++;
    if (presentation.attentionReason) attention++;
    if (status === "running") current ??= e;
    if (
      (status === "successful" ||
        status === "partial" ||
        status === "failed") &&
      (e.elapsedMs ?? 0) > 0
    ) {
      if (samples.length === 20) samples.shift();
      samples.push(e.elapsedMs!);
    }
    assignments += proposedCount(e);
    const cache = e.proposal?.semantic?.documentCache;
    if (cache) {
      if (Number.isFinite(cache.reused) && Number.isFinite(cache.embedded)) {
        embeddingKnown = true;
        reused += cache.reused;
        embedded += cache.embedded;
      }
    }
  }
  const processed = counts.successful + counts.partial + counts.failed,
    done = processed + counts.skipped;
  const state = jobState(batch);
  const currentMs =
    current?.startedAt && state === "running"
      ? Math.max(0, now - Date.parse(current.startedAt))
      : 0;
  const sorted = [...samples].sort((a, b) => a - b),
    trim = samples.length >= 5 ? Math.floor(samples.length * 0.2) : 0;
  const stable = sorted.slice(trim, sorted.length - trim),
    averageMs = stable.length
      ? stable.reduce((a, b) => a + b, 0) / stable.length
      : undefined;
  const etaMs =
    samples.length >= 3 &&
    averageMs !== undefined &&
    ["running", "queued"].includes(state) &&
    counts.pending + counts.running > 0
      ? Math.max(0, averageMs * (counts.pending + counts.running) - currentMs)
      : undefined;
  const end = batch.completedAt ? Date.parse(batch.completedAt) : now;
  return {
    ...counts,
    notices,
    total: batch.entries.length,
    processed,
    done,
    attention,
    remaining: counts.pending + counts.running + counts.unprocessed,
    percent: batch.entries.length
      ? Math.floor((done / batch.entries.length) * 100)
      : 0,
    activeMs: batch.elapsedMs + currentMs,
    wallMs: Math.max(0, end - Date.parse(batch.timestamp)),
    averageMs,
    etaMs,
    assignments,
    reused,
    embedded,
    embeddingKnown,
    current,
    state,
  };
}
export function duration(ms: number | undefined): string {
  if (ms === undefined || !Number.isFinite(ms)) return "Not enough data";
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.round(seconds / 60);
  return minutes < 60
    ? `${minutes}m`
    : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}
export function historyVocabulary(job: HistorySummary): string {
  const v = job.entries.find((e) => e.vocabulary)?.vocabulary;
  return v ? `${v.name} ${v.version}` : "Not recorded";
}
export function historyMatches(job: HistorySummary, query: string): boolean {
  const text = query.trim().toLocaleLowerCase();
  return (
    !text ||
    `${job.id} ${job.model} ${historyVocabulary(job)} ${job.timestamp} ${job.entries.map((e) => e.title).join(" ")}`
      .toLocaleLowerCase()
      .includes(text)
  );
}

export function summaryState(job: HistorySummary): string {
  if (
    job.queueState &&
    !["completed", "completed_with_failures"].includes(job.queueState)
  )
    return job.queueState;
  if (!job.finished) return "interrupted";
  if (job.entries.some((e) => e.status === "Canceled or not processed"))
    return "cancelled";
  return job.entries.some((e) =>
    e.presentation
      ? !!e.presentation.attentionReason
      : e.status === "Failed" || e.status === "Incomplete",
  )
    ? "completed_with_failures"
    : "completed";
}
