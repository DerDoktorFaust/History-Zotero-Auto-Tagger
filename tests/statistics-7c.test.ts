import { CLASSIFICATION_REVISION } from "../src/history/batch-selection.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { performance } from "node:perf_hooks";
import { VocabularyCatalog } from "../src/vocabulary/catalog.ts";
import {
  StatisticsService,
  type StatisticsSource,
} from "../src/statistics/service.ts";
import {
  libraryOverview,
  performanceRows,
  performanceSummary,
  vocabularyUsage,
  metric,
} from "../src/statistics/model.ts";
import {
  statisticsDefaults,
  type StatisticsPublication,
  type StatisticsHistory,
  type StatisticsScope,
} from "../src/statistics/types.ts";
import {
  exportStatistics,
  statisticsReport,
} from "../src/statistics/export.ts";
import {
  nativeStatisticsSource,
  selectStatisticsPublications,
  selectedStatisticsScope,
  statisticsLibraries,
  type NativeStatisticsHost,
} from "../src/zotero/statistics-source.ts";
import {
  renderStatistics,
  StatisticsWindow,
} from "../src/zotero/statistics-window.ts";
import { nativeBatchStorage } from "../src/zotero/batch-storage.ts";
import { historySummary } from "../src/history/records.ts";
import {
  statisticsDOM,
  statisticsButton as button,
} from "./fixtures/statistics-dom.ts";
import { proposal } from "./fixtures/batch.ts";
import type { Batch, BatchEntry, BatchStorage } from "../src/batch.ts";
import type { Ownership, TagManager } from "../src/application/operations.ts";
import { readProfiles } from "../src/llm/profiles.ts";
const builtin = readFileSync(
  new URL("../vocabulary/scholarly-vocabulary.json", import.meta.url),
  "utf8",
);
const scope: StatisticsScope = {
  libraryID: 1,
  libraryName: "Synthetic Library",
};
function custom(n = 5) {
  return {
    schema_version: "1.1.0",
    vocabulary_version: "1",
    name: "Synthetic",
    created: "2026-12-27",
    description: "Synthetic statistics",
    status: "custom",
    classification_rules: ["Use substantive scope."],
    term_count: n,
    facets: [
      {
        id: "subject",
        name: "Subjects",
        definition: "Objects",
        assignment_rule: "Use objects.",
      },
      {
        id: "method",
        name: "Methods",
        definition: "Approaches",
        assignment_rule: "Use methods.",
      },
    ],
    terms: Array.from({ length: n }, (_, i) => ({
      id: `concept.t-${i}`,
      label: `Classification ${i}`,
      facet: i === 1 ? "method" : "subject",
      definition: `Definition ${i}`,
      scope_note: `Scope ${i}`,
      aliases: [],
      broader: [],
      implies: [],
      related: [],
      authority_refs: [],
    })),
    contextual_search_expressions: [],
  };
}
async function fixture(n = 6, terms = 5) {
  const catalog = new VocabularyCatalog(builtin, {
    read: async () => undefined,
    write: async () => {},
  });
  await catalog.initialize();
  const id = await catalog.import(JSON.stringify(custom(terms)));
  await catalog.select(id);
  const engine = catalog.active();
  const publications: StatisticsPublication[] = Array.from(
    { length: n },
    (_, i) => ({
      id: i + 1,
      libraryID: 1,
      key: `P${i + 1}`,
      metadataFingerprint: `meta-${i + 1}`,
      dateModified: "date",
      source: {
        complete: true,
        fingerprint: "sources",
        attachmentKeys: ["ATT"],
      },
      stamp: `stamp-${i + 1}`,
      tags: [{ tag: `Classification ${i % terms}`, type: 0 }],
      ownershipAvailable: true,
    }),
  );
  const rows: StatisticsHistory[] = [];
  function entry(
    i: number,
    status: BatchEntry["status"] = "Completed",
    jobID = "job-1",
    timestamp = "2026-12-20T10:00:00Z",
  ) {
    const p = proposal();
    p.result = {
      ...p.result,
      assignedTermIds: ["concept.t-0"],
      vocabularyIdentity: engine.identity,
    };
    p.model = "Model A";
    p.timing.totalMs = 100;
    p.inference.requests = 10;
    p.semantic = {
      enabled: true,
      status: "success",
      cache: "hit",
      requests: 1,
      inputs: 2,
      requestMs: 2,
      totalMs: 2,
      passageCount: 10,
      documentCache: {
        status: "hit",
        reused: 9,
        embedded: 1,
        requestsAvoided: 1,
        compatibilityRequests: 0,
        lookupMs: 1,
        embeddingMs: 1,
      },
    };
    const e: BatchEntry = {
      id: i,
      libraryID: 1,
      key: `P${i}`,
      title: `Publication ${i}`,
      status,
      applied: 0,
      elapsedMs: 100,
      startedAt: timestamp,
      completedAt: timestamp,
      proposal: status === "Failed" ? undefined : p,
      history: {
        vocabulary: engine.identity,
        metadataFingerprint: `meta-${i}`,
        configurationFingerprint: "config",
        classificationRevision: CLASSIFICATION_REVISION,
        dateModified: "date",
        sourceSnapshot: {
          complete: true,
          fingerprint: "sources",
          attachmentKeys: ["ATT"],
        },
      },
    };
    const record = { jobID, timestamp, connection: "Connection A", entry: e };
    rows.push(record);
    return e;
  }
  let reads = 0,
    historyReads = 0,
    busy = false,
    notify = () => {},
    configuration: string | undefined = "config",
    yields = 0;
  const source: StatisticsSource = {
    references: async (s) =>
      publications
        .filter(
          (p) => p.libraryID === s.libraryID && (!s.collectionID || p.id <= 2),
        )
        .map(({ id, libraryID, key }) => ({ id, libraryID, key })),
    publication: async (ref) => {
      reads++;
      return publications.find((p) => p.id === ref.id)!;
    },
    async *history() {
      historyReads++;
      yield* rows;
    },
    configuration: () => configuration,
    busy: () => busy,
    subscribe: (fn) => {
      notify = fn;
      return () => {
        notify = () => {};
      };
    },
    yield: async () => {
      yields++;
      await Promise.resolve();
    },
  };
  const service = new StatisticsService(catalog, source);
  function owner(i: number, accepted = ["Classification 0"], jobID = "job-1") {
    const p = publications.find((p) => p.id === i)!;
    const o: Ownership = {
      publication: { id: i, libraryID: 1, key: p.key, title: "" },
      stamp: p.stamp!,
      operationID: "op",
      timestamp: "2026-12-20",
      tags: accepted.map((tag, j) => ({
        tag,
        type: 0,
        termID: `concept.t-${j}`,
        vocabulary: engine.identity.fingerprint,
        operationID: "op",
        lastOperation: "op",
        classificationID: jobID,
      })),
      applications: { [jobID]: { accepted, state: "Applied" } },
    };
    p.ownership = o;
    return o;
  }
  return {
    catalog,
    engine,
    id,
    service,
    source,
    publications,
    rows,
    entry,
    owner,
    reads: () => reads,
    historyReads: () => historyReads,
    notify: () => notify(),
    setBusy: (v: boolean) => {
      busy = v;
    },
    setConfiguration: (v: string | undefined) => {
      configuration = v;
    },
    yields: () => yields,
  };
}

test("7C classification coverage partitions current, stale, unknown and never without duplicating historical results", async () => {
  const f = await fixture();
  f.entry(1);
  f.entry(2);
  const missing = f.entry(3);
  delete missing.history!.sourceSnapshot;
  f.entry(6);
  f.entry(5, "Failed");
  f.entry(1, "Completed", "older", "2026-11-01T10:00:00Z");
  f.publications[1]!.metadataFingerprint = "changed";
  f.owner(1);
  const s = await f.service.calculate(scope),
    v = libraryOverview(s);
  assert.equal(v.total, 6);
  assert.equal(v.saved, 4);
  assert.equal(v.current, 2);
  assert.equal(v.stale, 1);
  assert.equal(v.unknown, 1);
  assert.equal(v.never, 2);
  assert.equal(v.failed, 1);
  assert.equal(v.attention, 1);
  assert.equal(
    v.current + v.stale + v.unknown + v.never + v.historyUnknown,
    v.total,
  );
  assert.equal(v.coverage, (4 / 6) * 100);
  assert.equal(v.applied, 1);
  assert.equal(v.unapplied, 3);
  f.service.dispose();
});

test("7C latest failed attempt overlaps a retained successful result instead of erasing it", async () => {
  const f = await fixture(1);
  f.entry(1, "Completed", "success", "2026-12-01");
  f.entry(1, "Failed", "failure", "2026-12-21");
  const v = libraryOverview(await f.service.calculate(scope));
  assert.equal(v.saved, 1);
  assert.equal(v.failed, 1);
  assert.equal(v.attention, 1);
  assert.equal(v.never, 0);
  f.service.dispose();
});

test("7C freshness detects metadata, source, configuration, revision and vocabulary changes conservatively", async () => {
  for (const change of [
    "metadata",
    "source",
    "configuration",
    "revision",
    "vocabulary",
    "outdated",
    "missing",
  ]) {
    const f = await fixture(1),
      e = f.entry(1);
    if (change === "metadata") f.publications[0]!.metadataFingerprint = "new";
    if (change === "source")
      f.publications[0]!.source!.attachmentKeys = ["REPLACEMENT"];
    if (change === "configuration") f.setConfiguration("new");
    if (change === "revision") e.history!.classificationRevision = "old";
    if (change === "vocabulary") await f.catalog.restore();
    if (change === "outdated") e.history!.outdated = true;
    if (change === "missing") delete e.history!.configurationFingerprint;
    const s = await f.service.calculate(scope);
    assert.equal(
      s.publications[0]!.classification,
      change === "missing" ? "unknown" : "stale",
    );
    f.service.dispose();
  }
});

test("7C application is independent of classification and vocabulary membership never creates ownership", async () => {
  const f = await fixture(3);
  f.entry(1);
  f.entry(2);
  f.entry(3);
  f.owner(1);
  const owner = f.owner(2, ["Classification 1", "Classification 2"]);
  owner.stamp = "old";
  const s = await f.service.calculate(scope),
    v = libraryOverview(s);
  assert.equal(v.current, 3);
  assert.equal(v.applied, 1);
  assert.equal(v.partial, 1);
  assert.equal(v.unapplied, 1);
  assert.equal(v.totalTags, 3);
  assert.equal(v.ownedTags, 1);
  assert.equal(v.averageTags, 1);
  f.service.dispose();
});

test("7C tag removal and undo change refreshed application and owned counts, not saved results", async () => {
  const f = await fixture(1);
  f.entry(1);
  const owner = f.owner(1);
  let s = await f.service.calculate(scope);
  assert.equal(libraryOverview(s).ownedTags, 1);
  f.publications[0]!.tags = [];
  owner.tags = [];
  owner.applications["job-1"]!.state = "Undone or removed";
  f.notify();
  assert.equal(await f.service.calculate(scope), s);
  assert.equal(s.dirty, true);
  s = await f.service.calculate(scope, true);
  assert.equal(libraryOverview(s).totalTags, 0);
  assert.equal(libraryOverview(s).ownedTags, 0);
  assert.equal(libraryOverview(s).unapplied, 1);
  assert.equal(libraryOverview(s).saved, 1);
  f.service.dispose();
});

test("7C actual tags, saved proposals and exact fingerprint ownership remain distinct", async () => {
  const f = await fixture(2);
  f.entry(1);
  f.entry(2);
  f.owner(1);
  const s = await f.service.calculate(scope),
    u = vocabularyUsage(s, f.engine, f.service.known, statisticsDefaults());
  const term = u.rows.find((t) => t.id === "concept.t-0")!;
  assert.equal(term.actual, 1);
  assert.equal(term.proposed, 2);
  assert.equal(term.owned, 1);
  assert.equal(u.used, 2);
  assert.equal(u.unused, 3);
  assert.equal(u.utilization, 40);
  assert.equal(u.dimensions.find((d) => d.id === "subject")!.average, 0.5);
  f.service.dispose();
});

test("7C ambiguous labels across custom vocabulary versions require exact provenance", async () => {
  const f = await fixture(2);
  f.entry(1);
  f.owner(1);
  const conflicting = custom();
  conflicting.name = "Other meanings";
  conflicting.vocabulary_version = "2";
  conflicting.terms[0]!.definition = "Different meaning";
  await f.catalog.import(JSON.stringify(conflicting));
  f.publications[1]!.tags = [{ tag: "Classification 0", type: 0 }];
  const s = await f.service.calculate(scope),
    u = vocabularyUsage(s, f.engine, f.service.known, statisticsDefaults()),
    term = u.rows.find((t) => t.id === "concept.t-0")!;
  assert.equal(term.actual, 1);
  assert.equal(term.ambiguous, 1);
  assert.equal(term.owned, 1);
  assert.equal(term.proposed, 1);
  f.service.dispose();
});

test("7C exact labels exclude aliases, case variants and substrings", async () => {
  const f = await fixture(1);
  f.publications[0]!.tags = [
    { tag: "classification 0", type: 0 },
    { tag: "Classification 0 extra", type: 0 },
  ];
  const s = await f.service.calculate(scope),
    u = vocabularyUsage(s, f.engine, f.service.known, statisticsDefaults());
  assert.equal(u.used, 0);
  assert.equal(libraryOverview(s).totalTags, 2);
  f.service.dispose();
});

test("7C usage sorting, unused terms, dimension filters and Unicode-aware local search do not rescan", async () => {
  const f = await fixture(3),
    s = await f.service.calculate(scope),
    filters = statisticsDefaults();
  const reads = f.reads();
  filters.sort = "least";
  filters.unused = true;
  let u = vocabularyUsage(s, f.engine, f.service.known, filters);
  assert.equal(u.rows.length, 2);
  filters.unused = false;
  filters.dimension = "method";
  filters.query = "ＣＬＡＳＳＩＦＩＣＡＴＩＯＮ";
  u = vocabularyUsage(s, f.engine, f.service.known, filters);
  assert.equal(u.rows.length, 1);
  assert.equal(u.rows[0]!.dimension, "method");
  assert.equal(f.reads(), reads);
  f.service.dispose();
});

test("7C library and collection scopes isolate publications, usage and historical identities", async () => {
  const f = await fixture(4);
  f.entry(1);
  f.entry(3);
  f.publications[3]!.libraryID = 2;
  const other = f.entry(4);
  other.libraryID = 2;
  const s = await f.service.calculate({
    ...scope,
    collectionID: 10,
    collectionName: "Collection",
  });
  assert.equal(s.publications.length, 2);
  assert.equal(s.performance.length, 1);
  assert.ok(s.performance.every((r) => r.publication.startsWith("1:")));
  assert.equal(s.counts.totalTags, 2);
  f.service.dispose();
});

test("7C missing/unscoped legacy records remain unknown and do not turn missing metrics into zero", async () => {
  const f = await fixture(2);
  f.rows.push({ jobID: "legacy", timestamp: "", unavailable: true });
  f.rows.push({
    jobID: "missing",
    timestamp: "2026-12-20",
    entry: { ...f.entry(1) },
    unavailable: true,
  });
  f.rows.splice(1, 1);
  const s = await f.service.calculate(scope);
  assert.ok(
    s.publications.every((r) => r.classification === "history_unknown"),
  );
  assert.equal(s.counts.legacyJobs, 1);
  assert.equal(s.counts.missingHistoryRecords, 1);
  assert.equal(performanceSummary(s.performance).requests.value, null);
  f.service.dispose();
});

test("7C missing native tags/provenance make totals unavailable while preserving observed usage", async () => {
  const f = await fixture(2);
  f.entry(1);
  f.publications[0]!.tags = undefined;
  f.publications[1]!.ownershipAvailable = false;
  const s = await f.service.calculate(scope),
    v = libraryOverview(s);
  assert.equal(v.totalTags, null);
  assert.equal(v.ownedTags, null);
  assert.equal(v.averageTags, null);
  assert.equal(v.applicationUnknown, 1);
  assert.ok(s.warnings.length);
  f.service.dispose();
});

test("7C zero-publication libraries have zero counts and no invented percentages or averages", async () => {
  const f = await fixture(0),
    s = await f.service.calculate(scope),
    v = libraryOverview(s);
  assert.equal(v.total, 0);
  assert.equal(v.totalTags, 0);
  assert.equal(v.coverage, null);
  assert.equal(v.averageTags, null);
  assert.equal(
    vocabularyUsage(s, f.engine, [], statisticsDefaults()).unused,
    5,
  );
  assert.equal(performanceSummary(s.performance).averageMs, null);
  f.service.dispose();
});

test("7C performance distinguishes attempts, unique publications, outcomes and observed zero metrics", async () => {
  const f = await fixture(2);
  const a = f.entry(1),
    b = f.entry(1, "Completed", "job-2", "2026-12-21"),
    c = f.entry(2, "Failed", "job-2", "2026-12-21");
  b.elapsedMs = 300;
  b.proposal!.inference.requests = 0;
  c.elapsedMs = undefined;
  const s = await f.service.calculate(scope),
    p = performanceSummary(s.performance);
  assert.equal(p.jobs, 2);
  assert.equal(p.processed, 3);
  assert.equal(p.unique, 2);
  assert.equal(p.outcomes.failed, 1);
  assert.equal(p.averageMs, 200);
  assert.equal(p.medianMs, 200);
  assert.deepEqual(p.requests, { value: 10, available: 2, missing: 1 });
  assert.equal(p.activeMs.missing, 1);
  assert.equal(a.status, "Completed");
  f.service.dispose();
});

test("7C historical model, connection, vocabulary, date and batch filters use cached projections", async () => {
  const f = await fixture(1);
  f.entry(1, "Completed", "a", "2026-12-01");
  const b = f.entry(1, "Completed", "b", "2026-12-21");
  b.proposal!.model = "Model B";
  f.rows[1]!.connection = "Connection B";
  const s = await f.service.calculate(scope),
    filters = statisticsDefaults();
  filters.model = "Model B";
  filters.connection = "Connection B";
  filters.vocabulary = f.engine.identity.fingerprint;
  filters.from = "2026-12-21";
  filters.to = "2026-12-21";
  filters.batch = "b";
  assert.equal(performanceRows(s.performance, filters).length, 1);
  filters.to = "2026-12-01";
  assert.throws(() => performanceRows(s.performance, filters), /start date/);
  assert.equal(f.reads(), 1);
  f.service.dispose();
});

test("7C metrics distinguish a known zero from absent values and use paired cache denominators", () => {
  assert.deepEqual(metric([0, undefined, NaN, -1]), {
    value: 0,
    available: 1,
    missing: 3,
  });
  assert.equal(metric([]).value, null);
  const base = {
    jobID: "j",
    timestamp: "2026-12-21",
    publication: "1:A",
    model: "m",
    connection: "c",
    outcome: "successful",
    attention: false,
  };
  const p = performanceSummary([
    { ...base, hits: 9, misses: 1 },
    { ...base, hits: 100 },
  ]);
  assert.equal(p.cacheHitRate, 90);
  assert.equal(p.cacheObserved, 1);
  assert.equal(p.misses.missing, 1);
});

test("7C JSON/CSV exports include scope, identities, dates and filters without sensitive payloads", async () => {
  const f = await fixture(1);
  const e = f.entry(1);
  Object.assign(e.proposal!, {
    rawResponse: "SECRET_RESPONSE",
    fullText: "SECRET_TEXT",
    apiToken: "SECRET_TOKEN",
    vectors: [12345],
  });
  const s = await f.service.calculate(scope),
    filters = statisticsDefaults();
  filters.query = '=HYPERLINK("malicious")';
  const report = statisticsReport(s, f.engine, f.service.known, filters);
  assert.equal(report.scope.libraryID, 1);
  assert.equal(report.vocabulary.fingerprint, f.engine.identity.fingerprint);
  assert.equal(report.filters.query, filters.query);
  const json = [
    ...exportStatistics(s, f.engine, f.service.known, filters, "json"),
  ].join("");
  assert.equal(JSON.parse(json).reportType, "classification-statistics");
  assert.ok(!json.includes("SECRET_"));
  const csv = [
    ...exportStatistics(s, f.engine, f.service.known, filters, "csv"),
  ].join("");
  assert.ok(csv.startsWith('"section"'));
  assert.ok(csv.includes("vocabularyFingerprint"));
  assert.ok(!csv.includes("SECRET_"));
  f.service.dispose();
});

test("7C cache invalidation is lightweight, explicit refresh updates and concurrent reads serialize", async () => {
  const f = await fixture(2);
  const [a, b] = await Promise.all([
    f.service.calculate(scope),
    f.service.calculate(scope),
  ]);
  assert.equal(a, b);
  assert.equal(f.reads(), 2);
  for (let i = 0; i < 100; i++) f.notify();
  assert.equal(f.reads(), 2);
  assert.equal(f.service.peek(scope)!.dirty, true);
  assert.equal(await f.service.calculate(scope), a);
  await f.service.calculate(scope, true);
  assert.equal(f.reads(), 4);
  assert.equal(f.historyReads(), 2);
  f.setConfiguration("new");
  assert.equal(f.service.peek(scope)!.dirty, true);
  f.service.dispose();
});

test("7C active processing defers aggregation and an interrupted refresh preserves the old snapshot", async () => {
  const f = await fixture(30);
  const old = await f.service.calculate(scope);
  f.setBusy(true);
  await assert.rejects(f.service.calculate(scope, true), /deferred/);
  assert.equal(f.service.peek(scope), old);
  f.setBusy(false);
  const original = f.source.publication;
  f.source.publication = async (ref, verify) => {
    const p = await original(ref, verify);
    f.setBusy(true);
    return p;
  };
  await assert.rejects(f.service.calculate(scope, true), /processing started/);
  assert.equal(f.service.peek(scope), old);
  f.service.dispose();
});

test("7C statistics and exports make no inference, embedding, discovery or network requests", async () => {
  const previous = globalThis.fetch;
  let requests = 0;
  globalThis.fetch = async () => {
    requests++;
    throw new Error("Network forbidden");
  };
  try {
    const f = await fixture(2);
    f.entry(1);
    const s = await f.service.calculate(scope);
    vocabularyUsage(s, f.engine, [], statisticsDefaults());
    assert.ok(
      [...exportStatistics(s, f.engine, [], statisticsDefaults(), "json")]
        .length,
    );
    assert.equal(requests, 0);
    f.service.dispose();
  } finally {
    globalThis.fetch = previous;
  }
});

function nativeFixture() {
  const items = new Map<number, Record<string, unknown>>();
  for (let id = 1; id <= 5; id++)
    items.set(id, {
      id,
      key: `P${id}`,
      libraryID: id === 5 ? 2 : 1,
      dateModified: "date",
      deleted: id === 4,
      isFeedItem: false,
      isRegularItem: () => id !== 3,
      getDisplayTitle: () => `Publication ${id}`,
      itemTypeID: 1,
      getField: () => "",
      getCreatorsJSON: () => [],
      loadDataType: async () => {},
      getTags: () => [{ tag: "Classification 0", type: 0 }],
    });
  let selected: number[] = [];
  const collections = new Map([
    [
      10,
      {
        id: 10,
        libraryID: 1,
        name: "Test collection",
        loadDataType: async () => {},
        getChildItems: () => [1, 3, 4, 5],
      },
    ],
    [
      20,
      {
        id: 20,
        libraryID: 2,
        name: "Other",
        loadDataType: async () => {},
        getChildItems: () => [5],
      },
    ],
  ]);
  const host = {
    Libraries: {
      getAll: () => [
        { libraryID: 1, name: "Personal", libraryType: "user" },
        { libraryID: 2, name: "Group", libraryType: "group" },
        { libraryID: 3, name: "Feed", libraryType: "feed" },
      ],
    },
    Items: {
      getAll: async (
        libraryID: number,
        top: boolean,
        deleted: boolean,
        ids: boolean,
      ) => {
        assert.deepEqual([top, deleted, ids], [true, false, true]);
        return [...items.values()]
          .filter((i) => i.libraryID === libraryID)
          .map((i) => i.id as number);
      },
      getAsync: async (id: number) => items.get(id),
    },
    Collections: { getAsync: async (id: number) => collections.get(id) },
    ItemTypes: { getName: () => "book" },
    getMainWindow: () => ({
      ZoteroPane: {
        getSelectedLibraryIDs: () => [1],
        getSelectedCollection: () => collections.get(10),
        selectItems: async (ids: number[]) => {
          selected = ids;
          return true;
        },
      },
    }),
  } as unknown as NativeStatisticsHost;
  return { host, items, selected: () => selected };
}

test("7C native sources exclude nonpublications, deleted items and unrelated libraries", async () => {
  const f = nativeFixture(),
    source = nativeStatisticsSource(
      f.host,
      { summaries: async () => [] } as unknown as BatchStorage,
      undefined,
      async () => [],
      () => "config",
      () => false,
    );
  assert.equal(statisticsLibraries(f.host).length, 2);
  assert.equal(selectedStatisticsScope(f.host, true)?.collectionID, 10);
  assert.deepEqual(
    (await source.references(scope)).map((r) => r.id),
    [1, 2],
  );
  assert.deepEqual(
    (await source.references({ ...scope, collectionID: 10 })).map((r) => r.id),
    [1],
  );
  await assert.rejects(
    source.references({ ...scope, collectionID: 20 }),
    /another library/,
  );
  await assert.rejects(
    source.references({ ...scope, libraryID: 3 }),
    /available personal/,
  );
});

test("7C native metadata, tag and provenance reads never write or extract document text", async () => {
  const f = nativeFixture();
  let inventories = 0,
    writes = 0;
  f.items.get(1)!.save = () => {
    writes++;
  };
  const tags = {
    journal: { ownership: async () => undefined },
  } as unknown as TagManager;
  const source = nativeStatisticsSource(
    f.host,
    {} as BatchStorage,
    tags,
    async () => {
      inventories++;
      return [];
    },
    () => "config",
    () => false,
  );
  const p = await source.publication({ id: 1, libraryID: 1, key: "P1" }, true);
  assert.equal(p.tags?.length, 1);
  assert.equal(p.ownershipAvailable, true);
  assert.ok(p.stamp);
  assert.equal(p.source?.complete, true);
  assert.equal(inventories, 1);
  assert.equal(writes, 0);
});

test("7C navigation rechecks selected scope and uses native selection without persistent searches", async () => {
  const f = nativeFixture();
  await selectStatisticsPublications(
    f.host,
    { ...scope, collectionID: 10 },
    [1, 2, 3, 4, 5],
  );
  assert.deepEqual(f.selected(), [1]);
  await selectStatisticsPublications(f.host, scope, [1, 2, 5]);
  assert.deepEqual(f.selected(), [1, 2]);
  await assert.rejects(
    selectStatisticsPublications(f.host, scope, []),
    /No publications/,
  );
});

test("7C real statistics controls reuse snapshots, export and navigate without rescanning", async () => {
  const f = await fixture(2);
  f.entry(1);
  f.owner(1);
  const root = statisticsDOM();
  let selected: number[] = [],
    exported = "",
    explored = "";
  const view = renderStatistics(root as unknown as HTMLElement, f.service, {
    libraries: () => [scope],
    selected: () => scope,
    select: async (_scope, ids) => {
      selected = ids;
    },
    export: async (_name, chunks) => {
      exported = [...chunks].join("");
    },
    explorer: async (_parent, id) => {
      explored = id;
    },
  });
  assert.equal(f.reads(), 0);
  assert.match(root.textContent, /Refresh Statistics/);
  await button(root, "Refresh Statistics").fire("click");
  assert.equal(f.reads(), 2);
  assert.match(root.textContent, /Classification coverage/);
  await button(root, "Vocabulary Usage").fire("click");
  assert.match(root.textContent, /Terms in current use/);
  await button(root, "Classification 0").fire("click");
  assert.equal(explored, f.id);
  await button(root, "1").fire("click");
  assert.ok(selected.length);
  await button(root, "Processing Performance").fire("click");
  assert.match(root.textContent, /does not measure scholarly/);
  await button(root, "Export JSON…").fire("click");
  assert.equal(JSON.parse(exported).scope.libraryID, 1);
  assert.equal(f.reads(), 2);
  f.notify();
  assert.match(root.textContent, /Changes detected/);
  view.dispose();
  f.service.dispose();
});

test("7C statistics windows are modeless, reuse one instance and retain cache on close", async () => {
  const f = await fixture(1);
  await f.service.calculate(scope);
  const windows: { closed: boolean; close(): void }[] = [];
  const parent = {
    openDialog: (_url: string, _name: string, features: string) => {
      assert.match(features, /dialog=no/);
      const root = statisticsDOM(),
        events = new EventTarget();
      const win = {
        closed: false,
        document: Object.assign(root.ownerDocument, {
          getElementById: () => root,
        }),
        focus: () => {},
        addEventListener: events.addEventListener.bind(events),
        close() {
          this.closed = true;
          events.dispatchEvent(new Event("unload"));
        },
      };
      root.ownerDocument.defaultView = win as unknown as Window;
      windows.push(win);
      return win;
    },
  } as unknown as Window;
  const controller = new StatisticsWindow(f.service, {
    libraries: () => [scope],
    selected: () => scope,
    select: async () => {},
    export: async () => {},
    explorer: async () => {},
  });
  await Promise.all([controller.open(parent), controller.open(parent)]);
  assert.equal(windows.length, 1);
  controller.close();
  await controller.open(parent);
  assert.equal(windows.length, 2);
  assert.equal(f.reads(), 1);
  controller.dispose();
});

test("7C ordinary history statistics stream reads one queue record at a time and never loads diagnostics", async () => {
  const f = await fixture(2);
  f.entry(1);
  f.entry(2);
  const files = new Map<string, unknown>(),
    reads: string[] = [];
  const storage = nativeBatchStorage("/synthetic", {
    exists: async (p) => files.has(p),
    readJSON: async (p) => {
      reads.push(p);
      return structuredClone(files.get(p));
    },
    writeJSON: async (p, v) => {
      files.set(p, structuredClone(v));
    },
  });
  const profiles = readProfiles({ get: () => undefined });
  const inference = profiles.profiles[0]!;
  const batch: Batch = {
    version: 1,
    id: "queue",
    timestamp: "2026-12-20",
    pluginVersion: "test",
    elapsedMs: 200,
    finished: true,
    rejected: [],
    entries: f.rows.map((r) => r.entry!),
    queue: {
      version: 1,
      state: "completed",
      snapshot: {
        inference,
        embedding: {
          enabled: false,
          apiBaseURL: "http://127.0.0.1:1234/v1",
          modelIdentifier: "embedding",
          auth: "none",
          instructionMode: "none",
          queryInstruction: "",
          expansion: false,
        },
        admission: {},
        vocabulary: f.engine.identity,
        revision: CLASSIFICATION_REVISION,
        diagnostics: false,
      } as Batch["queue"] extends { snapshot: infer S } ? S : never,
    },
  };
  // The read path consumes an existing ordinary manifest and independent records.
  files.set("/synthetic/history-auto-tagger-batches-v1.json", {
    version: 2,
    jobs: [historySummary(batch)],
  });
  files.set("/synthetic/history-auto-tagger-batch-queue.json", {
    ...batch,
    entries: batch.entries.map((e) => ({
      ...e,
      proposal: undefined,
      status: "Queued",
    })),
  });
  for (let i = 0; i < 2; i++)
    files.set(
      `/synthetic/history-auto-tagger-batch-queue-publication-${i}.json`,
      batch.entries[i],
    );
  const iterator = storage.statistics!("queue")[Symbol.asyncIterator]();
  await iterator.next();
  assert.equal(reads.filter((p) => /-publication-/.test(p)).length, 1);
  await iterator.next();
  assert.equal(reads.filter((p) => /-publication-/.test(p)).length, 2);
  assert.ok(!reads.some((p) => p.includes("diagnostics")));
  f.service.dispose();
});

test("7C synthetic 5,000 publications / 5,000 terms / 450,000 assignments remain bounded", async (t) => {
  const f = await fixture(0, 5000);
  globalThis.gc?.();
  const baseHeap = process.memoryUsage().heapUsed,
    start = performance.now();
  let peakHeap = baseHeap;
  let reads = 0,
    yields = 0;
  f.source.references = async () =>
    Array.from({ length: 5000 }, (_, i) => ({
      id: i + 1,
      libraryID: 1,
      key: `S${i}`,
    }));
  f.source.publication = async (ref) => {
    reads++;
    return {
      ...ref,
      ownershipAvailable: true,
      tags: Array.from({ length: 90 }, (_, j) => ({
        tag: `Classification ${(ref.id * 90 + j) % 5000}`,
        type: 0,
      })),
    };
  };
  const proposed = proposal();
  proposed.result = {
    ...proposed.result,
    assignedTermIds: Array.from({ length: 90 }, (_, j) => `concept.t-${j}`),
    vocabularyIdentity: f.engine.identity,
  };
  proposed.model = "Scale model";
  f.source.history = async function* () {
    for (let batch = 0; batch < 3; batch++)
      for (let i = 0; i < 5000; i++)
        yield {
          jobID: `scale-${batch}`,
          timestamp: `2026-12-${20 + batch}`,
          connection: "Synthetic connection",
          entry: {
            id: i + 1,
            libraryID: 1,
            key: `S${i}`,
            title: "Synthetic",
            status: "Completed",
            applied: 0,
            elapsedMs: 100,
            proposal: proposed,
            history: { vocabulary: f.engine.identity },
          },
        };
  };
  f.source.yield = async () => {
    yields++;
    peakHeap = Math.max(peakHeap, process.memoryUsage().heapUsed);
    await new Promise<void>((r) => setTimeout(r, 0));
  };
  const s = await f.service.calculate(scope),
    elapsedMs = performance.now() - start,
    heapGrowth = process.memoryUsage().heapUsed - baseHeap;
  assert.equal(libraryOverview(s).total, 5000);
  assert.equal(libraryOverview(s).totalTags, 450000);
  assert.equal(s.tags.size, 5000);
  assert.equal(
    vocabularyUsage(s, f.engine, [], statisticsDefaults()).used,
    5000,
  );
  assert.equal(reads, 5000);
  assert.equal(s.performance.length, 15000);
  assert.equal(performanceSummary(s.performance).unique, 5000);
  assert.ok(yields >= 800);
  assert.ok(heapGrowth < 192 * 1024 * 1024);
  const root = statisticsDOM(),
    view = renderStatistics(
      root as unknown as HTMLElement,
      f.service,
      {
        libraries: () => [scope],
        selected: () => scope,
        select: async () => {},
        export: async () => {},
        explorer: async () => {},
      },
      { vocabularyId: f.id, termId: "" },
    );
  await button(root, "Vocabulary Usage").fire("click");
  assert.ok(root.querySelectorAll("tr").length < 60);
  assert.equal(reads, 5000);
  assert.equal(
    [...s.tags.values()].reduce((n, c) => n + c.ids.length, 0),
    450000,
  );
  t.diagnostic(
    JSON.stringify({
      publications: 5000,
      vocabularyTerms: 5000,
      tagAssignments: 450000,
      elapsedMs: Number(elapsedMs.toFixed(2)),
      incrementalHeapBytes: heapGrowth,
      sampledPeakHeapGrowthBytes: peakHeap - baseHeap,
      historicalRecords: 15000,
      garbageCollectionExposed: typeof globalThis.gc === "function",
      yields,
      maximumRenderedTermRows: 50,
    }),
  );
  view.dispose();
  f.service.dispose();
});

test("7C unknown owned vocabulary identities do not become selected-term assignments", async () => {
  const f = await fixture(1);
  const owner = f.owner(1);
  owner.tags[0]!.vocabulary = "unavailable-fingerprint";
  const s = await f.service.calculate(scope),
    row = vocabularyUsage(
      s,
      f.engine,
      f.service.known,
      statisticsDefaults(),
    ).rows.find((r) => r.id === "concept.t-0")!;
  assert.equal(libraryOverview(s).ownedTags, 1);
  assert.equal(row.owned, 0);
  assert.equal(row.actual, 0);
  assert.equal(row.ambiguous, 1);
  f.service.dispose();
});

test("7C notifications mark stale once without repeated UI work and detect changes during collection", async () => {
  const f = await fixture(2);
  await f.service.calculate(scope);
  let paints = 0;
  f.service.subscribe(() => {
    paints++;
  });
  for (let i = 0; i < 1000; i++) f.notify();
  assert.equal(paints, 1);
  const original = f.source.publication;
  f.source.publication = async (ref, verify) => {
    const p = await original(ref, verify);
    f.notify();
    return p;
  };
  const s = await f.service.calculate(scope, true);
  assert.equal(s.dirty, true);
  f.service.dispose();
});

test("7C CSV protects formula-like labels and includes per-connection metric availability", async () => {
  const f = await fixture(1);
  f.entry(1);
  const source = custom();
  source.terms[0]!.label = "=SUM(1,2)";
  const id = await f.catalog.import(JSON.stringify(source));
  const engine = f.catalog.resolve(
    f.catalog.list().find((v) => v.id === id)!.fingerprint,
  )!;
  const s = await f.service.calculate(scope);
  const csv = [
    ...exportStatistics(
      s,
      engine,
      f.service.known,
      statisticsDefaults(),
      "csv",
    ),
  ].join("");
  assert.ok(csv.includes('"\'=SUM(1,2)"'));
  assert.ok(csv.includes('"connection","Connection A"'));
  assert.ok(csv.includes('"available"'));
  f.service.dispose();
});

test("7C navigation rejects a cached ID that now refers to a different stable key", async () => {
  const f = nativeFixture();
  await assert.rejects(
    selectStatisticsPublications(f.host, scope, [1], new Map([[1, "OLDKEY"]])),
    /unavailable/,
  );
  assert.deepEqual(f.selected(), []);
});

test("7C temporary ordinary histories report malformed rows and remain byte-for-byte unchanged", async () => {
  const { mkdtemp, writeFile, readFile, readdir, rm, access } = await import(
    "node:fs/promises"
  );
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = await mkdtemp(join(tmpdir(), "autotagger-statistics-"));
  const f = await fixture(2);
  f.entry(1);
  f.entry(2);
  try {
    const batch: Batch = {
      version: 1,
      id: "ordinary",
      timestamp: "2026-12-20",
      pluginVersion: "test",
      elapsedMs: 200,
      finished: true,
      rejected: [],
      entries: f.rows.map((r) => r.entry!),
    };
    const indexPath = join(dir, "history-auto-tagger-batches-v1.json"),
      batchPath = join(dir, "history-auto-tagger-batch-ordinary.json");
    await writeFile(
      indexPath,
      JSON.stringify({ version: 2, jobs: [historySummary(batch)] }),
    );
    const raw = JSON.parse(JSON.stringify(batch));
    raw.entries[1].status = "invalid";
    await writeFile(batchPath, JSON.stringify(raw));
    const before = await readFile(batchPath, "utf8");
    const storage = nativeBatchStorage(dir, {
      exists: async (p) => {
        try {
          await access(p);
          return true;
        } catch {
          return false;
        }
      },
      readJSON: async (p) => JSON.parse(await readFile(p, "utf8")),
      writeJSON: async () => {
        throw new Error("Statistics must be read-only");
      },
    });
    const records = [];
    for await (const row of storage.statistics!("ordinary")) records.push(row);
    assert.equal(records.length, 2);
    assert.equal(records[1]!.unavailable, true);
    assert.equal(await readFile(batchPath, "utf8"), before);
    assert.equal((await readdir(dir)).length, 2);
  } finally {
    f.service.dispose();
    await rm(dir, { recursive: true, force: true });
  }
});

test("7C cancelled attempts retain saved partial results and observed active time without classifying untouched work", async () => {
  const f = await fixture(2);
  f.entry(1, "Canceled or not processed");
  const unstarted = f.entry(2, "Canceled or not processed");
  unstarted.proposal = undefined;
  unstarted.startedAt = undefined;
  unstarted.elapsedMs = undefined;
  const s = await f.service.calculate(scope),
    v = libraryOverview(s),
    p = performanceSummary(s.performance);
  assert.equal(v.saved, 1);
  assert.equal(v.never, 1);
  assert.equal(v.attention, 1);
  assert.equal(p.activeMs.value, 100);
  assert.equal(p.processed, 0);
  assert.equal(p.averageMs, null);
  f.service.dispose();
});

test("7C revised accepted proposals cannot inherit full application from an older acceptance snapshot", async () => {
  const f = await fixture(1),
    e = f.entry(1);
  f.owner(1);
  f.publications[0]!.tags!.push({ tag: "Classification 1", type: 0 });
  e.review = {
    acceptedTermIds: ["concept.t-0", "concept.t-1"],
  } as BatchEntry["review"];
  const s = await f.service.calculate(scope);
  assert.equal(libraryOverview(s).applied, 0);
  assert.equal(libraryOverview(s).partial, 1);
  f.service.dispose();
});
