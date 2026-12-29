import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import {
  nativeBatchStorage,
  HISTORY_LIMIT,
} from "../src/zotero/batch-storage.ts";
import {
  compactBatch,
  historySummary,
  historyMarkdown,
  metadataFingerprint,
} from "../src/history/records.ts";
import {
  HistoryStatusIndex,
  registerHistoryColumn,
  type ColumnHost,
} from "../src/zotero/history-column.ts";
import { filterHistory } from "../src/zotero/history-window.ts";
import {
  historicalChanges,
  recordApplication,
} from "../src/zotero/history-context.ts";
import { ClassificationReview } from "../src/review/state.ts";
import { ReviewView } from "../src/zotero/review-window.ts";
import { ReviewTestNode } from "./review-dom.ts";
import { BatchQueue, type Batch } from "../src/batch.ts";
import { proposal, metadata, engine } from "./fixtures/batch.ts";

function files() {
  const data = new Map<string, unknown>(),
    reads: string[] = [],
    writes: string[] = [],
    removed: string[] = [];
  let fail = "";
  return {
    data,
    reads,
    writes,
    removed,
    setFailure: (value: string) => {
      fail = value;
    },
    exists: async (p: string) => data.has(p),
    readJSON: async (p: string) => {
      reads.push(p);
      return structuredClone(data.get(p));
    },
    writeJSON: async (p: string, v: unknown, options?: { tmpPath: string }) => {
      writes.push(p);
      assert.equal(options?.tmpPath, p + ".tmp");
      if (fail && p.includes(fail)) throw new Error("synthetic write error");
      data.set(p, structuredClone(v));
    },
    remove: async (p: string) => {
      removed.push(p);
      data.delete(p);
    },
  };
}
const batch = (id = "job-1"): Batch => ({
  version: 1,
  id,
  pluginVersion: "test",
  timestamp: "2026-01-01T00:00:00Z",
  completedAt: "2026-01-01T00:00:01Z",
  elapsedMs: 1000,
  finished: true,
  rejected: [],
  configuration: { inference: proposal().settings },
  entries: [
    {
      id: metadata.publication.id,
      libraryID: metadata.publication.libraryID,
      key: metadata.publication.key,
      title: metadata.title,
      status: "Completed",
      applied: 0,
      proposal: proposal(),
      metadata,
      history: {
        metadataFingerprint: metadataFingerprint(metadata),
        configurationFingerprint: "cfg-1",
        dateModified: "original",
        tags: [{ id: "geo.bavaria", label: "Bavaria", origin: "direct" }],
        sourceIDs: [99],
      },
    },
  ],
});

test("compact history excludes full text, raw model material, vectors and inventories without mutating the original", async () => {
  const b = batch(),
    p = b.entries[0]!.proposal!;
  p.diagnostics = {
    version: 1,
    source: { fullText: "RAW_PUBLICATION_TEXT".repeat(10000) },
    retrieval: [],
    requests: [],
    validation: [],
    postprocessing: [],
  };
  p.audit = Array.from({ length: 1000 }, (_, i) => ({
    id: `EXHAUSTIVE_${i}`,
    priority: false,
    offered: 0,
    reviews: [],
  }));
  p.analysis.queries = ["RAW_RETRIEVAL_QUERY"];
  Object.assign(p.settings, {
    token: "PRIVATE_TOKEN",
    headers: { authorization: "SECRET" },
  });
  Object.assign(b.entries[0]!.metadata!, { fullText: "UNEXPECTED_FULL_TEXT" });
  b.entries[0]!.metadata!.abstract = "FULL_ABSTRACT".repeat(10000);
  const f = files(),
    storage = nativeBatchStorage("/test", f);
  await storage.save(b);
  const ordinary = JSON.stringify(
    f.data.get("/test/history-auto-tagger-batch-job-1.json"),
  );
  assert.ok(
    ordinary.length < 16000,
    `expected kilobytes, got ${ordinary.length}`,
  );
  assert.doesNotMatch(
    ordinary,
    /RAW_PUBLICATION|EXHAUSTIVE|PRIVATE_TOKEN|SECRET|UNEXPECTED_FULL|FULL_ABSTRACT|RAW_RETRIEVAL/,
  );
  assert.equal(p.audit.length, 1000);
  assert.ok(p.diagnostics.source);
  assert.ok(
    (await storage.diagnostics!(b.id))![
      `${metadata.publication.libraryID}:${metadata.publication.key}`
    ],
  );
  const restored = await storage.load!(b.id);
  assert.equal(restored!.entries[0]!.proposal!.diagnostics, undefined);
});

test("summaries restart efficiently from one index read, with profile and library identity isolation", async () => {
  const f = files(),
    a = nativeBatchStorage("/a", f),
    b = batch();
  await a.save(b);
  const second = batch("job-2");
  second.entries[0]!.libraryID = 2;
  second.timestamp = "2026-02-01T00:00:00Z";
  await a.save(second);
  f.reads.length = 0;
  const restarted = nativeBatchStorage("/a", f),
    summaries = await restarted.summaries!();
  assert.equal(summaries.length, 2);
  assert.deepEqual(f.reads, ["/a/history-auto-tagger-batches-v1.json"]);
  await restarted.summaries!();
  assert.equal(f.reads.length, 1);
  assert.equal(
    (await nativeBatchStorage("/other-profile", f).summaries!()).length,
    0,
  );
  const status = new HistoryStatusIndex();
  status.replace(summaries);
  assert.equal(
    status.status({ libraryID: 1, key: metadata.publication.key }),
    "Classified",
  );
  assert.equal(
    status.status({ libraryID: 3, key: metadata.publication.key }),
    "Not classified",
  );
});

test("interrupted batches retain each completed publication and expose honest recovered states", async () => {
  const f = files(),
    storage = nativeBatchStorage("/test", f),
    b = batch();
  b.finished = false;
  b.entries.push({
    id: 2,
    libraryID: 1,
    key: "OTHER",
    title: "Other",
    status: "Queued",
    applied: 0,
  });
  const queue = new BatchQueue(
    b,
    () => storage.save(b),
    () => {},
  );
  await queue.execute(async (entry) => {
    if (entry.id === 2) {
      queue.stop(true);
      queue.cancel.check();
    }
  });
  const restored = await nativeBatchStorage("/test", f).load!(b.id);
  assert.ok(restored!.entries[0]!.proposal);
  assert.equal(restored!.entries[1]!.status, "Canceled or not processed");
  assert.ok(
    restored!.entries[0]!.startedAt && restored!.entries[0]!.completedAt,
  );
  assert.ok(restored!.completedAt);
});

test("legacy batches remain lazy and explicitly retained diagnostics are never fabricated", async () => {
  const f = files(),
    b = batch();
  f.data.set("/p/history-auto-tagger-batches-v1.json", [b.id]);
  f.data.set("/p/history-auto-tagger-batch-job-1.json", b);
  const storage = nativeBatchStorage("/p", f);
  assert.ok((await storage.summaries!())[0]!.legacy);
  assert.equal(f.reads.length, 1);
  assert.ok(await storage.load!(b.id));
  assert.equal(await storage.diagnostics!(b.id), undefined);
  await storage.save(b);
  assert.equal((await storage.summaries!())[0]!.legacy, undefined);
  assert.equal(f.removed.length, 0);
});

test("failed atomic saves leave earlier indexed results readable and subsequent saves recover", async () => {
  const f = files(),
    storage = nativeBatchStorage("/p", f);
  await storage.save(batch());
  f.setFailure("batch-job-2");
  await assert.rejects(storage.save(batch("job-2")));
  assert.equal((await storage.summaries!()).length, 1);
  assert.ok(await storage.load!("job-1"));
  f.setFailure("");
  await storage.save(batch("job-2"));
  assert.equal((await storage.summaries!()).length, 2);
});

test("retention, deletion and clearing affect only managed profile history files", async () => {
  const f = files(),
    prefs = { get: (key: string) => (key === HISTORY_LIMIT ? 1 : undefined) };
  const storage = nativeBatchStorage("/p", f, prefs),
    first = batch(),
    second = batch("job-2");
  second.timestamp = "2026-02-01T00:00:00Z";
  f.data.set("/p/history-auto-tagger-document-embeddings-v1.json", {
    vectors: "preserved",
  });
  await storage.save(first);
  await storage.save(second);
  assert.equal((await storage.summaries!()).length, 1);
  assert.ok(f.removed.includes("/p/history-auto-tagger-batch-job-1.json"));
  assert.equal(await storage.load!("../../escape"), undefined);
  await storage.delete!(second.id);
  assert.equal((await storage.summaries!()).length, 0);
  await assert.rejects(storage.save(second), /deleted/);
  await storage.save(batch("job-3"));
  await storage.clear!();
  assert.equal((await storage.summaries!()).length, 0);
  assert.deepEqual(
    f.data.get("/p/history-auto-tagger-document-embeddings-v1.json"),
    { vectors: "preserved" },
  );
});

test("review decisions and application receipts survive restarts independently of original proposals", async () => {
  const b = batch(),
    original = JSON.stringify(b.entries[0]!.proposal!.result),
    entry = b.entries[0]!;
  const review = new ClassificationReview(engine, entry.proposal!.result, []);
  review.acceptAll(metadata.publication);
  entry.review = review.reviewed();
  recordApplication(entry, 1, ["Bavaria"], "apply");
  const f = files(),
    storage = nativeBatchStorage("/p", f);
  await storage.save(b);
  const restored = await nativeBatchStorage("/p", f).load!(b.id),
    saved = restored!.entries[0]!;
  const resumed = new ClassificationReview(engine, saved.proposal!.result, []);
  for (const d of saved.review!.decisions)
    resumed.decide(metadata.publication, [d.termId], d.decision);
  assert.ok(resumed.reviewed().acceptedTermIds.includes("geo.bavaria"));
  assert.equal(saved.applied, 1);
  assert.equal(saved.history!.applicationEvents!.length, 1);
  assert.deepEqual(saved.history!.applicationEvents![0]!.tags, [
    { id: "geo.bavaria", label: "Bavaria" },
  ]);
  assert.equal(JSON.stringify(entry.proposal!.result), original);
  const index = new HistoryStatusIndex();
  index.replace(await storage.summaries!());
  assert.equal(index.status(metadata.publication), "Tagged");
  recordApplication(entry, -1);
  await storage.save(b);
  index.replace(await storage.summaries!());
  assert.equal(index.status(metadata.publication), "Classified");
  assert.ok(historyMarkdown(restored!).includes("Bavaria"));
});

test("known metadata, source and configuration changes remain stale across restarts and ordinary review saves", async () => {
  const f = files(),
    storage = nativeBatchStorage("/p", f),
    b = batch();
  await storage.save(b);
  await storage.invalidate!([{ libraryID: 1, key: b.entries[0]!.key }]);
  await storage.save(b); // an already-open review must not erase a known source change
  const restarted = nativeBatchStorage("/p", f),
    loaded = await restarted.load!(b.id);
  assert.equal(loaded!.entries[0]!.history!.outdated, true);
  assert.match(
    historicalChanges(loaded!.entries[0]!, metadata, "changed").join(" "),
    /changed/,
  );
  const index = new HistoryStatusIndex();
  index.replace(await restarted.summaries!());
  assert.equal(index.status(metadata.publication, "cfg-1"), "Source changed");
  const clean = new HistoryStatusIndex();
  clean.replace([historySummary(batch())]);
  assert.equal(clean.status(metadata.publication, "different"), "Classified");
  assert.equal(
    clean.status({ ...metadata.publication, dateModified: "changed" }, "cfg-1"),
    "Source changed",
  );
});

test("history reopening uses the ordinary review interface without inference, extraction or Zotero writes", () => {
  const root = new ReviewTestNode("main");
  const document = {
    createElementNS: (_ns: string, tag: string) => new ReviewTestNode(tag),
    createTextNode: (text: string) => {
      const n = new ReviewTestNode("#text");
      n.textContent = text;
      return n;
    },
    defaultView: { addEventListener() {}, close() {} },
  } as unknown as Document;
  const b = compactBatch(batch()),
    e = b.entries[0]!;
  let saved = 0;
  const view = new ReviewView(document, root as unknown as HTMLElement, () => {
    throw new Error("unexpected classification");
  });
  view.show(e.proposal!, e.metadata!, [], engine, undefined, {
    changed: () => {
      saved++;
    },
    applied: () => {},
  });
  assert.match(root.textContent, /Bavaria/);
  assert.ok(saved > 0);
  assert.ok(
    !root
      .all()
      .some((n) => n.textContent === "Apply Accepted Tags" && !n.disabled),
  );
});

test("history search/sort operates on summaries and preserves job and library identities", () => {
  const a = historySummary(batch()),
    b = historySummary(batch("two"));
  b.timestamp = "2027-01-01";
  b.model = "Distinct model";
  assert.deepEqual(
    filterHistory([a, b], "distinct", "newest").map((j) => j.id),
    ["two"],
  );
  assert.deepEqual(
    filterHistory([a, b], "", "oldest").map((j) => j.id),
    ["job-1", "two"],
  );
});

test("column rendering is synchronous, memory-only and requires no file/cache/model access", async () => {
  const f = files(),
    storage = nativeBatchStorage("/p", f),
    b = batch();
  await storage.save(b);
  let provider:
    | ((
        item: typeof metadata.publication & { isRegularItem(): boolean },
      ) => string)
    | undefined;
  let configReads = 0;
  const refreshed: number[][] = [];
  let notify:
    | ((event: string, type: string, ids: number[]) => void)
    | undefined;
  const host: ColumnHost = {
    ItemTreeManager: {
      registerColumn: (options) => {
        assert.deepEqual(options.enabledTreeIDs, ["main"]);
        provider = options.dataProvider;
        return "column-key";
      },
      unregisterColumn: () => {},
    },
    Items: {
      get: (id) =>
        id === metadata.publication.id
          ? {
              ...metadata.publication,
              dateModified: "original",
              isRegularItem: () => true,
              getDisplayTitle: () => metadata.title,
            }
          : undefined,
    },
    Notifier: {
      registerObserver: (observer) => {
        notify = observer.notify;
        return "observer";
      },
      unregisterObserver: () => {},
      trigger: async (_e, _t, ids) => {
        refreshed.push(ids);
      },
    },
  };
  const dispose = await registerHistoryColumn(host, storage, "plugin", () => {
    configReads++;
    return "cfg-1";
  });
  try {
    const reads = f.reads.length,
      settingsReads = configReads;
    for (let i = 0; i < 1000; i++)
      assert.equal(
        provider!({ ...metadata.publication, isRegularItem: () => true }),
        "Classified",
      );
    assert.equal(f.reads.length, reads);
    assert.equal(configReads, settingsReads);
    notify!("modify", "item", [99]); // deleted/unloaded attachment resolves from compact source IDs
    await storage.summaries!();
    assert.equal(
      provider!({ ...metadata.publication, isRegularItem: () => true }),
      "Source changed",
    );
    assert.ok(refreshed.length);
  } finally {
    dispose();
  }
});

test("unknown live embedding availability is not misrepresented by historical cache outcomes", () => {
  const b = batch();
  b.entries[0]!.proposal!.semantic = {
    enabled: true,
    status: "success",
    cache: "hit",
    requests: 0,
    inputs: 1,
    requestMs: 0,
    totalMs: 0,
    passageCount: 1,
  };
  const restored = compactBatch(b);
  assert.equal(restored.entries[0]!.proposal!.semantic!.cache, "hit");
  // No publication->required-input compatibility index exists. We deliberately
  // register only Classification; historical cache hits never claim live availability.
  const source = readFileSync(
    new URL("../src/zotero/history-column.ts", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(source, /label: "Embeddings"/);
  assert.doesNotMatch(source, /readJSON|\.extract\(|\.embed\(|fetch\(/);
});

test("history window deletion and clearing require confirmation and never alter publication metadata", async () => {
  const { openHistoryWindow } = await import("../src/zotero/history-window.ts");
  const f = files(),
    storage = nativeBatchStorage("/p", f);
  await storage.save(batch());
  const root = new ReviewTestNode("main"),
    events = new EventTarget();
  let confirm = false,
    opened = "";
  const child = {
    closed: false,
    document: {
      title: "",
      getElementById: () => root,
      createElementNS: (_ns: string, tag: string) => new ReviewTestNode(tag),
    },
    addEventListener: events.addEventListener.bind(events),
    close: () => events.dispatchEvent(new Event("unload")),
  };
  const surface = await openHistoryWindow(
    { openDialog: () => child } as unknown as Window,
    "chrome://fixture/",
    storage,
    { alert: () => {}, confirm: () => confirm },
    async (id) => {
      opened = id;
    },
  );
  const button = (text: string) =>
    root.all().find((n) => n.tagName === "button" && n.textContent === text)!;
  const settle = () => new Promise((r) => setTimeout(r, 0));
  try {
    button("Open results").fire("click");
    await settle();
    assert.equal(opened, "job-1");
    button("Delete history record…").fire("click");
    await settle();
    assert.equal((await storage.summaries!()).length, 1);
    button("Clear history…").fire("click");
    await settle();
    assert.equal((await storage.summaries!()).length, 1);
    confirm = true;
    button("Clear history…").fire("click");
    await settle();
    assert.equal((await storage.summaries!()).length, 0);
    assert.ok(f.removed.every((p) => p.includes("history-auto-tagger-batch-")));
  } finally {
    surface.close();
  }
});

test("history settings open without writes and autosave valid retention and column edits", async () => {
  const { preferencesFixture } = await import("./fixtures/preferences-dom.ts");
  const { bindHistoryPreferences } = await import(
    "../src/zotero/history-preferences.ts"
  );
  const { HISTORY_COLUMN } = await import("../src/zotero/history-column.ts");
  const markup = readFileSync(
    new URL("../plugin/content/preferences.xhtml", import.meta.url),
    "utf8",
  );
  const ui = preferencesFixture(markup),
    values = new Map<string, unknown>(),
    writes: string[] = [];
  bindHistoryPreferences(ui.root, {
    get: (key) => values.get(key),
    set: (key, value) => {
      values.set(key, value);
      writes.push(key);
    },
  });
  assert.equal(writes.length, 0);
  const input = ui.nodes.get("history-retention-limit")!;
  const column = ui.nodes.get("history-classification-column")!;
  input.value = "0";
  await input.emit("change");
  assert.equal(writes.length, 0);
  assert.equal(input.getAttribute("aria-invalid"), "true");
  input.value = "12";
  await input.emit("change");
  column.checked = true;
  await column.emit("change");
  assert.equal(values.get(HISTORY_LIMIT), 12);
  assert.equal(values.get(HISTORY_COLUMN), true);
});

test("restart summaries recover interrupted job states without reading each detailed result", async () => {
  const f = files(),
    b = batch();
  b.finished = false;
  b.entries[0]!.status = "Processing";
  b.entries[0]!.proposal = undefined;
  await nativeBatchStorage("/p", f).save(b);
  f.reads.length = 0;
  const restarted = nativeBatchStorage("/p", f),
    summaries = await restarted.summaries!();
  assert.equal(summaries[0]!.finished, true);
  assert.equal(summaries[0]!.entries[0]!.status, "Canceled or not processed");
  assert.equal(f.reads.length, 1);
});

test("Classification column registration is opt-in and unavailable APIs leave history accessible", async () => {
  const f = files(),
    storage = nativeBatchStorage("/p", f);
  let registered = 0;
  const stop = await registerHistoryColumn(
    {
      Prefs: { get: () => false },
      ItemTreeManager: {
        registerColumn: () => {
          registered++;
          return "column";
        },
        unregisterColumn: () => {},
      },
    },
    storage,
    "plugin",
    () => "cfg",
  );
  stop();
  assert.equal(registered, 0);
  const unavailable = await registerHistoryColumn(
    {},
    storage,
    "plugin",
    () => "cfg",
  );
  unavailable();
  await storage.save(batch());
  assert.equal((await storage.summaries!()).length, 1);
});
