/** Read-only follow-up for retained synthetic stress data; no queue/tag execution. */
import assert from "node:assert/strict";
import { readFile, writeFile, open, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, dirname, basename } from "node:path";
import { performance } from "node:perf_hooks";
import { readinessFiles, readinessVocabulary } from "./fixtures/readiness.ts";
import { nativeBatchStorage } from "../src/zotero/batch-storage.ts";
import { nativeTagJournal } from "../src/zotero/tag-journal.ts";
import { VocabularyCatalog } from "../src/vocabulary/catalog.ts";
import { ComparisonService } from "../src/comparison/service.ts";
import { exportComparison } from "../src/comparison/model.ts";
import { StatisticsService } from "../src/statistics/service.ts";
import { statisticsReport } from "../src/statistics/export.ts";
import { statisticsDefaults } from "../src/statistics/types.ts";
const dir = resolve(process.argv[2] ?? "");
assert.equal(dirname(dir), resolve(tmpdir()));
assert.match(basename(dir), /^phase8a-workload-[A-Za-z0-9]+$/u);
const f = readinessFiles(),
  storage = nativeBatchStorage(dir, f),
  journal = nativeTagJournal(dir, f);
const manifest = await f.readJSON(
  dir + "/history-auto-tagger-batch-model-a.json",
);
assert.equal(manifest.pluginVersion, "synthetic-8a");
assert.equal(manifest.entries.length, 5000);
assert.ok(
  manifest.entries.every(
    (e: { key: string; libraryID: number }) =>
      e.libraryID === 1 && /^PUB\d+$/u.test(e.key),
  ),
);
const catalog = new VocabularyCatalog(
  await readFile("vocabulary/scholarly-vocabulary.json", "utf8"),
  { read: async () => undefined, write: async () => {} },
);
await catalog.initialize();
const v1 = await catalog.import(readinessVocabulary("1"));
await catalog.select(v1);
await catalog.import(readinessVocabulary("2"));
const engine = catalog.active();
assert.equal(
  engine.identity.fingerprint,
  manifest.queue.snapshot.vocabulary.fingerprint,
);
const start = performance.now(),
  compared = await new ComparisonService(storage, () => engine).load(
    "model-a",
    "model-b",
  );
const out = await open("local-data/phase8a/comparison-export.json", "w");
let comparisonBytes = 0;
try {
  for (const chunk of exportComparison(compared, "json")) {
    await out.write(chunk);
    comparisonBytes += Buffer.byteLength(chunk);
  }
} finally {
  await out.close();
}
const exported = JSON.parse(
  await readFile("local-data/phase8a/comparison-export.json", "utf8"),
);
assert.equal(exported.publications.length, 5000);
assert.equal(exported.summary.combined, 400000);
const comparisonMs = performance.now() - start,
  jobs = await storage.summaries!();
const stats = new StatisticsService(catalog, {
  references: async () => manifest.entries,
  publication: async (p) => {
    const owner = await journal.ownership(p);
    assert.ok(owner?.observed);
    return {
      ...p,
      stamp: owner.stamp,
      tags: owner.observed,
      ownership: owner,
      ownershipAvailable: true,
      metadataFingerprint: "source",
      source: { fingerprint: "attachments", complete: true },
    };
  },
  history: async function* () {
    for (const j of jobs)
      for await (const r of storage.statistics!(j.id))
        yield {
          jobID: j.id,
          timestamp: j.timestamp,
          entry: r.entry,
          unavailable: r.unavailable,
          model: j.model,
          connection: r.connection,
        };
  },
  configuration: () => "config-model-b",
  busy: () => false,
});
const statsStart = performance.now();
const snapshot = await stats.calculate({
  libraryID: 1,
  libraryName: "Synthetic library",
});
const report = statisticsReport(
  snapshot,
  engine,
  catalog.list().map((v) => catalog.resolve(v.fingerprint)!),
  statisticsDefaults(),
);
assert.equal(report.library.total, 5000);
assert.equal(report.library.totalTags, 355000);
assert.equal(report.library.ownedTags, 345000);
assert.equal(report.performance.processed, 10026);
await writeFile(
  "local-data/phase8a/statistics-export.json",
  JSON.stringify(report),
);
const measurements = {
  comparisonExportBytes: comparisonBytes,
  comparisonLoadAndExportMs: comparisonMs,
  correctedStatisticsMs: performance.now() - statsStart,
  library: report.library,
  processed: report.performance.processed,
  notes:
    "Read-only follow-up from retained first stress dataset, correcting export-generator consumption and supplying mocked native stamps. Native snapshots reconstructed from the same synthetic journal's observed tags. No queue, inference, or native tag operation was repeated.",
};
await writeFile(
  "local-data/phase8a/export-followup.json",
  JSON.stringify(measurements, null, 2),
);
console.log(JSON.stringify(measurements, null, 2));
const metrics = JSON.parse(
  await readFile("local-data/phase8a/stress-measurements.json", "utf8"),
);
metrics.exportSizes = metrics.exports;
const log = await readFile("local-data/phase8a/stress-fixed.log", "utf8");
metrics.exports = JSON.parse(
  log
    .split("\n")
    .find((line) => line.startsWith("exports "))!
    .slice(8),
);
metrics.exportSizes.comparisonBytes = comparisonBytes;
metrics.exportFollowup = measurements;
await writeFile(
  "local-data/phase8a/stress-measurements.json",
  JSON.stringify(metrics, null, 2),
);
await rm(dir, { recursive: true, force: true });
