import {
  libraryOverview,
  performanceRows,
  performanceSummary,
  vocabularyUsage,
} from "./model.ts";
import type { StatisticsFilters, StatisticsSnapshot } from "./types.ts";
import type { VocabularyEngine } from "../vocabulary/engine.ts";
const cell = (value: unknown) => {
  let s = value === null || value === undefined ? "" : String(value);
  if (/^[=+@\-\t\r]/u.test(s)) s = "'" + s;
  return '"' + s.replaceAll('"', '""') + '"';
};
export function statisticsReport(
  snapshot: StatisticsSnapshot,
  engine: VocabularyEngine,
  known: VocabularyEngine[],
  filters: StatisticsFilters,
) {
  const usage = vocabularyUsage(snapshot, engine, known, filters),
    rows = performanceRows(snapshot.performance, filters);
  return {
    reportType: "classification-statistics",
    schemaVersion: 1,
    scope: snapshot.scope,
    calculatedAt: snapshot.calculatedAt,
    stale: snapshot.dirty,
    vocabulary: engine.identity,
    compatibilityVocabulary: snapshot.activeVocabulary,
    filters: { ...filters },
    library: libraryOverview(snapshot),
    availability: { ...snapshot.counts },
    vocabularyUsage: {
      total: usage.total,
      used: usage.used,
      unused: usage.unused,
      utilization: usage.utilization,
      dimensions: usage.dimensions,
      terms: usage.rows.map(({ ids, ...row }) => {
        void ids;
        return row;
      }),
    },
    savedComparisons: snapshot.comparisons ?? [],
    performance: performanceSummary(rows),
    connections: [...new Set(rows.map((r) => r.connection))].map(
      (connection) => ({
        connection,
        ...performanceSummary(rows.filter((r) => r.connection === connection)),
      }),
    ),
    warnings: snapshot.warnings,
    limitations: [
      "Current state and retained historical attempts are separate populations.",
      "Applied state requires recorded confirmation plus current accepted-tag presence; native tag membership does not establish ownership.",
      "Proposal and ownership term IDs are attributed only to exact retained vocabulary fingerprints.",
      "Unknown performance values are null; observed sums may be incomplete. Operational success is not scholarly classification accuracy.",
    ],
  };
}
export function* exportStatistics(
  snapshot: StatisticsSnapshot,
  engine: VocabularyEngine,
  known: VocabularyEngine[],
  filters: StatisticsFilters,
  format: "json" | "csv",
): Generator<string> {
  const report = statisticsReport(snapshot, engine, known, filters);
  if (format === "json") {
    yield JSON.stringify(report, null, 2) + "\n";
    return;
  }
  const metadata = [
    snapshot.scope.libraryID,
    snapshot.scope.libraryName,
    snapshot.scope.collectionID,
    snapshot.scope.collectionName,
    engine.identity.id,
    engine.identity.version,
    engine.identity.fingerprint,
    snapshot.calculatedAt,
    snapshot.dirty,
    JSON.stringify(filters),
  ];
  yield [
    "section",
    "name",
    "dimension",
    "metric",
    "value",
    "available",
    "missing",
    "label",
    "libraryID",
    "library",
    "collectionID",
    "collection",
    "vocabularyID",
    "vocabularyVersion",
    "vocabularyFingerprint",
    "calculatedAt",
    "stale",
    "filters",
  ]
    .map(cell)
    .join(",") + "\r\n";
  const row = (
    section: string,
    name: string,
    dimension: string,
    metric: string,
    value: unknown,
    available?: number,
    missing?: number,
    label?: string,
  ) =>
    [
      section,
      name,
      dimension,
      metric,
      value,
      available,
      missing,
      label,
      ...metadata,
    ]
      .map(cell)
      .join(",") + "\r\n";
  for (const [key, value] of Object.entries(report.library))
    yield row("library", "", "", key, value);
  for (const t of report.vocabularyUsage.terms)
    for (const key of ["actual", "proposed", "owned", "ambiguous"] as const)
      yield row(
        "vocabulary",
        t.id,
        t.dimension,
        key,
        t[key],
        undefined,
        undefined,
        t.label,
      );
  for (const key of ["total", "used", "unused", "utilization"] as const)
    yield row("vocabulary-summary", "", "", key, report.vocabularyUsage[key]);
  for (const d of report.vocabularyUsage.dimensions)
    for (const key of ["terms", "used", "assignments", "average"] as const)
      yield row("dimension", d.name, d.id, key, d[key]);
  for (const c of report.savedComparisons)
    for (const key of [
      "compared",
      "shared",
      "originalOnly",
      "alternativeOnly",
      "combined",
      "averageAgreement",
    ] as const)
      yield row(
        "saved-comparison",
        c.id,
        "",
        key,
        c.summary[key],
        undefined,
        undefined,
        c.createdAt,
      );
  for (const [key, value] of Object.entries(report.performance)) {
    if (typeof value === "object" && value !== null && "value" in value)
      yield row(
        "performance",
        "",
        "",
        key,
        value.value,
        value.available,
        value.missing,
      );
    else if (typeof value !== "object")
      yield row("performance", "", "", key, value);
    else if (key === "outcomes")
      for (const [outcome, count] of Object.entries(value ?? {}))
        yield row("performance", "", "", outcome, count);
  }
  for (const [key, value] of Object.entries(report.availability))
    yield row("availability", "", "", key, value);
  for (const group of report.connections) {
    for (const key of [
      "processed",
      "unique",
      "averageMs",
      "medianMs",
      "cacheHitRate",
    ] as const)
      yield row("connection", group.connection, "", key, group[key]);
    for (const key of [
      "requests",
      "embeddingRequests",
      "hits",
      "misses",
      "avoided",
      "activeMs",
    ] as const) {
      const m = group[key];
      yield row(
        "connection",
        group.connection,
        "",
        key,
        m.value,
        m.available,
        m.missing,
      );
    }
    for (const [key, value] of Object.entries(group.outcomes))
      yield row("connection", group.connection, "", key, value);
  }
  for (const warning of report.warnings)
    yield row("warning", "", "", "notice", warning);
}
