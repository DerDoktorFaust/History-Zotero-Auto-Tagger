import type { HistorySummary } from "./records.ts";
import { historyFingerprint } from "./records.ts";
import type { AttachmentCandidate } from "../pdf/extraction.ts";
import type { BatchEntry, BatchStatus } from "../batch.ts";
import { PREF_PREFIX, type Preferences } from "../llm/settings.ts";
// Identifies the unchanged classification instructions/engine, not the UI release.
// Bump only when classification instructions or substantive engine behavior change.
export const CLASSIFICATION_REVISION = "8b1.12";
export const BATCH_MODE_KEY = PREF_PREFIX + "batchSelection";
export type ProcessingMode = "all" | "new_changed" | "changed_only" | "retry";
export const modeLabels: Record<ProcessingMode, string> = {
  all: "Classify all selected publications",
  new_changed: "Classify new or changed publications",
  changed_only: "Reclassify changed publications only",
  retry: "Retry failed or incomplete classifications",
};
export interface SelectionOptions {
  mode: ProcessingMode;
  includeReview: boolean;
  includeConfiguration: boolean;
  force: boolean;
}
export function readSelectionOptions(prefs: Preferences): SelectionOptions {
  try {
    const value = JSON.parse(String(prefs.get(BATCH_MODE_KEY, true) ?? "null"));
    if (value && Object.hasOwn(modeLabels, value.mode))
      return {
        mode: value.mode,
        includeReview: value.includeReview === true,
        includeConfiguration: value.includeConfiguration !== false,
        force: false,
      };
  } catch {
    /* Invalid preference falls back without changing it. */
  }
  return {
    mode: "all",
    includeReview: false,
    includeConfiguration: true,
    force: false,
  };
}
export interface SourceSnapshot {
  fingerprint: string;
  complete: boolean;
  /** Recorded evidence keys, or all associated keys in a current inventory. */
  attachmentKeys?: string[];
  /** Locally usable PDF/EPUB keys. For metadata-only results this is the baseline. */
  availableKeys?: string[];
}

export function recordedSources(
  keys: readonly string[],
  availableKeys: readonly string[] = [],
): SourceSnapshot {
  const attachmentKeys = [...new Set(keys)].sort();
  return {
    fingerprint: historyFingerprint(attachmentKeys),
    complete: true,
    attachmentKeys,
    availableKeys: attachmentKeys.length
      ? undefined
      : [...new Set(availableKeys)].sort(),
  };
}

export function sourceSnapshot(
  attachments: readonly AttachmentCandidate[],
): SourceSnapshot {
  const keys = attachments.filter((a) => !a.key.startsWith("unavailable-"));
  return {
    ...recordedSources(keys.map((a) => a.key)),
    complete: keys.length === attachments.length,
    availableKeys: keys
      .filter(
        (a) => a.format !== "unsupported" && a.availability === "available",
      )
      .map((a) => a.key),
  };
}

/** The old empty-inventory fingerprint proves no attachment was used. */
export function recoverEmptySource(snapshot: SourceSnapshot | undefined) {
  return snapshot &&
    !snapshot.attachmentKeys &&
    snapshot.complete &&
    snapshot.fingerprint === historyFingerprint([])
    ? { ...snapshot, ...recordedSources([]) }
    : snapshot;
}

/** Undefined means evidence or membership could not be established. */
export function sourceChanged(
  saved: SourceSnapshot | undefined,
  current: SourceSnapshot | undefined,
): boolean | undefined {
  const used = saved?.attachmentKeys,
    associated = current?.attachmentKeys;
  if (!used || !associated) return undefined;
  if (used.length) {
    const missing = used.some((key) => !associated.includes(key));
    return !missing ? false : current?.complete ? true : undefined;
  }
  return current?.availableKeys?.some(
    (key) => !saved.availableKeys?.includes(key),
  )
    ? true
    : current?.complete
      ? false
      : undefined;
}
export type Freshness =
  | "new"
  | "unchanged"
  | "source_changed"
  | "configuration_changed"
  | "unknown";
type SummaryEntry = HistorySummary["entries"][number];
export interface PreviousClassification {
  jobID: string;
  timestamp: string;
  entry: SummaryEntry;
}
export const publicationKey = (item: { libraryID: number; key: string }) =>
  `${item.libraryID}:${item.key}`;
export const isSkipped = (status: BatchStatus) =>
  status === "Skipped unchanged" || status === "Skipped outside mode";
export function latestClassifications(
  jobs: readonly HistorySummary[],
): Map<string, PreviousClassification> {
  const latest = new Map<string, PreviousClassification>();
  for (const job of [...jobs].sort((a, b) =>
    b.timestamp.localeCompare(a.timestamp),
  ))
    for (const entry of job.entries) {
      if (
        isSkipped(entry.status) ||
        ["Queued", "Processing"].includes(entry.status)
      )
        continue;
      const id = publicationKey(entry);
      if (!latest.has(id))
        latest.set(id, { jobID: job.id, timestamp: job.timestamp, entry });
    }
  return latest;
}
export interface PreflightRow {
  id: number;
  libraryID: number;
  key: string;
  title: string;
  freshness: Freshness;
  sourceChanged: boolean;
  configurationChanged: boolean;
  processing:
    | "new"
    | "completed"
    | "failed"
    | "incomplete"
    | "review"
    | "unknown";
  reason: string;
  previous?: { jobID: string; status: BatchStatus };
}
export function assessFreshness(
  item: Pick<PreflightRow, "id" | "libraryID" | "key" | "title">,
  previous: PreviousClassification | undefined,
  current: {
    metadataFingerprint?: string;
    source?: SourceSnapshot;
    configurationFingerprint?: string;
    revision?: string;
    historyUnknown?: boolean;
  },
): PreflightRow {
  const old = previous?.entry;
  const processing: PreflightRow["processing"] = !old
    ? "new"
    : old.status === "Failed" || old.status === "Canceled or not processed"
      ? "failed"
      : old.status === "Incomplete"
        ? "incomplete"
        : old.status === "Completed with unresolved issues"
          ? "review"
          : "completed";
  const base = {
    ...item,
    processing,
    previous: previous
      ? { jobID: previous.jobID, status: old!.status }
      : undefined,
  };
  if (!old && current.historyUnknown)
    return {
      ...base,
      processing: "unknown",
      freshness: "unknown",
      sourceChanged: false,
      configurationChanged: false,
      reason:
        "Legacy history is not indexed by publication; previous classification and freshness are unknown.",
    };
  if (!old)
    return {
      ...base,
      freshness: "new",
      sourceChanged: false,
      configurationChanged: false,
      reason: "No previous classification is indexed.",
    };
  const metadataKnown =
    !!old.metadataFingerprint && !!current.metadataFingerprint;
  const attachmentChange = sourceChanged(old.sourceSnapshot, current.source);
  const configurationKnown =
    !!old.configurationFingerprint &&
    !!current.configurationFingerprint &&
    !!old.classificationRevision &&
    !!current.revision;
  const changedSource =
    (metadataKnown &&
      old.metadataFingerprint !== current.metadataFingerprint) ||
    attachmentChange === true;
  const configurationChanged =
    (!!old.configurationFingerprint &&
      !!current.configurationFingerprint &&
      old.configurationFingerprint !== current.configurationFingerprint) ||
    (!!old.classificationRevision &&
      !!current.revision &&
      old.classificationRevision !== current.revision);
  const unknown =
    !metadataKnown ||
    attachmentChange === undefined ||
    !configurationKnown ||
    !!old.outdated;
  const freshness = changedSource
    ? "source_changed"
    : unknown
      ? "unknown"
      : configurationChanged
        ? "configuration_changed"
        : "unchanged";
  return {
    ...base,
    freshness,
    sourceChanged: changedSource,
    configurationChanged,
    reason: changedSource
      ? "Publication metadata or the full-text source changed."
      : unknown
        ? "Freshness cannot be established from the available metadata, source keys or recorded revision; reclassification is conservative."
        : configurationChanged
          ? "Classification configuration, vocabulary or instruction revision changed."
          : "Metadata, source keys and substantive configuration match the recorded classification.",
  };
}
export interface SelectionDecision {
  row: PreflightRow;
  process: boolean;
  reason: string;
  skipStatus?: "Skipped unchanged" | "Skipped outside mode";
}
export function selectPublications(
  rows: readonly PreflightRow[],
  options: SelectionOptions,
): SelectionDecision[] {
  const seen = new Set<string>();
  return rows
    .filter((row) => {
      const key = publicationKey(row);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map((row) => {
      const changed =
        row.sourceChanged ||
        (options.includeConfiguration && row.configurationChanged);
      const failed =
        row.processing === "failed" || row.processing === "incomplete";
      const process =
        options.force ||
        options.mode === "all" ||
        (options.mode === "new_changed" &&
          (row.processing === "new" ||
            changed ||
            row.freshness === "unknown" ||
            failed)) ||
        (options.mode === "changed_only" &&
          row.processing !== "new" &&
          (changed || row.freshness === "unknown")) ||
        (options.mode === "retry" &&
          (failed || (options.includeReview && row.processing === "review")));
      if (process)
        return {
          row,
          process,
          reason: options.force
            ? "Explicit force reclassification."
            : row.reason,
        };
      const unchanged =
        row.freshness === "unchanged" &&
        !failed &&
        ["new_changed", "changed_only"].includes(options.mode);
      return {
        row,
        process,
        skipStatus: unchanged ? "Skipped unchanged" : "Skipped outside mode",
        reason: unchanged
          ? "Completed unchanged classification retained."
          : row.configurationChanged &&
              !options.includeConfiguration &&
              !row.sourceChanged &&
              row.freshness !== "unknown"
            ? "Configuration-only changes excluded by the chosen option."
            : `Outside the selected processing mode (${modeLabels[options.mode]}). ${row.reason}`,
      };
    });
}
export function preflightCounts(decisions: readonly SelectionDecision[]) {
  const count = (test: (d: SelectionDecision) => boolean) =>
    decisions.filter(test).length;
  return {
    total: decisions.length,
    previous: count((d) => !!d.row.previous),
    sourceChanged: count((d) => d.row.sourceChanged),
    configurationChanged: count((d) => d.row.configurationChanged),
    new: count((d) => d.row.processing === "new"),
    changed: count(
      (d) =>
        d.row.sourceChanged ||
        d.row.configurationChanged ||
        d.row.freshness === "unknown",
    ),
    failedIncomplete: count((d) =>
      ["failed", "incomplete"].includes(d.row.processing),
    ),
    review: count((d) => d.row.processing === "review"),
    unknown: count((d) => d.row.freshness === "unknown"),
    process: count((d) => d.process),
    skip: count((d) => !d.process),
  };
}
/** Bounded inspection of the supplied selection only. No history-detail reads. */
export async function inspectSelection<
  T extends {
    id: number;
    libraryID: number;
    key: string;
    getDisplayTitle(): string;
  },
>(
  items: readonly T[],
  jobs: readonly HistorySummary[],
  inspect: (
    item: T,
    previous?: PreviousClassification,
  ) => Promise<Parameters<typeof assessFreshness>[2]>,
  check: () => void,
  progress: (done: number, total: number) => void = () => {},
): Promise<PreflightRow[]> {
  const selected = [
      ...new Map(items.map((i) => [publicationKey(i), i])).values(),
    ],
    latest = latestClassifications(jobs),
    rows: PreflightRow[] = [];
  const hasUnindexedHistory = jobs.some((j) => j.legacy);
  let next = 0,
    done = 0;
  await Promise.all(
    Array.from({ length: Math.min(8, selected.length) }, async () => {
      while (next < selected.length) {
        check();
        const index = next++,
          item = selected[index]!,
          previous = latest.get(publicationKey(item));
        let current: Parameters<typeof assessFreshness>[2] = {};
        try {
          current = await inspect(item, previous);
        } catch {
          check();
        }
        check();
        rows[index] = assessFreshness(
          {
            id: item.id,
            libraryID: item.libraryID,
            key: item.key,
            title: item.getDisplayTitle(),
          },
          previous,
          { ...current, historyUnknown: !previous && hasUnindexedHistory },
        );
        progress(++done, selected.length);
      }
    }),
  );
  return rows;
}
export function selectionEntries(
  decisions: readonly SelectionDecision[],
): BatchEntry[] {
  return decisions.map(({ row, process, reason, skipStatus }) => ({
    id: row.id,
    libraryID: row.libraryID,
    key: row.key,
    title: row.title,
    status: process ? "Queued" : skipStatus!,
    applied: 0,
    skipReason: process ? undefined : reason,
    previousClassification: row.previous,
  }));
}
