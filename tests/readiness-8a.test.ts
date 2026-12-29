import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { BatchQueue } from "../src/batch.ts";
import { nativeBatchStorage } from "../src/zotero/batch-storage.ts";
import { readinessBatch, readinessFiles } from "./fixtures/readiness.ts";
import { proposal } from "./fixtures/batch.ts";

test("8A result-before-completion crash durably repairs the summary on startup", async () => {
  const dir = await mkdtemp(join(tmpdir(), "readiness-8a-")),
    f = readinessFiles();
  try {
    const b = readinessBatch("completion-gap", 1),
      storage = nativeBatchStorage(dir, f);
    await storage.save(b);
    b.queue!.state = "running";
    await storage.save(b);
    b.entries[0]!.status = "Completed";
    b.entries[0]!.proposal = proposal();
    await storage.save(b, b.entries[0]);
    await nativeBatchStorage(dir, f).recover!();
    const restarted = nativeBatchStorage(dir, f);
    const summary = (await restarted.summaries!())[0]!;
    assert.equal(summary.queueState, "completed");
    assert.equal(summary.finished, true);
    assert.equal(summary.entries[0]!.status, "Completed");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("8A reopening and resaving unchanged queue results never rewrites historic publication shards", async () => {
  const dir = await mkdtemp(join(tmpdir(), "readiness-8a-")),
    f = readinessFiles();
  try {
    const b = readinessBatch("unchanged"),
      storage = nativeBatchStorage(dir, f);
    await storage.save(b);
    await new BatchQueue(
      b,
      (e) => storage.save(b, e),
      () => {},
    ).execute(async (e) => {
      e.proposal = proposal();
    });
    const writes = new Map(f.writes),
      restarted = nativeBatchStorage(dir, f);
    const opened = (await restarted.load!(b.id))!;
    await restarted.save(opened);
    for (const [p, n] of writes)
      if (p.includes("-publication-")) assert.equal(f.writes.get(p), n, p);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

for (const stage of [
  "extraction",
  "embedding",
  "inference",
  "adjudication",
  "result persistence",
  "queue checkpoint",
]) {
  test(`8A crash boundary at ${stage} preserves committed work and retries only the interrupted publication`, async () => {
    const dir = await mkdtemp(join(tmpdir(), "readiness-8a-")),
      f = readinessFiles();
    try {
      const b = readinessBatch("fault"),
        storage = nativeBatchStorage(dir, f);
      await storage.save(b);
      const visited: number[] = [];
      await assert.rejects(
        new BatchQueue(
          b,
          (e) => storage.save(b, e),
          () => {},
        ).execute(async (e) => {
          visited.push(e.id);
          if (e.id === 2) {
            // The durable Processing intent precedes every mocked pipeline stage.
            f.fail((p) => p.endsWith("publication-1.json"));
            if (stage !== "result persistence" && stage !== "queue checkpoint")
              throw new Error(`terminated during ${stage}`);
          }
          e.proposal = proposal();
        }),
        /injected/,
      );
      assert.deepEqual(visited, [1, 2]);
      f.fail(() => false);
      const recovered = nativeBatchStorage(dir, f);
      await recovered.recover!();
      const opened = (await recovered.load!(b.id))!;
      assert.ok(opened.entries[0]!.proposal);
      assert.equal(opened.entries[1]!.status, "Queued");
      const retried: number[] = [];
      await new BatchQueue(
        opened,
        (e) => recovered.save(opened, e),
        () => {},
      ).execute(async (e) => {
        retried.push(e.id);
        e.proposal = proposal();
      });
      assert.deepEqual(retried, [2, 3]);
      assert.equal(opened.entries[0]!.attempts, 1);
      assert.equal(opened.entries[1]!.attempts, 2);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
}

test("8A failed final manifest checkpoint recovers durable results without reclassification", async () => {
  const dir = await mkdtemp(join(tmpdir(), "readiness-8a-")),
    f = readinessFiles();
  try {
    const b = readinessBatch("final-gap", 1),
      storage = nativeBatchStorage(dir, f);
    await storage.save(b);
    await assert.rejects(
      new BatchQueue(
        b,
        (e) => storage.save(b, e),
        () => {},
      ).execute(async (e) => {
        e.proposal = proposal();
        f.fail((p) => p.endsWith("batch-final-gap.json"));
      }),
    );
    f.fail(() => false);
    const recovered = nativeBatchStorage(dir, f);
    await recovered.recover!();
    assert.equal((await recovered.summaries!())[0]!.finished, true);
    const opened = (await recovered.load!(b.id))!;
    await new BatchQueue(
      opened,
      (e) => recovered.save(opened, e),
      () => {},
    ).execute(async () => {
      throw new Error("Must not rerun");
    });
    assert.equal(opened.entries[0]!.attempts, 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("8A legacy ID-only history remains readable and unknown index schemas fail closed without discarding data", async () => {
  const dir = await mkdtemp(join(tmpdir(), "readiness-8a-")),
    f = readinessFiles();
  try {
    const b = readinessBatch("legacy", 1);
    delete b.queue;
    b.finished = true;
    b.entries[0]!.status = "Completed";
    b.entries[0]!.proposal = proposal();
    const index = join(dir, "history-auto-tagger-batches-v1.json"),
      path = join(dir, "history-auto-tagger-batch-legacy.json");
    await f.writeJSON(index, [b.id], { tmpPath: index + ".tmp" });
    await f.writeJSON(path, b, { tmpPath: path + ".tmp" });
    const storage = nativeBatchStorage(dir, f);
    assert.ok((await storage.load!(b.id))?.entries[0]!.proposal);
    const before = f.metrics().writes;
    await f.writeJSON(
      index,
      { version: 999, jobs: [] },
      { tmpPath: index + ".tmp" },
    );
    await assert.rejects(
      nativeBatchStorage(dir, f).summaries!(),
      /unreadable.*preserved/,
    );
    assert.equal(f.metrics().writes, before + 1);
    assert.ok((await f.readJSON(path)).entries[0].proposal);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("8A many-tag review resolves repeated implication closures once without changing decisions", async () => {
  const { VocabularyEngine } = await import("../src/vocabulary/engine.ts");
  const { ClassificationReview } = await import("../src/review/state.ts");
  const { engine } = await import("./fixtures/batch.ts");
  const local = new VocabularyEngine(JSON.stringify(engine.vocabulary));
  const original = proposal().result;
  const ids = local.vocabulary.terms
    .filter((t) => t.facet === "geography")
    .slice(0, 70)
    .map((t) => t.id);
  assert.equal(ids.length, 70);
  const result = local.evaluate({
    publication: original.scholarlyAssessment.publication,
    decisions: ids.map((termId) => ({
      termId,
      status: "direct",
      rationale: "Synthetic evidence",
      evidence: ["Synthetic substantive evidence"],
    })),
  });
  let evaluations = 0;
  const evaluate = local.evaluate.bind(local);
  local.evaluate = (...args) => {
    evaluations++;
    return evaluate(...args);
  };
  const review = new ClassificationReview(local, result, []);
  assert.ok(
    evaluations <= result.terms.length + 1,
    `Repeated closure evaluations: ${evaluations}`,
  );
  review.acceptAll(original.scholarlyAssessment.publication);
  const accepted = review.reviewed().acceptedTermIds;
  assert.ok(ids.every((id) => accepted.includes(id)));
  const before = evaluations;
  for (let i = 0; i < 10; i++)
    assert.deepEqual(review.reviewed().acceptedTermIds, accepted);
  assert.equal(evaluations, before);
});
