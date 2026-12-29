import assert from "node:assert/strict";
import { test } from "node:test";
import { BatchQueue, type Batch } from "../src/batch.ts";
import {
  batchMetrics,
  jsonReport,
  markdownReport,
  safeJSON,
} from "../src/batch-reports.ts";
import { resolveSelection } from "../src/selection.ts";
import { nativeBatchStorage } from "../src/zotero/batch-storage.ts";
import { proposal, engine, metadata } from "./fixtures/batch.ts";
import { ClassificationReview } from "../src/review/state.ts";
import { ReviewView } from "../src/zotero/review-window.ts";
import { ReviewTestNode } from "./review-dom.ts";
import type { BibliographicItem } from "../src/zotero/api.ts";

const batch = (n = 3): Batch => ({
  version: 1,
  pluginVersion: "test",
  id: "batch-test",
  timestamp: new Date().toISOString(),
  elapsedMs: 0,
  finished: false,
  rejected: [],
  entries: Array.from({ length: n }, (_, i) => ({
    id: i + 1,
    libraryID: 1,
    key: "ITEM" + i,
    title: "Item " + i,
    status: "Queued",
    applied: 0,
  })),
});
const item = (id: number, regular = true): BibliographicItem => ({
  id,
  libraryID: 1,
  key: "I" + id,
  isRegularItem: () => regular,
  getDisplayTitle: () => "Publication " + id,
});
function files() {
  const data = new Map<string, unknown>();
  return {
    data,
    exists: async (p: string) => data.has(p),
    readJSON: async (p: string) => structuredClone(data.get(p)),
    writeJSON: async (p: string, v: unknown) => {
      data.set(p, structuredClone(v));
    },
  };
}

test("selection resolves only selected attachment parents and deduplicates without a limit", () => {
  const parent = item(1),
    attachment = {
      ...item(2, false),
      isAttachment: () => true,
      parentItemID: 1,
    };
  assert.deepEqual(
    resolveSelection([parent, attachment, parent], () => parent).publications,
    [parent],
  );
  assert.equal(resolveSelection([attachment]).rejected.length, 1);
  assert.equal(resolveSelection([item(4, false), parent]).rejected.length, 1);
  assert.equal(
    resolveSelection(Array.from({ length: 300 }, (_, i) => item(i)))
      .publications.length,
    300,
  );
  assert.equal(resolveSelection([parent]).publications.length, 1);
});

test("queue executes sequentially, preserves partial results and continues after failure without applying tags", async () => {
  const b = batch(),
    seen: number[] = [],
    snapshots: Batch[] = [];
  let active = 0;
  const queue = new BatchQueue(
    b,
    async () => {
      snapshots.push(structuredClone(b));
    },
    () => {},
  );
  await queue.execute(async (e) => {
    assert.equal(active++, 0);
    seen.push(e.id);
    await Promise.resolve();
    active--;
    if (e.id === 2) throw new Error("private server error");
    e.proposal = proposal();
  });
  assert.deepEqual(seen, [1, 2, 3]);
  assert.equal(b.entries[1]!.status, "Failed");
  assert.equal(b.entries[0]!.status, "Completed with unresolved issues");
  assert.ok(!JSON.stringify(b).includes("private server error"));
  assert.ok(b.entries.every((e) => e.applied === 0));
  assert.ok(b.finished);
  assert.equal(snapshots.length, 4);
});

test("pause finishes current publication, resume continues, stop preserves completed results", async () => {
  const b = batch();
  let firstDone!: () => void;
  const reached = new Promise<void>((r) => (firstDone = r));
  const q = new BatchQueue(
    b,
    async () => {},
    () => {},
  );
  const execution = q.execute(async (e) => {
    e.proposal = proposal();
    if (e.id === 1) {
      q.pause();
      firstDone();
    } else q.stop();
  });
  await reached;
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(b.entries[1]!.status, "Queued");
  q.resume();
  await execution;
  assert.ok(b.entries[0]!.proposal);
  assert.ok(b.entries[1]!.proposal);
  assert.equal(b.entries[2]!.status, "Canceled or not processed");
});

test("immediate cancellation stops pending requests and retains prior results", async () => {
  const b = batch(),
    q = new BatchQueue(
      b,
      async () => {},
      () => {},
    );
  await q.execute(async (e, signal) => {
    if (e.id === 2) {
      q.stop(true);
      signal.check();
    }
    e.proposal = proposal();
  });
  assert.ok(b.entries[0]!.proposal);
  assert.equal(b.entries[1]!.status, "Canceled or not processed");
  assert.equal(b.entries[2]!.status, "Canceled or not processed");
});

test("persistent batches survive reopening, recover interrupted state, and isolate profiles", async () => {
  const f = files(),
    a = nativeBatchStorage("/a", f),
    c = nativeBatchStorage("/c", f),
    b = batch();
  b.entries[0]!.proposal = proposal();
  b.entries[0]!.status = "Completed";
  b.entries[1]!.status = "Processing";
  await a.save(b);
  const restored = await nativeBatchStorage("/a", f).list();
  assert.ok(restored[0]!.entries[0]!.proposal);
  assert.equal(restored[0]!.entries[1]!.status, "Canceled or not processed");
  assert.equal((await c.list()).length, 0);
});

test("reports preserve complete developer diagnostics, cover failed/canceled entries and exclude credential fields", () => {
  const b = batch(4),
    p = proposal();
  p.diagnostics = {
    version: 1,
    source: { extracted: "SOURCE EXCERPT" },
    retrieval: [],
    requests: [],
    validation: [],
    postprocessing: [],
  };
  Object.assign(p.settings, {
    apiKey: "SECRET",
    headers: { Authorization: "SECRET" },
  });
  b.entries[0]!.proposal = p;
  b.entries[0]!.metadata = metadata;
  b.entries[0]!.status = "Completed";
  b.entries[0]!.elapsedMs = 10;
  b.entries[1]!.proposal = proposal();
  b.entries[1]!.status = "Completed with unresolved issues";
  b.entries[1]!.elapsedMs = 30;
  b.entries[2]!.status = "Failed";
  b.entries[2]!.error = "Synthetic failure";
  b.entries[3]!.status = "Canceled or not processed";
  const raw = [...jsonReport(b, engine)].join(""),
    json = JSON.parse(raw),
    md = [...markdownReport(b, engine)].join("");
  assert.equal(json.publications.length, 4);
  assert.deepEqual(json.publications[0].proposal.diagnostics, p.diagnostics);
  assert.ok(raw.includes("SOURCE EXCERPT"));
  assert.ok(!raw.includes("SECRET"));
  assert.ok(!md.includes("SOURCE EXCERPT"));
  assert.equal(json.aggregate.processingMs, 40);
  assert.equal(json.aggregate.averageMs, 20);
  assert.equal(json.aggregate.medianMs, 20);
  assert.equal(json.aggregate.failed, 1);
  assert.equal(json.aggregate.unprocessed, 1);
  assert.ok(md.includes("Technical coverage metrics"));
  assert.ok(md.includes("Synthetic failure"));
  for (const f of engine.vocabulary.facets) assert.ok(md.includes(f.name));
  assert.equal(
    JSON.parse(
      [...jsonReport({ ...b, entries: [b.entries[2]!] }, engine)].join(""),
    ).publications.length,
    1,
  );
  assert.equal(batchMetrics(b, engine).proposedTags, 8);
  assert.equal(
    safeJSON({ token: "secret", model: "safe" }),
    '{"model":"safe"}',
  );
});

test("reopened review restores explicit approvals and exclusions and reports edits without writing tags", () => {
  const p = proposal(),
    review = new ClassificationReview(engine, p.result, []);
  review.decide(metadata.publication, ["geo.bavaria"], "accepted");
  const snapshot = review.reviewed(),
    root = new ReviewTestNode("main");
  let changed = 0;
  const document = {
    createElementNS: (_ns: string, tag: string) => new ReviewTestNode(tag),
    defaultView: { addEventListener: () => {}, close: () => {} },
  } as unknown as Document;
  const view = new ReviewView(
    document,
    root as unknown as HTMLElement,
    () => {},
  );
  view.show(p, metadata, [], engine, undefined, {
    snapshot,
    changed: () => {
      changed++;
    },
    applied: () => {
      throw new Error("Must not apply.");
    },
  });
  assert.deepEqual(view.reviewed()?.acceptedTermIds, snapshot.acceptedTermIds);
  assert.ok(changed > 0);
});

test("native-style batch surface presents progress and completion and routes selected review/export explicitly", async () => {
  const { openBatchWindow } = await import("../src/zotero/batch-window.ts");
  const root = new ReviewTestNode("main"),
    events = new EventTarget();
  let closed = false,
    reviews = 0,
    exports = 0,
    applied = 0;
  const child = {
    closed: false,
    document: {
      title: "",
      getElementById: () => root,
      createElementNS: (_ns: string, tag: string) => new ReviewTestNode(tag),
      createTextNode: (text: string) => {
        const n = new ReviewTestNode("text");
        n.textContent = text;
        return n;
      },
    },
    addEventListener: events.addEventListener.bind(events),
    close: () => {
      closed = true;
      events.dispatchEvent(new Event("unload"));
    },
  };
  const b = batch(2);
  b.entries[0]!.proposal = proposal();
  b.entries[0]!.metadata = metadata;
  b.entries[0]!.status = "Completed with unresolved issues";
  const parent = { openDialog: () => child } as unknown as Window;
  const surface = await openBatchWindow(
    parent,
    "chrome://fixture/",
    b,
    undefined,
    engine,
    {
      review: async () => {
        reviews++;
      },
      apply: async () => {
        applied++;
      },
      export: async (entries) => {
        exports = entries.length;
      },
    },
  );
  root
    .all()
    .find((n) => n.tagName === "button" && n.textContent === "View results")!
    .fire("click");
  await new Promise((r) => setTimeout(r, 0));
  const first = root
    .all()
    .find((n) => n.tagName === "input" && n.type === "checkbox")!;
  first.checked = true;
  first.fire("change");
  const button = (label: string) =>
    root.all().find((n) => n.tagName === "button" && n.textContent === label)!;
  button("Review selected results").fire("click");
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(reviews, 1);
  assert.equal(applied, 0);
  button("Export selected results…").fire("click");
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(exports, 1);
  assert.equal(applied, 0);
  b.finished = true;
  root
    .all()
    .find((n) => n.tagName === "button" && n.textContent === "Current Job")!
    .fire("click");
  surface.refresh();
  await new Promise((r) => setTimeout(r, 300));
  assert.ok(root.textContent.includes("Batch completion summary"));
  surface.close();
  assert.ok(closed);
  assert.ok(b.entries[0]!.proposal);
});
