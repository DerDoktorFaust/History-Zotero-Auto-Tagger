import type { VocabularyEngine } from "../vocabulary/engine.ts";
import { normalize } from "../vocabulary/normalization.ts";
import type {
  Metric,
  PerformanceRow,
  StatisticsFilters,
  StatisticsSnapshot,
  UsageRow,
} from "./types.ts";
export const usageKey = (fingerprint: string, id: string) =>
  `${fingerprint}:${id}`;
export function metric(values: (number | undefined)[]): Metric {
  const valid = values.filter(
    (v): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0,
  );
  return {
    value: valid.length ? valid.reduce((a, b) => a + b, 0) : null,
    available: valid.length,
    missing: values.length - valid.length,
  };
}
export function libraryOverview(snapshot: StatisticsSnapshot) {
  const rows = snapshot.publications,
    count = (fn: (r: (typeof rows)[number]) => boolean) =>
      rows.filter(fn).length;
  const total = rows.length;
  return {
    total,
    saved: count((r) => r.saved),
    current: count((r) => r.classification === "current"),
    stale: count((r) => r.classification === "stale"),
    unknown: count((r) => r.classification === "unknown"),
    never: count((r) => r.classification === "never"),
    historyUnknown: count((r) => r.classification === "history_unknown"),
    attention: count((r) => r.attention),
    failed: count((r) => r.failed),
    applied: count((r) => r.application === "applied"),
    partial: count((r) => r.application === "partial"),
    unapplied: count((r) => r.application === "unapplied"),
    applicationUnknown: count((r) => r.application === "unknown"),
    totalTags: snapshot.counts.tagsUnavailable
      ? null
      : snapshot.counts.totalTags,
    ownedTags: snapshot.counts.ownershipUnavailable
      ? null
      : snapshot.counts.ownedTags,
    averageTags:
      total && !snapshot.counts.tagsUnavailable
        ? snapshot.counts.totalTags / total
        : null,
    coverage: total ? (count((r) => r.saved) / total) * 100 : null,
  };
}
/** Exact native labels only. Conflicting definitions/IDs in other available
 * vocabulary snapshots make unproven names ambiguous, rather than assigning IDs. */
export function vocabularyUsage(
  snapshot: StatisticsSnapshot,
  engine: VocabularyEngine,
  known: readonly VocabularyEngine[],
  filters: StatisticsFilters,
) {
  const selected = engine.identity.fingerprint;
  const signature = (t: VocabularyEngine["vocabulary"]["terms"][number]) =>
    JSON.stringify([t.id, t.facet, t.definition, t.scope_note]);
  const conflicts = new Set(snapshot.ambiguousLabels);
  const own = new Map(
    engine.vocabulary.terms.map((t) => [t.label, signature(t)]),
  );
  for (const other of known)
    for (const t of other.vocabulary.terms)
      if (own.has(t.label) && own.get(t.label) !== signature(t))
        conflicts.add(t.label);
  const q = normalize(filters.query);
  const all: UsageRow[] = engine.vocabulary.terms.map((t) => {
    const actualIDs = snapshot.tags.get(t.label)?.ids ?? [];
    const proven = snapshot.owned.get(usageKey(selected, t.id))?.ids ?? [];
    const proposed =
      snapshot.proposals.get(usageKey(selected, t.id))?.ids ?? [];
    // If a label is ambiguous, only exact fingerprint/ID ownership identifies it.
    const actual = conflicts.has(t.label) ? proven : actualIDs;
    return {
      id: t.id,
      label: t.label,
      dimension: t.facet,
      actual: actual.length,
      proposed: proposed.length,
      owned: proven.length,
      ambiguous: actualIDs.length - actual.length,
      ids:
        filters.usage === "owned"
          ? proven
          : filters.usage === "proposed"
            ? proposed
            : actual,
    };
  });
  const rows = all.filter(
    (r) =>
      (!filters.dimension || r.dimension === filters.dimension) &&
      (!filters.unused || r[filters.usage] === 0) &&
      (!q || normalize(r.label + " " + r.id).includes(q)),
  );
  rows.sort(
    (a, b) =>
      (filters.sort === "label"
        ? 0
        : filters.sort === "least"
          ? a[filters.usage] - b[filters.usage]
          : b[filters.usage] - a[filters.usage]) ||
      a.label.localeCompare(b.label) ||
      a.id.localeCompare(b.id),
  );
  return {
    rows,
    total: all.length,
    used: all.filter((r) => r.actual > 0).length,
    unused: all.filter((r) => r.actual === 0).length,
    utilization: all.length
      ? (all.filter((r) => r.actual > 0).length / all.length) * 100
      : null,
    dimensions: engine.vocabulary.facets.map((f) => {
      const terms = all.filter((r) => r.dimension === f.id);
      const assignments = terms.reduce((n, r) => n + r.actual, 0);
      return {
        id: f.id,
        name: f.name,
        terms: terms.length,
        used: terms.filter((r) => r.actual > 0).length,
        assignments,
        average: snapshot.publications.length
          ? assignments / snapshot.publications.length
          : null,
      };
    }),
  };
}
export function performanceRows(rows: PerformanceRow[], f: StatisticsFilters) {
  if (f.from && f.to && f.from > f.to)
    throw new Error("The start date must be on or before the end date.");
  return rows.filter(
    (r) =>
      (!f.model || r.model === f.model) &&
      (!f.connection || r.connection === f.connection) &&
      (!f.vocabulary || r.vocabulary?.fingerprint === f.vocabulary) &&
      (!f.batch || r.jobID === f.batch) &&
      (!f.from || r.timestamp.slice(0, 10) >= f.from) &&
      (!f.to || r.timestamp.slice(0, 10) <= f.to) &&
      (!(f.from || f.to) || /^\d{4}-\d{2}-\d{2}/u.test(r.timestamp)),
  );
}
export function performanceSummary(rows: PerformanceRow[]) {
  const processed = rows.filter((r) =>
    ["successful", "partial", "failed"].includes(r.outcome),
  );
  const timing = metric(processed.map((r) => r.ms));
  const samples = processed
    .map((r) => r.ms)
    .filter(
      (n): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0,
    )
    .sort((a, b) => a - b);
  const counts = Object.fromEntries(
    [
      "successful",
      "partial",
      "failed",
      "skipped",
      "pending",
      "running",
      "unprocessed",
      "unavailable",
    ].map((s) => [s, rows.filter((r) => r.outcome === s).length]),
  );
  const hits = metric(processed.map((r) => r.hits)),
    misses = metric(processed.map((r) => r.misses));
  // Paired observations only: do not divide differently observed populations.
  const pairs = processed.filter(
    (r) => r.hits !== undefined && r.misses !== undefined,
  );
  const pairedHits = pairs.reduce((n, r) => n + r.hits!, 0),
    pairedMisses = pairs.reduce((n, r) => n + r.misses!, 0);
  return {
    informationalNotices: rows.filter((r) => r.informationalNotices).length,
    attentionReasons: [
      ...new Set(
        rows.flatMap((r) => (r.attentionReason ? [r.attentionReason] : [])),
      ),
    ],
    jobs: new Set(rows.map((r) => r.jobID)).size,
    processed: processed.length,
    unique: new Set(processed.map((r) => r.publication)).size,
    outcomes: counts,
    attention: rows.filter((r) => r.attention).length,
    activeMs: metric(
      rows
        .filter(
          (r) =>
            ["successful", "partial", "failed"].includes(r.outcome) ||
            (r.outcome === "unprocessed" && r.attention),
        )
        .map((r) => r.ms),
    ),
    averageMs: timing.available ? timing.value! / timing.available : null,
    medianMs: samples.length
      ? (samples[Math.floor((samples.length - 1) / 2)]! +
          samples[Math.floor(samples.length / 2)]!) /
        2
      : null,
    requests: metric(processed.map((r) => r.requests)),
    embeddingRequests: metric(processed.map((r) => r.embeddingRequests)),
    hits,
    misses,
    avoided: metric(processed.map((r) => r.avoided)),
    cacheHitRate:
      pairedHits + pairedMisses
        ? (pairedHits / (pairedHits + pairedMisses)) * 100
        : null,
    cacheObserved: pairs.length,
  };
}
