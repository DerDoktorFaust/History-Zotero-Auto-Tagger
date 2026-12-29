import assert from "node:assert/strict";
import { test } from "node:test";
import {
  mkdtemp,
  readFile,
  writeFile,
  rename,
  access,
  rm,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BatchQueue, type Batch } from "../src/batch.ts";
import {
  queueSnapshot,
  resumeConflict,
  retryFailures,
} from "../src/persistent-queue.ts";
import { nativeBatchStorage } from "../src/zotero/batch-storage.ts";
import { semanticDefaults } from "../src/semantic/settings.ts";
import { readAdmissionLimits } from "../src/classification/adaptive.ts";
import { CLASSIFICATION_REVISION } from "../src/history/batch-selection.ts";
import { engine, proposal } from "./fixtures/batch.ts";

function batch(n = 3): Batch {
  return {
    version: 1,
    id: "queue-test",
    pluginVersion: "test",
    timestamp: new Date().toISOString(),
    elapsedMs: 0,
    finished: false,
    rejected: [],
    entries: Array.from({ length: n }, (_, id) => ({
      id,
      libraryID: 1,
      key: `K${id}`,
      title: `Synthetic ${id}`,
      status: "Queued",
      applied: 0,
    })),
    queue: {
      version: 1,
      state: "queued",
      snapshot: queueSnapshot({
        inference: {
          ...proposal().settings,
          id: "local",
          auth: "none",
          provider: "lm-studio",
          structuredMode: "auto",
          connectionName: "Local",
          adjudicationBatchSize: 12,
        },
        embedding: { ...semanticDefaults },
        admission: readAdmissionLimits({ get: () => undefined }),
        vocabulary: engine.identity,
        revision: CLASSIFICATION_REVISION,
        diagnostics: false,
      }),
    },
  };
}
function files() {
  const data = new Map<string, unknown>(),
    writes: { path: string; bytes: number }[] = [];
  let fail = "";
  return {
    data,
    writes,
    setFailure: (s: string) => {
      fail = s;
    },
    exists: async (p: string) => data.has(p),
    readJSON: async (p: string) => structuredClone(data.get(p)),
    writeJSON: async (p: string, v: unknown, options?: { tmpPath: string }) => {
      assert.equal(options?.tmpPath, p + ".tmp");
      if (fail && p.includes(fail)) throw new Error("simulated power loss");
      const json = JSON.stringify(v);
      writes.push({ path: p, bytes: json.length });
      data.set(p, JSON.parse(json));
    },
    remove: async (p: string) => {
      data.delete(p);
    },
  };
}
async function setup(n = 3) {
  const f = files(),
    b = batch(n),
    storage = nativeBatchStorage("/temporary", f);
  await storage.save(b);
  const q = new BatchQueue(
    b,
    (e) => storage.save(b, e),
    () => {},
  );
  return { f, b, q, storage };
}
const completed = async (e: Batch["entries"][number]) => {
  e.proposal = proposal();
};

test("6A normal completion persists immutable snapshot, attempts, order and independent results", async () => {
  const { b, q, storage } = await setup();
  await q.execute(completed);
  const restored = await storage.load!(b.id);
  assert.equal(restored?.queue?.state, "completed");
  assert.deepEqual(
    restored?.entries.map((e) => e.key),
    ["K0", "K1", "K2"],
  );
  assert.ok(restored?.entries.every((e) => e.proposal && e.attempts === 1));
  assert.ok(restored?.queue?.startedAt && restored.completedAt);
});

test("6A pause checkpoints after current publication and resumes without duplicate work", async () => {
  const { b, q, storage } = await setup();
  let paused!: () => void;
  const reached = new Promise<void>((r) => {
    paused = r;
  });
  const seen: number[] = [];
  const running = q.execute(async (e) => {
    seen.push(e.id);
    await completed(e);
    if (e.id === 0) q.pause();
  });
  const unsubscribe = storage.subscribe!(() => {
    if (b.queue?.state === "paused") paused();
  });
  await reached;
  const saved = await storage.load!(b.id);
  assert.equal(saved?.queue?.state, "paused");
  assert.equal(saved?.entries[1]?.status, "Queued");
  q.resume();
  await running;
  unsubscribe();
  assert.deepEqual(seen, [0, 1, 2]);
});

test("6A cancellation preserves committed results and pending selection", async () => {
  const { b, q, storage } = await setup();
  await q.execute(async (e) => {
    await completed(e);
    q.stop();
  });
  const restored = await storage.load!(b.id);
  assert.equal(restored?.queue?.state, "cancelled");
  assert.ok(restored?.entries[0]?.proposal);
  assert.equal(restored?.entries[1]?.status, "Queued");
});

test("6A restart recovery reconciles result persisted before batch checkpoint without any network", async () => {
  const { b, f, storage } = await setup();
  b.queue!.state = "running";
  await storage.save(b);
  b.entries[0]!.proposal = proposal();
  b.entries[0]!.status = "Completed";
  await storage.save(b, b.entries[0]);
  const restarted = nativeBatchStorage("/temporary", f);
  await restarted.recover!();
  assert.equal((await restarted.summaries!())[0]!.queueState, "interrupted");
  const recovered = (await restarted.load!(b.id))!;
  const seen: number[] = [];
  await new BatchQueue(
    recovered,
    (e) => restarted.save(recovered, e),
    () => {},
  ).execute(async (e) => {
    seen.push(e.id);
    await completed(e);
  });
  assert.deepEqual(seen, [1, 2]);
  assert.ok(recovered.entries[0]!.proposal);
});

test("6A abrupt interruption during a publication requeues only that publication", async () => {
  const { b, f, storage } = await setup();
  b.queue!.state = "running";
  await storage.save(b);
  b.entries[0]!.status = "Completed";
  b.entries[0]!.proposal = proposal();
  await storage.save(b, b.entries[0]);
  b.entries[1]!.status = "Processing";
  b.entries[1]!.attempts = 1;
  await storage.save(b, b.entries[1]);
  const restarted = nativeBatchStorage("/temporary", f);
  await restarted.recover!();
  const recovered = (await restarted.load!(b.id))!;
  assert.equal(recovered.entries[0]!.status, "Completed");
  assert.equal(recovered.entries[1]!.status, "Queued");
  assert.equal(recovered.entries[1]!.attempts, 1);
});

test("6A failed result persistence stops worker and never commits an unsaved completion", async () => {
  const { b, f, q } = await setup();
  await assert.rejects(
    q.execute(async (e) => {
      await completed(e);
      f.setFailure("publication-0");
    }),
  );
  f.setFailure("");
  const saved = await nativeBatchStorage("/temporary", f).load!(b.id);
  assert.equal(saved?.entries[0]?.status, "Queued");
  assert.ok(!saved?.entries[0]?.proposal);
  assert.equal(saved?.entries[1]?.attempts, undefined);
});

test("6A corrupt publication checkpoints isolate recovery and preserve unrelated results", async () => {
  const { b, f, q } = await setup();
  await q.execute(completed);
  const p = [...f.data.keys()].find((p) => p.endsWith("publication-1.json"))!;
  f.data.set(p, { invalid: true });
  const restored = await nativeBatchStorage("/temporary", f).load!(b.id);
  assert.ok(restored?.entries[0]?.proposal);
  assert.equal(restored?.entries[1]?.status, "Queued");
  assert.match(restored?.entries[1]?.error ?? "", /unreadable/);
  assert.deepEqual(f.data.get(p), { invalid: true });
});

test("6A incomplete manifest is reported without overwriting original records", async () => {
  const { b, f } = await setup();
  const p = [...f.data.keys()].find((p) =>
    p.endsWith("batch-queue-test.json"),
  )!;
  f.data.set(p, { ...b, queue: { version: 1 } });
  const restarted = nativeBatchStorage("/temporary", f);
  await restarted.recover!();
  assert.match((await restarted.summaries!())[0]!.model, /unreadable/);
  await assert.rejects(restarted.load!(b.id), /incomplete/);
  assert.deepEqual((f.data.get(p) as Batch).queue, { version: 1 });
});

test("6A configuration, vocabulary and algorithm changes block incompatible resume locally", () => {
  const original = batch().queue!.snapshot;
  assert.equal(resumeConflict(original, structuredClone(original)), undefined);
  for (const change of [
    (s) => {
      s.inference.modelIdentifier = "changed";
    },
    (s) => {
      s.embedding.queryInstruction = "changed";
    },
    (s) => {
      s.vocabulary.fingerprint = "changed";
    },
    (s) => {
      s.admission = { ...s.admission, totalCandidates: 999 };
    },
  ]) {
    const current = structuredClone(original);
    change(current);
    assert.ok(resumeConflict(original, current));
  }
  assert.match(
    resumeConflict({ ...original, revision: "old" }, original)!,
    /algorithm/,
  );
  const unsafe = {
    ...original,
    inference: { ...original.inference, token: "SECRET", password: "SECRET" },
  };
  assert.ok(!JSON.stringify(queueSnapshot(unsafe)).includes("SECRET"));
});

test("6A repeated infrastructure failures pause after three publications with pending work intact", async () => {
  const { b, q, storage } = await setup(20);
  await q.execute(async (e) => {
    e.infrastructureFailure = true;
    throw new Error("secret server payload");
  });
  assert.equal(b.queue!.state, "paused");
  assert.match(b.queue!.reason!, /Three consecutive/);
  assert.equal(b.entries.filter((e) => e.status === "Failed").length, 3);
  assert.equal(b.entries.filter((e) => e.status === "Queued").length, 17);
  assert.ok(
    !JSON.stringify(await storage.load!(b.id)).includes(
      "secret server payload",
    ),
  );
});

test("6A retries target failures and partial operational results, retaining successful and scholarly uncertain work", async () => {
  const { b, q, storage } = await setup();
  await q.execute(async (e) => {
    if (e.id === 1) throw new Error();
    await completed(e);
  });
  const first = JSON.stringify(b.entries[0]!.proposal);
  retryFailures(b);
  const seen: number[] = [];
  await new BatchQueue(
    b,
    (e) => storage.save(b, e),
    () => {},
  ).execute(async (e) => {
    seen.push(e.id);
    await completed(e);
  });
  assert.deepEqual(seen, [1]);
  assert.equal(b.entries[1]!.attempts, 2);
  assert.equal(JSON.stringify(b.entries[0]!.proposal), first);
});

test("6A duplicate execution and competing batch workers are rejected", async () => {
  const { b, q } = await setup();
  let release!: () => void;
  const blocked = new Promise<void>((r) => {
    release = r;
  });
  const running = q.execute(async (e) => {
    await blocked;
    await completed(e);
  });
  await assert.rejects(q.execute(completed), /already active/);
  await assert.rejects(
    new BatchQueue(
      b,
      async () => {},
      () => {},
    ).execute(completed),
    /already active/,
  );
  release();
  await running;
});

test("6A shutdown interruption remains resumable while explicit cancellation is terminal", async () => {
  const { b, q, storage } = await setup();
  await q.execute(async (_e, signal) => {
    q.interrupt();
    signal.check();
  });
  const restored = await storage.load!(b.id);
  assert.equal(restored?.queue?.state, "interrupted");
  assert.equal(restored?.finished, false);
  assert.equal(restored?.entries[0]?.status, "Queued");
});

test("6A recovery and persistence leave compatible document and vocabulary caches byte-identical", async () => {
  const { b, f, storage } = await setup();
  const vectors = { identity: "compatible", vectors: [[1, 0, 0]] };
  f.data.set(
    "/temporary/history-auto-tagger-document-embeddings.json",
    vectors,
  );
  f.data.set(
    "/temporary/history-auto-tagger-vocabulary-embeddings.json",
    vectors,
  );
  b.queue!.state = "running";
  await storage.save(b);
  await nativeBatchStorage("/temporary", f).recover!();
  assert.deepEqual(
    f.data.get("/temporary/history-auto-tagger-document-embeddings.json"),
    vectors,
  );
  assert.deepEqual(
    f.data.get("/temporary/history-auto-tagger-vocabulary-embeddings.json"),
    vectors,
  );
  assert.ok(f.writes.every((w) => !w.path.includes("embeddings")));
});

test("6A synthetic 5000-publication queue has linear bounded writes and no growing result history rewrites", async () => {
  const heapBefore = process.memoryUsage().heapUsed;
  const { b, f, q, storage } = await setup(5000);
  const start = Date.now();
  await q.execute(async () => {});
  const publicationWrites = f.writes.filter((w) =>
    /publication-\d+\.json$/u.test(w.path),
  );
  assert.equal(publicationWrites.length, 10000); // start and completion only
  assert.ok(publicationWrites.every((w) => w.bytes < 2000));
  assert.ok(
    f.writes.filter((w) => w.path.endsWith("batch-queue-test.json")).length <=
      3,
  );
  assert.ok(
    f.writes.filter((w) => w.path.endsWith("batches-v1.json")).length <= 3,
  );
  assert.equal(f.data.size, 5002);
  assert.ok(f.writes.reduce((sum, w) => sum + w.bytes, 0) < 25 * 1024 * 1024);
  assert.ok(process.memoryUsage().heapUsed - heapBefore < 128 * 1024 * 1024);
  const saved = await storage.load!(b.id);
  assert.equal(saved?.entries.length, 5000);
  assert.ok(Date.now() - start < 30000);
  await storage.delete!(b.id);
  assert.equal(f.data.size, 1); // empty shared index only
});

test("6A real temporary storage uses atomic rename and survives a fresh adapter", async () => {
  const directory = await mkdtemp(join(tmpdir(), "autotagger-6a-"));
  const f = {
    exists: async (p: string) => {
      try {
        await access(p);
        return true;
      } catch {
        return false;
      }
    },
    readJSON: async (p: string) => JSON.parse(await readFile(p, "utf8")),
    writeJSON: async (p: string, v: unknown, options: { tmpPath: string }) => {
      await writeFile(options.tmpPath, JSON.stringify(v));
      await rename(options.tmpPath, p);
    },
  };
  try {
    const b = batch(1),
      storage = nativeBatchStorage(directory, f);
    await storage.save(b);
    await new BatchQueue(
      b,
      (e) => storage.save(b, e),
      () => {},
    ).execute(completed);
    const restored = await nativeBatchStorage(directory, f).load!(b.id);
    assert.ok(restored?.entries[0]?.proposal);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("6A native worker resolves stable keys, fails deleted or moved publications and re-extracts modified pending work", async () => {
  const { Phase4Commands } = await import("../src/zotero/phase4.ts");
  const { b, storage } = await setup(4);
  b.entries[0]!.proposal = proposal();
  b.entries[0]!.status = "Completed";
  await storage.save(b, b.entries[0]);
  b.entries[3]!.history = {
    dateModified: "original",
    metadataFingerprint: "original",
    classificationRevision: CLASSIFICATION_REVISION,
    configurationFingerprint: "original-config",
  };
  const modified = {
    id: 33,
    libraryID: 1,
    key: "K3",
    dateModified: "changed",
    itemTypeID: 1,
    isRegularItem: () => true,
    getDisplayTitle: () => "Changed title",
    getField: (field: string) => (field === "title" ? "Changed title" : ""),
    getCreatorsJSON: () => [],
  };
  let extracted = 0;
  const commands = new Phase4Commands(
    {
      Prefs: { get: () => undefined },
      ItemTypes: { getName: () => "book" },
      Items: {
        get: (id) =>
          id === 2
            ? { ...modified, id: 2, key: "K2", libraryID: 9 }
            : undefined,
        getByLibraryAndKey: (_libraryID, key) =>
          key === "K3" ? modified : undefined,
      },
      HistoryAutoTaggerBatches: { ...storage, export: async () => {} },
    },
    { alert: () => {} },
    {
      extract: async () => {
        extracted++;
        throw new Error("synthetic extraction failure; no inference");
      },
    } as never,
  );
  const internals = commands as unknown as {
    batchWindow: () => Promise<{ refresh(): void }>;
    executeBatch(
      parent: Window,
      batch: Batch,
      vocabulary: typeof engine,
      settings: import("../src/llm/settings.ts").ModelSettings,
      token: undefined,
      semantic: undefined,
    ): Promise<void>;
  };
  internals.batchWindow = async () => ({ refresh: () => {} });
  await internals.executeBatch(
    {} as Window,
    b,
    engine,
    b.queue!.snapshot.inference,
    undefined,
    undefined,
  );
  assert.equal(extracted, 1);
  assert.ok(b.entries[0]!.proposal);
  assert.match(b.entries[1]!.error!, /deleted, moved or inaccessible/);
  assert.match(b.entries[2]!.error!, /deleted, moved or inaccessible/);
  assert.equal(b.entries[3]!.id, 33);
  assert.equal(b.entries[3]!.metadata!.title, "Changed title");
  assert.equal(b.entries[3]!.history!.outdated, true);
  assert.equal(
    b.entries[3]!.history!.configurationFingerprint,
    "original-config",
  );
});

test("6A exhausted transient retries respect delay, request budget and cancellation", async () => {
  const { LocalModelClient, Cancellation, RequestBudget } = await import(
    "../src/llm/client.ts"
  );
  const settings = {
    ...proposal().settings,
    structuredMode: "schema" as const,
  };
  let requests = 0;
  const client = new LocalModelClient(settings, async () => {
    requests++;
    return { status: 503, body: {} };
  });
  const began = Date.now();
  const budget = new RequestBudget(settings);
  await assert.rejects(
    client.complete([], budget, new Cancellation(), {}),
    /HTTP 503/,
  );
  assert.equal(requests, 2);
  assert.equal(budget.metrics.requests, 2);
  assert.ok(Date.now() - began >= 900);
  const cancel = new Cancellation();
  const running = client.complete([], new RequestBudget(settings), cancel, {});
  await new Promise((r) => setTimeout(r, 10));
  cancel.cancel();
  await assert.rejects(running, /cancelled/);
  assert.equal(requests, 3);
});

test("6A explicit native resume reuses secure credentials and original settings without probing", async () => {
  const { Phase4Commands } = await import("../src/zotero/phase4.ts");
  const { writeProfiles } = await import("../src/llm/profiles.ts");
  const { b } = await setup();
  const values = new Map<string, unknown>();
  const prefs = {
    get: (k: string) => values.get(k),
    set: (k: string, v: unknown) => {
      values.set(k, v);
    },
  };
  b.queue!.snapshot.inference.auth = "bearer";
  writeProfiles(prefs, {
    version: 1,
    activeId: "local",
    profiles: [b.queue!.snapshot.inference],
  });
  let credentialReads = 0,
    executions = 0,
    savedToken = "SECURE_ONLY";
  const commands = new Phase4Commands(
    {
      Prefs: prefs,
      ItemTypes: { getName: () => "book" },
      HistoryAutoTaggerCredentials: {
        reconcile: () => {},
        get: () => {
          credentialReads++;
          return savedToken;
        },
      } as never,
    },
    { alert: () => {} },
    {} as never,
  );
  const internals = commands as unknown as {
    resumeBatch(
      parent: Window,
      b: Batch,
      vocabulary: typeof engine,
      retry: boolean,
    ): Promise<void>;
    executeBatch(
      parent: Window,
      b: Batch,
      vocabulary: typeof engine,
      settings: unknown,
      token: string,
    ): Promise<void>;
  };
  internals.executeBatch = async (
    _parent,
    _batch,
    _engine,
    settings,
    token,
  ) => {
    executions++;
    assert.equal(token, "SECURE_ONLY");
    assert.deepEqual(settings, b.queue!.snapshot.inference);
  };
  await internals.resumeBatch({} as Window, b, engine, false);
  assert.equal(executions, 1);
  assert.ok(credentialReads >= 1);
  assert.ok(!JSON.stringify(b).includes("SECURE_ONLY"));
  savedToken = "";
  await assert.rejects(
    internals.resumeBatch({} as Window, b, engine, false),
    /token/,
  );
  assert.equal(executions, 1);
});

test("6A last-result crash completes locally and corrupt final checkpoint reopens as interrupted", async () => {
  const { b, f, storage } = await setup(1);
  b.queue!.state = "running";
  await storage.save(b);
  b.entries[0]!.proposal = proposal();
  b.entries[0]!.status = "Completed";
  await storage.save(b, b.entries[0]);
  const restarted = nativeBatchStorage("/temporary", f);
  await restarted.recover!();
  assert.equal((await restarted.summaries!())[0]!.queueState, "completed");
  const restored = (await restarted.load!(b.id))!;
  await restarted.save(restored);
  const p = [...f.data.keys()].find((p) => p.endsWith("publication-0.json"))!;
  f.data.delete(p);
  const incomplete = await nativeBatchStorage("/temporary", f).load!(b.id);
  assert.equal(incomplete?.queue?.state, "interrupted");
  assert.equal(incomplete?.finished, false);
});

test("6A committed work releases large in-memory diagnostics while retaining explicit diagnostic history separately", async () => {
  const { b, q, storage, f } = await setup(1);
  await q.execute(async (e) => {
    e.proposal = proposal();
    e.proposal.diagnostics = {
      version: 1,
      source: { fullText: "LARGE_SOURCE_TEXT".repeat(10000) },
      retrieval: [],
      requests: [],
      validation: [],
    } as never;
  });
  assert.equal(b.entries[0]!.proposal!.diagnostics, undefined);
  const resultPath = [...f.data.keys()].find((p) =>
    p.endsWith("publication-0.json"),
  )!;
  assert.ok(
    !JSON.stringify(f.data.get(resultPath)).includes("LARGE_SOURCE_TEXT"),
  );
  const detail = await storage.diagnostics!(b.id);
  assert.ok(JSON.stringify(detail).includes("LARGE_SOURCE_TEXT"));
  await storage.delete!(b.id);
  assert.equal(f.data.size, 1);
});

test("6A queue window exposes recovery, retry and cancellation controls with saved state and counts", async () => {
  const { openBatchWindow } = await import("../src/zotero/batch-window.ts");
  const { ReviewTestNode } = await import("./review-dom.ts");
  const root = new ReviewTestNode("main"),
    events = new EventTarget();
  const child = {
    closed: false,
    document: {
      title: "",
      getElementById: () => root,
      createElementNS: (_ns: string, tag: string) => new ReviewTestNode(tag),
      createTextNode: (s: string) => {
        const n = new ReviewTestNode("text");
        n.textContent = s;
        return n;
      },
    },
    addEventListener: events.addEventListener.bind(events),
    close: () => events.dispatchEvent(new Event("unload")),
  };
  const b = batch();
  b.queue!.state = "interrupted";
  b.entries[0]!.status = "Failed";
  let resumes = 0,
    retries = 0,
    cancellations = 0;
  const surface = await openBatchWindow(
    { openDialog: () => child } as unknown as Window,
    "chrome://fixture/",
    b,
    undefined,
    engine,
    {
      review: async () => {},
      apply: async () => {},
      export: async () => {},
      resume: async (retry) => {
        if (retry) retries++;
        else resumes++;
      },
      cancel: async () => {
        cancellations++;
      },
    },
  );
  const button = (s: string) =>
    root.all().find((n) => n.tagName === "button" && n.textContent === s)!;
  try {
    assert.match(root.textContent, /Interrupted/);
    assert.match(root.textContent, /1 \/ 3/);
    button("Recover interrupted job").fire("click");
    await new Promise((r) => setTimeout(r, 0));
    button("Retry failed publications").fire("click");
    await new Promise((r) => setTimeout(r, 0));
    button("Cancel remaining work…").fire("click");
    await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual([resumes, retries, cancellations], [1, 1, 1]);
  } finally {
    surface.close();
  }
});

test("6A resume arriving while the pause checkpoint is writing cannot lose its wakeup", async () => {
  const { b, storage } = await setup();
  const q = new BatchQueue(
    b,
    async (e) => {
      await storage.save(b, e);
      if (!e && b.queue!.state === "paused") q.resume();
    },
    () => {},
  );
  await q.execute(async (e) => {
    await completed(e);
    if (e.id === 0) q.pause();
  });
  assert.equal(b.queue!.state, "completed");
});

test("6A failed or cancelled retry preserves the prior partial proposal and review", async () => {
  const { b, q, storage } = await setup(1);
  await q.execute(async (e) => {
    await completed(e);
    e.infrastructureFailure = true;
  });
  assert.equal(b.entries[0]!.status, "Incomplete");
  const previous = JSON.stringify(b.entries[0]!.proposal);
  retryFailures(b);
  const next = new BatchQueue(
    b,
    (e) => storage.save(b, e),
    () => {},
  );
  await next.execute(async (e, signal) => {
    e.proposal = undefined;
    next.stop(true);
    signal.check();
  });
  assert.equal(JSON.stringify(b.entries[0]!.proposal), previous);
  assert.equal(b.entries[0]!.status, "Canceled or not processed");
  retryFailures(b);
  assert.equal(b.entries[0]!.status, "Queued");
});
