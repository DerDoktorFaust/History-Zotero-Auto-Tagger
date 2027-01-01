import { yieldToHost } from "../cooperative.ts";
import { canInspectComparison } from "../comparison/model.ts";
import { readCompactDiagnostics } from "../classification/compact-diagnostics.ts";
import {
  publicationKey,
  recordedSources,
  recoverEmptySource,
} from "../history/batch-selection.ts";
import type { Batch, BatchEntry, BatchStorage } from "../batch.ts";
import {
  compactBatch,
  historySummary,
  historyFingerprint,
  historyTextFingerprint,
  type HistorySummary,
} from "../history/records.ts";
import { queueSnapshot } from "../persistent-queue.ts";
import { safeJSON } from "../batch-reports.ts";
import type { SemanticFiles } from "./semantic.ts";
import { PREF_PREFIX, type Preferences } from "../llm/settings.ts";
export const HISTORY_LIMIT = PREF_PREFIX + "historyLimit";
export function historyLimit(prefs?: Preferences): number {
  const value = Number(prefs?.get(HISTORY_LIMIT, true));
  return Number.isSafeInteger(value) && value >= 1 && value <= 10000
    ? value
    : 500;
}

/** Reuses the original batch paths. Only the index is read to list summaries.
 * Legacy files remain available and are compacted on explicit subsequent save. */
export function nativeBatchStorage(
  profile: string,
  files: SemanticFiles,
  prefs?: Preferences,
): BatchStorage {
  const indexPath = profile + "/history-auto-tagger-batches-v1.json";
  let writes = Promise.resolve(),
    cache: HistorySummary[] | undefined;
  const listeners = new Set<() => void>();
  const deleted = new Set<string>();
  const idOK = (id: string) => /^[a-zA-Z0-9-]+$/u.test(id);
  const path = (id: string, diagnostic = false) => {
    if (!idOK(id)) throw new Error("Invalid batch identifier.");
    return `${profile}/history-auto-tagger-batch-${id}${diagnostic ? "-diagnostics" : ""}.json`;
  };
  const copy = <T>(v: T): T => JSON.parse(safeJSON(v)) as T;
  const writeSerialized = (path: string, json: string) => {
    const options = { tmpPath: path + ".tmp" };
    return files.writeUTF8
      ? files.writeUTF8(path, json, options)
      : files.writeJSON(path, JSON.parse(json), options);
  };
  const remove = async (p: string) => {
    if (files.remove) await files.remove(p, { ignoreAbsent: true });
    else if (await files.exists(p))
      await files.writeJSON(p, null, { tmpPath: p + ".tmp" });
  };
  async function index(): Promise<HistorySummary[]> {
    if (cache) return cache;
    if (!(await files.exists(indexPath))) return (cache = []);
    const raw = await files.readJSON(indexPath);
    if (
      Array.isArray(raw) &&
      raw.every((v) => typeof v === "string" && idOK(v))
    )
      return (cache = raw.map((id) => ({
        id,
        timestamp: "",
        pluginVersion: "legacy",
        model: "Open to inspect legacy result",
        elapsedMs: 0,
        finished: true,
        legacy: true,
        entries: [],
      })));
    const value = raw as { version?: number; jobs?: HistorySummary[] } | null;
    if (
      value?.version !== 2 ||
      !Array.isArray(value.jobs) ||
      !value.jobs.every((v) => v && idOK(v.id) && Array.isArray(v.entries))
    )
      throw new Error(
        "History index is unreadable; existing result files were preserved.",
      );
    return (cache = value.jobs.map((job) => ({
      ...job,
      finished: job.queueState ? job.finished : true,
      entries: job.entries.map((e) => ({
        ...e,
        sourceSnapshot: recoverEmptySource(e.sourceSnapshot),
        status:
          !job.finished &&
          !job.queueState &&
          ["Queued", "Processing"].includes(e.status)
            ? ("Canceled or not processed" as const)
            : e.status,
      })),
    })));
  }
  const writeIndex = async (jobs: HistorySummary[]) => {
    await files.writeJSON(
      indexPath,
      { version: 2, jobs },
      { tmpPath: indexPath + ".tmp" },
    );
    cache = jobs;
    listeners.forEach((f) => f());
  };
  const enqueue = (action: () => Promise<void>) => {
    const write = writes.catch(() => {}).then(action);
    writes = write;
    return write;
  };
  async function load(id: string): Promise<Batch | undefined> {
    if (!(await files.exists(path(id)))) return undefined;
    const batch = (await files.readJSON(path(id))) as Batch | null;
    if (
      !batch ||
      batch.version !== 1 ||
      batch.id !== id ||
      !Array.isArray(batch.entries)
    )
      return undefined;
    if (batch.queue) {
      await loadPublications(batch);
    } else if (!batch.finished) {
      for (const e of batch.entries)
        if (["Queued", "Processing"].includes(e.status))
          e.status = "Canceled or not processed";
      batch.finished = true;
    }
    const summary = (await index()).find((j) => j.id === id);
    const indexed = new Map(
      summary?.entries.map((e) => [publicationKey(e), e]),
    );
    for (const e of batch.entries) {
      const prior = indexed.get(publicationKey(e));
      if (prior?.libraryID !== e.libraryID) continue;
      if (prior.outdated) e.history = { ...e.history, outdated: true };
      if (
        prior.sourceSnapshot?.attachmentKeys &&
        !e.history?.sourceSnapshot?.attachmentKeys
      )
        e.history = { ...e.history, sourceSnapshot: prior.sourceSnapshot };
    }
    return batch;
  }
  async function recoverSources(batch: Batch, summary: HistorySummary) {
    let migrated = false;
    const indexed = new Map(
      summary.entries.map((e) => [`${e.libraryID}:${e.key}`, e]),
    );
    for (const [ordinal, entry] of batch.entries.entries()) {
      const snapshot = entry.history?.sourceSnapshot;
      const target = indexed.get(`${entry.libraryID}:${entry.key}`);
      if (!target || !entry.history || snapshot?.attachmentKeys) continue;
      let recovered = recoverEmptySource(snapshot);
      if (!recovered?.attachmentKeys) {
        let evidence: unknown = entry.proposal?.attachments;
        const record = entry.compactDiagnosticRecord;
        if (
          !evidence &&
          record?.version === 1 &&
          [0, 1].includes(record.slot)
        ) {
          try {
            const raw = await files.readJSON(
              compactPath(batch.id, ordinal, record.slot),
            );
            const diagnostic = readCompactDiagnostics(raw);
            if (
              diagnostic?.publication.libraryID === entry.libraryID &&
              diagnostic.publication.key === entry.key &&
              historyFingerprint(raw) === record.fingerprint
            ) {
              evidence = diagnostic.document.attachments;
            }
          } catch {
            // Keep the original source unknown when a retained record is unavailable.
          }
        }
        if (
          Array.isArray(evidence) &&
          evidence.length &&
          evidence.every(
            (a) =>
              a?.attachment?.libraryID === entry.libraryID &&
              typeof a.attachment.key === "string" &&
              Number.isSafeInteger(a.usedPassages) &&
              a.usedPassages >= 0,
          )
        ) {
          const keys = evidence
            .filter(
              (a) =>
                a.status === "processed" &&
                a.usedPassages > 0 &&
                (a.attachment.format === "pdf" ||
                  a.attachment.format === "epub"),
            )
            .map((a) => a.attachment.key as string);
          // Compact diagnostics have no file-availability baseline. Use them
          // only when they prove that full text contributed to the result.
          if (keys.length) {
            recovered = recordedSources(keys);
            if (snapshot) {
              recovered.fingerprint = snapshot.fingerprint;
              recovered.complete = snapshot.complete;
            }
          }
        }
      }
      if (recovered?.attachmentKeys) {
        entry.history.sourceSnapshot = recovered;
        target.sourceSnapshot = recovered;
        migrated = true;
      }
    }
    return migrated;
  }
  // Stable ordinal result references reuse the history namespace. Each record is
  // the sole authoritative result AND checkpoint, atomically replaced via tmpPath.
  const entryPath = (id: string, ordinal: number) =>
    path(id).replace(/\.json$/u, `-publication-${ordinal}.json`);
  const compactPath = (id: string, i: number, slot: 0 | 1) =>
    entryPath(id, i).replace(/\.json$/u, `-compact-diagnostics-${slot}.json`);
  const compactWrites = new WeakMap<
    object,
    Map<string, { fingerprint: string; slot: 0 | 1 }>
  >();
  const compactOrdinals = new WeakMap<HistorySummary, Map<string, number>>();
  async function saveCompact(batch: Batch, e: BatchEntry, i: number) {
    const raw = e.proposal?.compactDiagnostics;
    if (!raw) return;
    const d = readCompactDiagnostics(raw);
    if (
      !d ||
      d.publication.libraryID !== e.libraryID ||
      d.publication.key !== e.key
    )
      throw new Error(
        "Compact diagnostic identity or contents are invalid; original history was preserved.",
      );
    let savedTargets = compactWrites.get(raw);
    if (!savedTargets) compactWrites.set(raw, (savedTargets = new Map()));
    const identity = `${batch.id}:${i}`;
    let savedRecord = savedTargets.get(identity);
    if (!savedRecord) {
      const json = safeJSON(d),
        fingerprint = historyTextFingerprint(json),
        slot = e.compactDiagnosticRecord?.slot === 0 ? 1 : 0,
        target = compactPath(batch.id, i, slot);
      // Alternate two bounded slots. A crash before the ordinary result commit
      // leaves its previous diagnostic record readable through the old marker.
      await writeSerialized(target, json);
      savedRecord = { fingerprint, slot };
      savedTargets.set(identity, savedRecord);
    }
    e.compactDiagnosticRecord = { version: 1, ...savedRecord };
  }
  const known = new Map<string, Map<number, string>>();
  async function loadPublications(batch: Batch) {
    if (
      batch.queue?.version !== 1 ||
      !batch.queue.snapshot ||
      ![
        "queued",
        "running",
        "paused",
        "interrupted",
        "completed",
        "completed_with_failures",
        "cancelled",
      ].includes(batch.queue.state) ||
      !Array.isArray(batch.entries) ||
      batch.entries.length > 100000
    )
      throw new Error(
        "Queue manifest is incomplete; original files were preserved.",
      );
    const seen = new Set<string>();
    for (let i = 0; i < batch.entries.length; i++) {
      const e = batch.entries[i]!;
      const identity = `${e.libraryID}:${e.key}`;
      if (
        !Number.isSafeInteger(e.id) ||
        !Number.isSafeInteger(e.libraryID) ||
        typeof e.key !== "string" ||
        seen.has(identity)
      )
        throw new Error(
          "Queue publication identities are invalid; original files were preserved.",
        );
      seen.add(identity);
      const p = entryPath(batch.id, i);
      if (await files.exists(p)) {
        try {
          const saved = (await files.readJSON(p)) as BatchEntry;
          if (
            !saved ||
            saved.libraryID !== e.libraryID ||
            saved.key !== e.key ||
            ![
              "Queued",
              "Processing",
              "Completed",
              "Completed with notices",
              "Completed with unresolved issues",
              "Incomplete",
              "Failed",
              "Canceled or not processed",
              "Skipped unchanged",
              "Skipped outside mode",
            ].includes(saved.status)
          )
            throw new Error();
          if (
            saved.proposal &&
            (!saved.proposal.result ||
              !Array.isArray(saved.proposal.result.terms) ||
              !saved.proposal.result.scholarlyAssessment)
          )
            throw new Error();
          Object.assign(e, saved);
          // Seed the write guard from durable bytes before recovery adjusts the
          // entry. Reopening/restarting must not rewrite every historical result.
          let fingerprints = known.get(batch.id);
          if (!fingerprints) known.set(batch.id, (fingerprints = new Map()));
          fingerprints.set(i, historyFingerprint(safeJSON(saved)));
        } catch {
          e.status = "Queued";
          e.error =
            "Publication checkpoint unreadable. This publication alone may require reprocessing; original file preserved until explicit resume.";
        }
      }
      batch.elapsedMs = Math.max(batch.elapsedMs, e.checkpointElapsedMs ?? 0);
      if (e.status === "Processing") {
        e.status = "Queued";
        e.error =
          "Interrupted during publication processing; this publication will be retried.";
      }
    }
    if (
      batch.queue.state === "running" &&
      !batch.entries.some((e) => e.status === "Queued")
    ) {
      batch.queue.state = batch.entries.some(
        (e) =>
          e.status === "Failed" ||
          e.status === "Incomplete" ||
          e.infrastructureFailure,
      )
        ? "completed_with_failures"
        : "completed";
      batch.finished = true;
      batch.completedAt =
        batch.entries
          .map((e) => e.completedAt ?? "")
          .sort()
          .at(-1) || batch.timestamp;
    }
    if (
      batch.queue.state === "running" ||
      (["completed", "completed_with_failures"].includes(batch.queue.state) &&
        batch.entries.some((e) => e.status === "Queued"))
    ) {
      batch.queue.state = "interrupted";
      batch.queue.reason =
        "Previous execution ended without a terminal checkpoint. Durable publication results were reconciled; resume explicitly.";
      batch.finished = false;
    }
  }
  async function saveQueue(batch: Batch, entry?: BatchEntry) {
    if (deleted.has(batch.id)) throw new Error("History record was deleted.");
    const original = path(batch.id);
    const initial = !(await files.exists(original));
    let fingerprints = known.get(batch.id);
    if (!fingerprints) known.set(batch.id, (fingerprints = new Map()));
    const writeEntry = async (e: BatchEntry, i: number) => {
      if (e.status === "Queued" && !e.attempts && !e.proposal) return;
      await saveCompact(batch, e, i);
      const compact = compactBatch({ ...batch, entries: [e] }).entries[0]!;
      const json = safeJSON(compact);
      const fingerprint = historyFingerprint(json);
      if (fingerprints!.get(i) === fingerprint) return;
      const p = entryPath(batch.id, i);
      if (e.proposal?.diagnostics) {
        const d = p.replace(/\.json$/u, "-diagnostics.json");
        await yieldToHost();
        await writeSerialized(d, safeJSON(e.proposal.diagnostics));
      }
      await writeSerialized(p, json);
      fingerprints!.set(i, fingerprint);
      // Release extracted text, raw exchanges and full diagnostics after the
      // durable compact projection is committed. Explicit diagnostics stay separate.
      if (e.status !== "Processing") Object.assign(e, compact);
    };
    if (entry) {
      const i = batch.entries.indexOf(entry);
      if (i < 0 || initial)
        throw new Error("Queue must be created before checkpointing.");
      await writeEntry(entry, i);
      return;
    }
    // Full saves occur only at state transitions or explicit reviews, never per
    // publication. Existing result records are never gathered into the manifest.
    for (let i = 0; i < batch.entries.length; i++)
      await writeEntry(batch.entries[i]!, i);
    const manifest = compactBatch({ ...batch, entries: [] });
    manifest.queue = {
      ...batch.queue!,
      snapshot: queueSnapshot(batch.queue!.snapshot),
    };
    manifest.entries = batch.entries.map((e) => ({
      id: e.id,
      libraryID: e.libraryID,
      key: e.key,
      title: e.title,
      status: e.skipReason ? e.status : "Queued",
      skipReason: e.skipReason,
      previousClassification: e.previousClassification,
      applied: 0,
      history: e.history
        ? { ...e.history, tags: undefined, applicationEvents: undefined }
        : undefined,
    }));
    await files.writeJSON(original, copy(manifest), {
      tmpPath: original + ".tmp",
    });
    const prior = await index();
    const jobs = [
      historySummary(batch, batch.queue?.snapshot.diagnostics),
      ...prior.filter((j) => j.id !== batch.id),
    ].sort((a, b) => b.timestamp.localeCompare(a.timestamp));
    let count = 0;
    const pins = await pinned(jobs);
    const retained = jobs.filter(
      (j) => pins.has(j.id) || !j.finished || ++count <= historyLimit(prefs),
    );
    await writeIndex(retained);
    for (const expired of jobs.filter((j) => !retained.includes(j)))
      await removeJob(expired.id);
  }
  async function removeJob(id: string) {
    const b = await load(id);
    if (b)
      for (let i = 0; i < b.entries.length; i++) {
        await remove(compactPath(id, i, 0));
        await remove(compactPath(id, i, 1));
        await remove(entryPath(id, i));
        await remove(entryPath(id, i).replace(/\.json$/u, "-diagnostics.json"));
      }
    known.delete(id);
    deleted.add(id);
    await remove(path(id));
    await remove(path(id, true));
  }
  const comparisonsPath = profile + "/history-auto-tagger-comparisons-v1.json";
  const readComparisons = async (): Promise<
    import("../comparison/model.ts").SavedComparison[]
  > => {
    if (!(await files.exists(comparisonsPath))) return [];
    const value = (await files.readJSON(
      comparisonsPath,
    )) as import("../comparison/model.ts").SavedComparison[];
    if (
      !Array.isArray(value) ||
      value.some(
        (c) =>
          !c ||
          c.version !== 1 ||
          !idOK(c.id) ||
          !idOK(c.original) ||
          !idOK(c.alternative) ||
          typeof c.fingerprint !== "string" ||
          (c.publications !== undefined &&
            (!Array.isArray(c.publications) ||
              c.publications.some((k) => typeof k !== "string"))) ||
          (c.sources !== undefined &&
            (!Array.isArray(c.sources) || c.sources.some((id) => !idOK(id)))),
      )
    )
      throw new Error(
        "Saved comparisons are unreadable; original files preserved.",
      );
    return value;
  };
  const pinned = async (jobs?: HistorySummary[]) =>
    new Set([
      ...(await readComparisons()).flatMap((c) => [
        c.original,
        c.alternative,
        ...(c.sources ?? []),
      ]),
      ...(jobs ?? (await index())).flatMap((j) => j.preservedSources ?? []),
    ]);
  return {
    comparisons: {
      async list() {
        await writes.catch(() => {});
        return copy(await readComparisons());
      },
      save(value) {
        return enqueue(async () => {
          if (
            value.version !== 1 ||
            !idOK(value.id) ||
            !idOK(value.original) ||
            !idOK(value.alternative)
          )
            throw new Error("Invalid comparison identity.");
          const jobs = await index();
          if (
            ![
              value.original,
              value.alternative,
              ...(value.sources ?? []),
            ].every((id) =>
              jobs.some((j) => j.id === id && canInspectComparison(j)),
            )
          )
            throw new Error(
              "Only retained completed or inactive paused/interrupted jobs can be saved as comparisons.",
            );
          const safe = {
            version: 1,
            id: value.id,
            createdAt: value.createdAt,
            original: value.original,
            alternative: value.alternative,
            publications: value.publications,
            sources: value.sources,
            statistics: value.statistics,
            strategy: value.strategy,
            operationID: value.operationID,
            fingerprint: value.fingerprint,
          };
          await files.writeJSON(
            comparisonsPath,
            [
              safe,
              ...(await readComparisons()).filter((c) => c.id !== value.id),
            ],
            { tmpPath: comparisonsPath + ".tmp" },
          );
          listeners.forEach((f) => f());
        });
      },
      delete(id) {
        return enqueue(async () => {
          await files.writeJSON(
            comparisonsPath,
            (await readComparisons()).filter((c) => c.id !== id),
            { tmpPath: comparisonsPath + ".tmp" },
          );
          listeners.forEach((f) => f());
        });
      },
    },
    async *statistics(id) {
      await writes.catch(() => {});
      const summary = (await index()).find((j) => j.id === id);
      if (!summary) return;
      const raw = (await files.readJSON(path(id))) as Batch | null;
      if (
        !raw ||
        raw.version !== 1 ||
        raw.id !== id ||
        !Array.isArray(raw.entries)
      )
        throw new Error("Ordinary batch history is unavailable.");
      const connection = raw.queue?.snapshot.inference.connectionName;
      for (let i = 0; i < raw.entries.length; i++) {
        const manifest = raw.entries[i]!;
        let entry: BatchEntry | undefined = manifest;
        if (raw.queue) {
          const p = entryPath(id, i);
          if (await files.exists(p)) {
            try {
              entry = (await files.readJSON(p)) as BatchEntry;
            } catch {
              entry = undefined;
            }
          } else if (
            !["Queued", "Skipped unchanged", "Skipped outside mode"].includes(
              summary.entries[i]?.status ?? manifest.status,
            )
          )
            entry = undefined;
        }
        if (
          !entry ||
          entry.libraryID !== manifest.libraryID ||
          entry.key !== manifest.key ||
          ![
            "Queued",
            "Processing",
            "Completed",
            "Completed with notices",
            "Completed with unresolved issues",
            "Incomplete",
            "Failed",
            "Canceled or not processed",
            "Skipped unchanged",
            "Skipped outside mode",
          ].includes(entry.status) ||
          (entry.proposal &&
            (!Array.isArray(entry.proposal.warnings) ||
              !Array.isArray(entry.proposal.result?.assignedTermIds) ||
              !entry.proposal.result.assignedTermIds.every(
                (id) => typeof id === "string",
              )))
        ) {
          yield { entry: manifest, unavailable: true, connection };
        } else {
          const indexed = summary.entries[i];
          const source = indexed?.sourceSnapshot;
          if (
            indexed?.libraryID === entry.libraryID &&
            indexed.key === entry.key &&
            source?.attachmentKeys &&
            !entry.history?.sourceSnapshot?.attachmentKeys
          )
            entry.history = { ...entry.history, sourceSnapshot: source };
          yield { entry, connection };
        }
        if (i % 25 === 24)
          await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
    },
    recover() {
      return enqueue(async () => {
        const jobs = await index();
        const unfinished = jobs.filter((j) => j.queueState && !j.finished);
        for (const job of unfinished) {
          try {
            const batch = await load(job.id);
            if (batch) Object.assign(job, historySummary(batch));
          } catch {
            job.queueState = "interrupted";
            job.model = "Queue unreadable; original files preserved";
          }
        }
        // The last durable result may complete every unfinished job. Commit the
        // repaired summaries even when none remain unfinished after reconciliation.
        if (unfinished.length) await writeIndex(jobs);
      });
    },
    save(batch, entry) {
      if (batch.queue) return enqueue(() => saveQueue(batch, entry));
      return enqueue(async () => {
        if (deleted.has(batch.id))
          throw new Error("History record was deleted.");
        for (let i = 0; i < batch.entries.length; i++)
          await saveCompact(batch, batch.entries[i]!, i);
        const snapshot = copy(compactBatch(batch));
        const diagnostics = Object.fromEntries(
          batch.entries
            .filter((e) => e.proposal?.diagnostics)
            .map((e) => [`${e.libraryID}:${e.key}`, e.proposal!.diagnostics]),
        );
        const detailed = Object.keys(diagnostics).length
          ? copy(diagnostics)
          : undefined;
        if (deleted.has(snapshot.id))
          throw new Error("History record was deleted; close this old review.");
        const prior = await index();
        const previous = prior.find((j) => j.id === snapshot.id);
        const previousEntries = new Map(
          previous?.entries.map((e) => [`${e.libraryID}:${e.key}`, e]),
        );
        for (const entry of snapshot.entries) {
          const prior = previousEntries.get(`${entry.libraryID}:${entry.key}`);
          if (prior?.outdated)
            entry.history = { ...entry.history, outdated: true };
          if (
            prior?.sourceSnapshot?.attachmentKeys &&
            !entry.history?.sourceSnapshot?.attachmentKeys
          )
            entry.history = {
              ...entry.history,
              sourceSnapshot: prior.sourceSnapshot,
            };
        }
        if (detailed)
          await files.writeJSON(path(snapshot.id, true), detailed, {
            tmpPath: path(snapshot.id, true) + ".tmp",
          });
        await files.writeJSON(path(snapshot.id), snapshot, {
          tmpPath: path(snapshot.id) + ".tmp",
        });
        const summary = historySummary(
          snapshot,
          !!detailed || !!prior.find((v) => v.id === snapshot.id)?.diagnostics,
        );
        const jobs = [
          summary,
          ...prior.filter((j) => j.id !== snapshot.id),
        ].sort((a, b) => b.timestamp.localeCompare(a.timestamp));
        let count = 0;
        const pins = await pinned(jobs);
        const retained = jobs.filter(
          (j) =>
            pins.has(j.id) || !j.finished || ++count <= historyLimit(prefs),
        );
        await writeIndex(retained);
        for (const expired of jobs.filter((j) => !retained.includes(j)))
          await removeJob(expired.id);
      });
    },
    async list() {
      await writes.catch(() => {});
      const result: Batch[] = [];
      for (const summary of await index()) {
        try {
          const b = await load(summary.id);
          if (b) result.push(b);
        } catch {
          /* Other results remain accessible. */
        }
      }
      return result;
    },
    async summaries() {
      await writes.catch(() => {});
      return copy(await index());
    },
    async load(id) {
      let batch: Batch | undefined;
      await enqueue(async () => {
        const jobs = await index();
        const summary = jobs.find((j) => j.id === id);
        if (!summary) return;
        batch = await load(id);
        if (!batch) return;
        const migrated = copy(summary);
        if (await recoverSources(batch, migrated))
          await writeIndex(jobs.map((j) => (j.id === id ? migrated : j))).catch(
            () => {
              // Opening a readable result still works if migration cannot be saved.
            },
          );
      });
      return batch;
    },
    delete(id) {
      return enqueue(async () => {
        path(id);
        if ((await pinned()).has(id))
          throw new Error(
            "Delete saved comparisons or alternative jobs referencing this job before deleting its results.",
          );
        await writeIndex((await index()).filter((j) => j.id !== id));
        await removeJob(id);
      });
    },
    clear() {
      return enqueue(async () => {
        const jobs = await index();
        if ((await readComparisons()).length)
          throw new Error(
            "Delete saved comparisons before clearing their source history.",
          );
        await writeIndex([]);
        for (const j of jobs) await removeJob(j.id);
      });
    },
    async compactDiagnostics(id, entry) {
      await writes.catch(() => {});
      const summary = (await index()).find((j) => j.id === id);
      if (
        !summary ||
        entry.compactDiagnosticRecord?.version !== 1 ||
        ![0, 1].includes(entry.compactDiagnosticRecord.slot)
      )
        return undefined;
      let ordinals = compactOrdinals.get(summary);
      if (!ordinals) {
        ordinals = new Map(
          summary.entries.map((e, i) => [`${e.libraryID}:${e.key}`, i]),
        );
        compactOrdinals.set(summary, ordinals);
      }
      const i = ordinals.get(`${entry.libraryID}:${entry.key}`);
      if (i === undefined) return undefined;
      const p = compactPath(id, i, entry.compactDiagnosticRecord.slot);
      if (!(await files.exists(p))) return undefined;
      const raw = await files.readJSON(p),
        d = readCompactDiagnostics(raw);
      if (
        !d ||
        d.publication.libraryID !== entry.libraryID ||
        d.publication.key !== entry.key ||
        historyFingerprint(raw) !== entry.compactDiagnosticRecord.fingerprint
      )
        return undefined;
      return d;
    },
    async diagnostics(id) {
      await writes.catch(() => {});
      const batch = await load(id);
      if (batch?.queue) {
        const results: Record<string, unknown> = {};
        for (let i = 0; i < batch.entries.length; i++) {
          const p = entryPath(id, i).replace(/\.json$/u, "-diagnostics.json");
          if (await files.exists(p)) {
            const e = batch.entries[i]!;
            results[`${e.libraryID}:${e.key}`] = await files.readJSON(p);
          }
        }
        return results;
      }
      if (
        !(await index()).some((j) => j.id === id && j.diagnostics) ||
        !(await files.exists(path(id, true)))
      )
        return undefined;
      return files.readJSON(path(id, true)) as Promise<Record<string, unknown>>;
    },
    invalidate(items) {
      return enqueue(async () => {
        const wanted = new Set(items.map((i) => `${i.libraryID}:${i.key}`));
        let changed = false;
        const jobs = (await index()).map((j) => ({
          ...j,
          entries: j.entries.map((e) =>
            wanted.has(`${e.libraryID}:${e.key}`) && !e.outdated
              ? ((changed = true), { ...e, outdated: true })
              : e,
          ),
        }));
        if (changed) await writeIndex(jobs);
      });
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
