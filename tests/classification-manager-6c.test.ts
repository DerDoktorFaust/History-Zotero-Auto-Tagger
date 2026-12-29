import assert from "node:assert/strict";
import { test } from "node:test";
import { BatchQueue, type Batch, type BatchEntry } from "../src/batch.ts";
import {
  ClassificationManager,
  type ManagerJob,
} from "../src/zotero/classification-manager.ts";
import {
  attentionReason,
  duration,
  historyVocabulary,
  jobState,
  outcome,
  overview,
  resultMatches,
  summaryState,
} from "../src/manager/model.ts";
import { acceptValidProposals } from "../src/zotero/bulk-review.ts";
import { ClassificationReview } from "../src/review/state.ts";
import { historySummary } from "../src/history/records.ts";
import { ReviewTestNode } from "./review-dom.ts";
import { engine, metadata, proposal } from "./fixtures/batch.ts";

function batch(n = 5): Batch {
  return {
    version: 1,
    id: "manager-job",
    pluginVersion: "test",
    timestamp: new Date().toISOString(),
    elapsedMs: 0,
    finished: false,
    rejected: [],
    entries: Array.from({ length: n }, (_, i) => ({
      id: i + 1,
      libraryID: 1,
      key: `PUB${i}`,
      title: `Publication ${i}`,
      status: "Queued",
      applied: 0,
    })),
  };
}
function fixture() {
  const roots: ReviewTestNode[] = [],
    children: { closed: boolean; close(): void }[] = [];
  const parent = {
    openDialog: () => {
      const root = new ReviewTestNode("main"),
        events = new EventTarget();
      roots.push(root);
      const child = {
        closed: false,
        focus: () => {},
        document: {
          title: "",
          getElementById: () => root,
          createElementNS: (_ns: string, tag: string) =>
            new ReviewTestNode(tag),
        },
        addEventListener: events.addEventListener.bind(events),
        close() {
          this.closed = true;
          events.dispatchEvent(new Event("unload"));
        },
      };
      children.push(child);
      return child;
    },
  } as unknown as Window;
  return { parent, roots, children, root: () => roots.at(-1)! };
}
const settle = async (ms = 0) => {
  await new Promise((r) => setTimeout(r, ms));
  for (let i = 0; i < 4; i++) await Promise.resolve();
};
const button = (root: ReviewTestNode, label: string) =>
  root.all().find((n) => n.tagName === "button" && n.textContent === label)!;
function job(b: Batch): ManagerJob {
  return {
    batch: b,
    actions: {
      review: async () => {},
      apply: async () => {},
      export: async () => {},
    },
  };
}

function completed(e: BatchEntry, elapsedMs = 10000) {
  e.status = "Completed";
  e.elapsedMs = elapsedMs;
  e.proposal = proposal();
}

test("6C publication accounting reconciles every status including skipped, running and cancelled work", () => {
  const b = batch(9);
  [
    "Completed",
    "Completed with notices",
    "Completed with unresolved issues",
    "Incomplete",
    "Failed",
    "Skipped unchanged",
    "Queued",
    "Processing",
    "Canceled or not processed",
  ].forEach((status, i) => {
    b.entries[i]!.status = status as BatchEntry["status"];
  });
  const m = overview(b);
  assert.equal(m.successful, 3);
  assert.equal(m.partial, 1);
  assert.equal(m.failed, 1);
  assert.equal(m.skipped, 1);
  assert.equal(
    m.successful +
      m.partial +
      m.failed +
      m.skipped +
      m.pending +
      m.running +
      m.unprocessed,
    m.total,
  );
  assert.equal(m.processed, 5);
  assert.equal(m.done, 6);
  assert.equal(m.percent, 66);
  assert.equal(m.remaining, 3);
  b.finished = true;
  assert.equal(overview(b).percent, 66); // terminal does not invent 100% for cancelled work
});

test("6C uncertain/rejected tags and isolated scholarly dimensions do not become operational failures", () => {
  const b = batch(1),
    e = b.entries[0]!;
  e.proposal = proposal();
  e.status = "Completed with unresolved issues";
  e.proposal.warnings = [
    "One candidate rejected",
    "One named period unresolved",
  ];
  assert.equal(attentionReason(e), undefined);
  assert.equal(outcome(e), "successful");
  e.status = "Incomplete";
  assert.match(attentionReason(e)!, /coverage is incomplete/);
  e.infrastructureFailure = true;
  assert.match(attentionReason(e)!, /service unavailable/);
  e.status = "Failed";
  e.infrastructureFailure = false;
  e.error = "Document could not be read";
  assert.equal(attentionReason(e), e.error);
});

test("6C complete extraction failure is significant when the existing attachment diagnostics establish it", () => {
  const e = batch(1).entries[0]!;
  completed(e);
  e.proposal!.attachments = [{ status: "failed" }] as never;
  assert.match(attentionReason(e)!, /No attached document/);
  e.proposal!.attachments.push({ status: "processed" } as never);
  assert.equal(attentionReason(e), undefined);
  e.proposal!.attachments = undefined;
  e.proposal!.source = "metadata-only";
  e.proposal!.warnings = [
    "No readable local PDF or EPUB evidence. Metadata-only evidence.",
  ];
  assert.match(attentionReason(e)!, /metadata-only/);
  e.proposal!.warnings = [];
  assert.equal(attentionReason(e), undefined);
});

test("6C estimates require three observations, use a stable rolling duration and suppress stopped-job ETA", () => {
  const b = batch(26);
  b.entries.slice(0, 2).forEach((e) => completed(e));
  assert.equal(overview(b).etaMs, undefined);
  completed(b.entries[2]!);
  assert.equal(overview(b).etaMs, 230000);
  b.entries.slice(0, 24).forEach((e) => completed(e));
  b.entries[23]!.elapsedMs = 9000000;
  assert.equal(overview(b).averageMs, 10000);
  assert.equal(overview(b).etaMs, 20000);
  b.finished = true;
  b.completedAt = new Date().toISOString();
  assert.equal(overview(b).etaMs, undefined);
  assert.equal(duration(undefined), "Not enough data");
  assert.equal(duration(81 * 60000), "1h 21m");
});

test("6C processing time excludes paused/downtime while wall time remains explicitly separate", () => {
  const b = batch(2);
  b.timestamp = "2026-01-01T00:00:00Z";
  b.elapsedMs = 20000;
  b.entries[0]!.status = "Processing";
  b.entries[0]!.startedAt = "2026-01-02T00:00:00Z";
  const now = Date.parse("2026-01-02T00:00:10Z");
  assert.equal(overview(b, now).activeMs, 30000);
  assert.equal(overview(b, now).wallMs, 86410000);
  b.entries[0]!.status = "Queued";
  assert.equal(overview(b, now).activeMs, 20000);
});

test("6C publication filters and title/creator search use saved data and actual application state", () => {
  const e = batch(1).entries[0]!;
  completed(e);
  e.metadata = { ...metadata, creators: ["author: Müller"] };
  e.applicationState = "Not applied";
  assert.ok(resultMatches(e, "successful", "publication"));
  assert.ok(resultMatches(e, "unapplied", "müller"));
  assert.ok(!resultMatches(e, "failed", ""));
  assert.ok(!resultMatches(e, "applied", ""));
  e.applicationState = "Applied";
  assert.ok(resultMatches(e, "applied", "MÜLLER"));
  assert.ok(!resultMatches(e, "unapplied", ""));
  e.status = "Failed";
  assert.ok(resultMatches(e, "attention", ""));
  assert.ok(resultMatches(e, "failed", ""));
});

test("6C old classification histories retain honest completion and vocabulary fallbacks", () => {
  const b = batch(1);
  b.finished = true;
  b.entries[0]!.status = "Failed";
  const summary = historySummary(b);
  assert.equal(summaryState(summary), "completed_with_failures");
  assert.equal(historyVocabulary(summary), "Not recorded");
  b.entries[0]!.status = "Canceled or not processed";
  assert.equal(jobState(b), "cancelled");
  assert.equal(summaryState(historySummary(b)), "cancelled");
});

test("6C closing and reopening the manager neither cancels nor disconnects the live worker", async (t) => {
  const ui = fixture(),
    b = batch(3);
  const active: ManagerJob = job(b);
  const manager = new ClassificationManager({
    rootURI: "chrome://fixture/",
    active: () => active,
  });
  t.after(() => manager.close());
  const q = new BatchQueue(
    b,
    async () => {},
    () => manager.refresh(),
  );
  Object.assign(active, {
    queue: q,
    live: { stage: "Adjudicating candidates", requests: 2, requestLimit: 5 },
  });
  manager.attach(active);
  await manager.open(ui.parent);
  let release!: () => void;
  const gate = new Promise<void>((r) => {
    release = r;
  });
  const running = q.execute(async (e) => {
    if (e.id === 1) await gate;
    e.proposal = proposal();
  });
  manager.close();
  assert.equal(q.cancel.stopped, false);
  assert.equal(q.stopping, false);
  await manager.open(ui.parent);
  assert.equal(ui.roots.length, 2);
  assert.ok(ui.root().textContent.includes("Publication 0"));
  assert.ok(ui.root().textContent.includes("Request 2 of at most 5"));
  release();
  await running;
  manager.refresh();
  await settle(300);
  assert.ok(ui.root().textContent.includes("Batch completion summary"));
  assert.ok(ui.root().textContent.includes("3 / 3"));
});

test("6C a modeless manager is reused while open and navigation makes no classification/model requests", async (t) => {
  const ui = fixture(),
    b = batch(3);
  let reads = 0,
    inference = 0;
  const manager = new ClassificationManager({
    rootURI: "chrome://fixture/",
    storage: {
      save: async () => {},
      list: async () => {
        throw new Error("No detailed history scans");
      },
      summaries: async () => {
        reads++;
        return [historySummary(b)];
      },
    },
    load: async () => {
      inference++;
      return job(b);
    },
  });
  t.after(() => manager.close());
  manager.attach(job(b));
  await manager.open(ui.parent);
  await manager.open(ui.parent);
  assert.equal(ui.roots.length, 1);
  button(ui.root(), "Queue").fire("click");
  await settle();
  button(ui.root(), "History").fire("click");
  await settle();
  button(ui.root(), "Current Job").fire("click");
  await settle();
  assert.equal(reads, 1);
  assert.equal(inference, 0);
});

test("6C pause/resume and cancellation route exclusively to existing queue controls", async (t) => {
  const ui = fixture(),
    b = batch(3),
    manager = new ClassificationManager({
      rootURI: "chrome://fixture/",
      prompt: { alert: () => {}, confirm: () => true },
    });
  t.after(() => manager.close());
  let release!: () => void;
  const gate = new Promise<void>((r) => {
    release = r;
  });
  const q = new BatchQueue(
    b,
    async () => {},
    () => manager.refresh(),
  );
  manager.attach({ ...job(b), queue: q });
  await manager.open(ui.parent);
  const running = q.execute(async (_e, cancel) => {
    await gate;
    cancel.check();
  });
  manager.refresh();
  await settle(300);
  button(ui.root(), "Pause").fire("click");
  await settle();
  assert.equal(q.paused, true);
  manager.refresh();
  await settle(300);
  button(ui.root(), "Resume").fire("click");
  await settle();
  assert.equal(q.paused, false);
  button(ui.root(), "Cancel…").fire("click");
  await settle();
  assert.equal(q.cancel.stopped, true);
  release();
  await running;
});

test("6C interrupted job actions use explicit existing recovery and selective retry without touching successful results", async (t) => {
  const ui = fixture(),
    b = batch(3);
  // Minimal durable UI fixture, without starting inference or a new queue format.
  b.queue = {
    version: 1,
    state: "interrupted",
    snapshot: {
      vocabulary: engine.identity,
      inference: proposal().settings,
    } as never,
  };
  completed(b.entries[0]!);
  b.entries[1]!.status = "Failed";
  let resumes = 0,
    retries = 0;
  const binding = job(b);
  binding.actions.resume = async (retry) => {
    if (retry) retries++;
    else resumes++;
  };
  const manager = new ClassificationManager({ rootURI: "chrome://fixture/" });
  t.after(() => manager.close());
  manager.attach(binding);
  await manager.open(ui.parent);
  assert.ok(ui.root().textContent.includes("Interrupted"));
  button(ui.root(), "Recover interrupted job").fire("click");
  await settle();
  button(ui.root(), "Retry failed publications").fire("click");
  await settle();
  assert.deepEqual([resumes, retries], [1, 1]);
  assert.equal(b.entries[0]!.status, "Completed");
});

test("6C paged result review renders at most 50 publications for a 5000-publication/350000-assignment job", async (t) => {
  const ui = fixture(),
    b = batch(5000),
    tags = Array.from({ length: 70 }, (_, i) => `term-${i}`);
  b.entries.forEach((e, i) => {
    e.status = "Completed";
    e.metadata = { creators: [`author: Creator ${i}`] } as never;
    e.proposal = { result: { assignedTermIds: tags } } as never;
  });
  b.finished = true;
  let applied: BatchEntry[] = [],
    exported = 0,
    reviews = 0;
  const binding = job(b);
  binding.actions.apply = async (entries) => {
    applied = entries;
  };
  binding.actions.review = async () => {
    reviews++;
  };
  binding.actions.export = async (entries) => {
    exported = entries.length;
  };
  const manager = new ClassificationManager({ rootURI: "chrome://fixture/" });
  t.after(() => manager.close());
  manager.attach(binding);
  await manager.open(ui.parent);
  assert.ok(ui.root().textContent.includes("350,000 proposed"));
  button(ui.root(), "View results").fire("click");
  await settle();
  assert.equal(
    ui
      .root()
      .all()
      .filter((n) => n.tagName === "tbody")[0]!.children.length,
    50,
  );
  assert.ok(ui.root().all().length < 1500);
  assert.equal(
    ui
      .root()
      .all()
      .find((n) => n.type === "checkbox")!.dataset.cmSelection,
    "1:PUB0",
  );
  button(ui.root(), "Select all matching").fire("click");
  await settle();
  assert.ok(ui.root().textContent.includes("5000 selected across pages"));
  button(ui.root(), "Review selected results").fire("click");
  await settle();
  assert.equal(reviews, 0);
  assert.ok(
    ui
      .root()
      .textContent.includes("Select one publication for detailed review"),
  );
  button(ui.root(), "Next publications").fire("click");
  await settle();
  assert.ok(ui.root().textContent.includes("Page 2 of 100"));
  button(ui.root(), "Apply accepted classifications…").fire("click");
  await settle();
  assert.equal(applied.length, 5000);
  button(ui.root(), "Export selected results…").fire("click");
  await settle();
  assert.equal(exported, 5000);
});

test("6C title/creator search, failed filter and bulk selection preserve only matching publications", async (t) => {
  const ui = fixture(),
    b = batch(120);
  b.entries.forEach((e) => completed(e));
  b.entries[77]!.metadata = { ...metadata, creators: ["author: Rare Author"] };
  b.entries[77]!.status = "Failed";
  let selected: BatchEntry[] = [];
  const binding = job(b);
  binding.actions.apply = async (entries) => {
    selected = entries;
  };
  const manager = new ClassificationManager({ rootURI: "chrome://fixture/" });
  t.after(() => manager.close());
  manager.attach(binding);
  await manager.open(ui.parent);
  button(ui.root(), "View results").fire("click");
  await settle();
  const search = ui
    .root()
    .all()
    .find((n) => n.tagName === "input" && n.type === "search")!;
  search.value = "rare author";
  search.fire("input");
  await settle(180);
  const filter = ui
    .root()
    .all()
    .find((n) => n.tagName === "select")!;
  filter.value = "failed";
  filter.fire("change");
  button(ui.root(), "Select all matching").fire("click");
  await settle();
  button(ui.root(), "Apply accepted classifications…").fire("click");
  await settle();
  assert.deepEqual(
    selected.map((e) => e.id),
    [78],
  );
  assert.ok(ui.root().textContent.includes("1 matching publications"));
});

test("6C history loads summaries once and detailed results only for the explicitly opened job", async (t) => {
  const ui = fixture(),
    b = batch(2);
  b.finished = true;
  b.entries.forEach((e) => completed(e));
  let loads = 0,
    reads = 0;
  const histories = Array.from({ length: 45 }, (_, i) => ({
    ...historySummary(b),
    id: `old-${i}`,
  }));
  const manager = new ClassificationManager({
    rootURI: "chrome://fixture/",
    storage: {
      save: async () => {},
      list: async () => {
        throw new Error("No detail enumeration");
      },
      summaries: async () => {
        reads++;
        return histories;
      },
    },
    load: async (id) => {
      loads++;
      return job({ ...b, id });
    },
  });
  t.after(() => manager.close());
  await manager.open(ui.parent, "history");
  assert.equal(loads, 0);
  assert.equal(reads, 1);
  assert.equal(
    ui
      .root()
      .all()
      .filter((n) => n.className === "cm-job-card").length,
    20,
  );
  button(ui.root(), "Open results").fire("click");
  await settle();
  assert.equal(loads, 1);
  assert.ok(ui.root().textContent.includes("Results ·"));
  manager.refresh();
  manager.refresh();
  await settle(300);
  assert.equal(loads, 1);
  assert.equal(reads, 1);
});

test("6C explicit bulk acceptance uses existing canonical rules, preserves rejections and never applies uncertain tags", () => {
  const b = batch(2),
    e = b.entries[0]!;
  e.metadata = metadata;
  e.proposal = proposal();
  e.status = "Completed with unresolved issues";
  e.proposal.result = engine.evaluate({
    publication: metadata.publication,
    decisions: [
      {
        termId: "geo.bavaria",
        status: "direct",
        rationale: "Scope",
        evidence: ["P1-1 — Synthetic substantive scope"],
      },
      {
        termId: "geo.france",
        status: "direct",
        rationale: "Scope",
        evidence: ["P1-1 — Synthetic substantive scope"],
      },
      {
        termId: "subject.racial-citizenship",
        status: "uncertain",
        rationale: "Uncertain",
        evidence: [],
      },
    ],
  });
  const review = new ClassificationReview(engine, e.proposal.result, []);
  review.decide(metadata.publication, ["geo.france"], "rejected");
  e.review = review.reviewed();
  b.entries[1]!.status = "Failed";
  const result = acceptValidProposals(b.entries, engine);
  assert.equal(result.accepted, 1);
  assert.equal(result.skipped, 1);
  assert.ok(e.review.acceptedTermIds.includes("geo.bavaria"));
  assert.ok(!e.review.acceptedTermIds.includes("geo.france"));
  assert.ok(!e.review.acceptedTermIds.includes("subject.racial-citizenship"));
  assert.equal(e.applied, 0);
  assert.ok(
    e.review.decisions.some(
      (d) => d.termId === "geo.france" && d.decision === "rejected",
    ),
  );
});

test("6C completion summary remains dismissible without applying tags or exporting a report", async (t) => {
  const ui = fixture(),
    b = batch(3);
  b.finished = true;
  b.entries.forEach((e) => completed(e));
  let apply = 0,
    exports = 0;
  const binding = job(b);
  binding.actions.apply = async () => {
    apply++;
  };
  binding.actions.export = async () => {
    exports++;
  };
  const manager = new ClassificationManager({ rootURI: "chrome://fixture/" });
  t.after(() => manager.close());
  manager.attach(binding);
  await manager.open(ui.parent);
  button(ui.root(), "Close").fire("click");
  await settle();
  assert.deepEqual([apply, exports], [0, 0]);
  assert.equal(manager.isOpen, false);
  assert.equal(b.entries.length, 3);
});

test("6C legacy unindexed histories are enriched only after opening and never invent a publication count", async (t) => {
  const ui = fixture(),
    b = batch(2);
  b.finished = true;
  b.entries.forEach((e) => completed(e));
  const summary = { ...historySummary(b), legacy: true, entries: [] };
  let reads = 0;
  const manager = new ClassificationManager({
    rootURI: "chrome://fixture/",
    storage: {
      save: async () => {
        throw new Error("No UI persistence writes");
      },
      list: async () => [],
      summaries: async () => [summary],
    },
    load: async () => {
      reads++;
      return job(b);
    },
  });
  t.after(() => manager.close());
  await manager.open(ui.parent, "history");
  assert.ok(ui.root().textContent.includes("Publication count not indexed"));
  assert.equal(reads, 0);
  button(ui.root(), "Open results").fire("click");
  await settle();
  button(ui.root(), "History").fire("click");
  await settle();
  assert.ok(ui.root().textContent.includes("2 publications"));
  assert.equal(reads, 1);
});

test("6C inaccessible history is reported with refresh controls and no automatic inference or repeated I/O", async (t) => {
  const ui = fixture();
  let reads = 0;
  const manager = new ClassificationManager({
    rootURI: "chrome://fixture/",
    storage: {
      save: async () => {},
      list: async () => [],
      summaries: async () => {
        reads++;
        throw new Error("History index unreadable; original files preserved");
      },
    },
  });
  t.after(() => manager.close());
  await manager.open(ui.parent, "history");
  assert.ok(ui.root().textContent.includes("History index unreadable"));
  assert.ok(button(ui.root(), "Refresh saved jobs"));
  manager.refresh();
  await settle(300);
  assert.equal(reads, 1);
});

test("6C restart UI reads actual Phase 6A checkpoints from temporary storage without resuming inference", async (t) => {
  const { mkdtemp, readFile, writeFile, rename, access, rm } = await import(
    "node:fs/promises"
  );
  const { tmpdir } = await import("node:os"),
    { join } = await import("node:path");
  const { nativeBatchStorage } = await import("../src/zotero/batch-storage.ts");
  const { semanticDefaults } = await import("../src/semantic/settings.ts");
  const { readAdmissionLimits } = await import(
    "../src/classification/adaptive.ts"
  );
  const { CLASSIFICATION_REVISION } = await import(
    "../src/history/batch-selection.ts"
  );
  const directory = await mkdtemp(join(tmpdir(), "autotagger-manager-")),
    ui = fixture();
  let writes = 0;
  const files = {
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
      writes++;
      await writeFile(options.tmpPath, JSON.stringify(v));
      await rename(options.tmpPath, p);
    },
  };
  const b = batch(2);
  completed(b.entries[0]!);
  b.entries[1]!.status = "Processing";
  b.queue = {
    version: 1,
    state: "running",
    snapshot: {
      inference: {
        ...proposal().settings,
        id: "local",
        connectionName: "Mock",
        auth: "none",
        provider: "lm-studio",
        structuredMode: "schema",
      },
      embedding: { ...semanticDefaults },
      admission: readAdmissionLimits({ get: () => undefined }),
      vocabulary: engine.identity,
      revision: CLASSIFICATION_REVISION,
      diagnostics: false,
    },
  };
  await nativeBatchStorage(directory, files).save(b);
  const restarted = nativeBatchStorage(directory, files);
  await restarted.recover!();
  const previousWrites = writes;
  let resumes = 0;
  const manager = new ClassificationManager({
    rootURI: "chrome://fixture/",
    storage: restarted,
    load: async (id) => {
      const restored = (await restarted.load!(id))!;
      const binding = job(restored);
      binding.actions.resume = async () => {
        resumes++;
      };
      return binding;
    },
  });
  t.after(async () => {
    manager.close();
    await rm(directory, { recursive: true, force: true });
  });
  await manager.open(ui.parent, "queue");
  button(ui.root(), "Recover job…").fire("click");
  for (let i = 0; i < 200 && !ui.root().textContent.includes("1 / 2"); i++)
    await settle(10);
  assert.ok(ui.root().textContent.includes("Interrupted"));
  assert.ok(ui.root().textContent.includes("1 / 2"));
  assert.equal(resumes, 0);
  assert.equal(writes, previousWrites);
  button(ui.root(), "Recover interrupted job").fire("click");
  await settle();
  assert.equal(resumes, 1);
});

test("6C bulk review persistence and Phase 6B application remain separate explicit actions", async () => {
  const { Phase4Commands } = await import("../src/zotero/phase4.ts");
  const b = batch(2);
  b.finished = true;
  const e = b.entries[0]!;
  e.metadata = metadata;
  e.proposal = proposal();
  e.status = "Completed with unresolved issues";
  let saves = 0,
    management = 0;
  const commands = new Phase4Commands(
    {
      Prefs: { get: () => undefined },
      ItemTypes: { getName: () => "book" },
      HistoryAutoTaggerBatches: {
        save: async (saved) => {
          saves++;
          assert.ok(saved.entries[0]!.review?.acceptedTermIds.length);
        },
        list: async () => [],
        export: async () => {},
      },
      HistoryAutoTaggerTags: { cachedState: () => "Not applied" } as never,
    },
    { alert: () => {}, confirm: () => true },
    {} as never,
  );
  commands.tagManagement = async (_parent, _items, retained) => {
    management++;
    assert.equal(retained!.entries.length, 1);
  };
  const internals = commands as unknown as {
    prepareManagerJob(
      parent: Window,
      b: Batch,
      vocabulary: typeof engine,
    ): Promise<ManagerJob>;
  };
  const binding = await internals.prepareManagerJob({} as Window, b, engine);
  await binding.actions.accept!([e]);
  assert.equal(saves, 1);
  assert.equal(management, 0);
  assert.equal(e.applied, 0);
  await binding.actions.apply([e]);
  assert.equal(management, 1);
});

test("6C tag-application problems are visible separately from classification failure counts", async (t) => {
  const ui = fixture(),
    b = batch(2);
  b.finished = true;
  b.entries.forEach((e) => completed(e));
  let histories = 0;
  const manager = new ClassificationManager({
    rootURI: "chrome://fixture/",
    tagIssue: () => "Tag Application History: 1 operation needs attention.",
    tags: async () => {
      histories++;
    },
  });
  t.after(() => manager.close());
  manager.attach(job(b));
  await manager.open(ui.parent);
  assert.ok(ui.root().textContent.includes("1 operation needs attention"));
  assert.equal(overview(b).failed, 0);
  button(ui.root(), "Tag Application History…").fire("click");
  await settle();
  assert.equal(histories, 1);
  b.entries[0]!.applicationState = "Partially applied";
  assert.ok(resultMatches(b.entries[0]!, "attention", ""));
  assert.equal(attentionReason(b.entries[0]!), undefined);
});

test("6C skipped publications link to the previous saved result without classification or automatic detail windows", async (t) => {
  const ui = fixture(),
    skipped = batch(1),
    previous = batch(1);
  skipped.id = "skipped";
  skipped.finished = true;
  skipped.entries[0]!.status = "Skipped unchanged";
  skipped.entries[0]!.previousClassification = {
    jobID: "previous",
    status: "Completed",
  };
  previous.id = "previous";
  previous.finished = true;
  completed(previous.entries[0]!);
  previous.entries[0]!.title = "Saved historical publication";
  let loads = 0;
  const manager = new ClassificationManager({
    rootURI: "chrome://fixture/",
    load: async (id) => {
      assert.equal(id, "previous");
      loads++;
      return job(previous);
    },
  });
  t.after(() => manager.close());
  manager.attach(job(skipped));
  await manager.open(ui.parent);
  button(ui.root(), "View results").fire("click");
  await settle();
  button(ui.root(), "Publication 0").fire("click");
  await settle();
  assert.equal(loads, 1);
  assert.ok(ui.root().textContent.includes("Saved historical publication"));
  assert.equal(ui.roots.length, 1);
});

test("6C reapplication from skipped selections uses the existing Phase 6B latest-saved-result lookup", async () => {
  const { Phase4Commands } = await import("../src/zotero/phase4.ts");
  const b = batch(1);
  b.finished = true;
  b.entries[0]!.status = "Skipped unchanged";
  b.entries[0]!.previousClassification = {
    jobID: "previous",
    status: "Completed",
  };
  const item = {
    ...b.entries[0]!,
    isRegularItem: () => true,
    getDisplayTitle: () => "Publication 0",
  };
  let picked = 0;
  const commands = new Phase4Commands(
    {
      Prefs: { get: () => undefined },
      ItemTypes: { getName: () => "book" },
      Items: { get: () => item },
      HistoryAutoTaggerTags: { cachedState: () => "Not applied" } as never,
    },
    { alert: () => {} },
    {} as never,
  );
  commands.tagManagement = async (_parent, items, retained) => {
    picked = items.length;
    assert.equal(retained, undefined);
  };
  const internals = commands as unknown as {
    prepareManagerJob(
      parent: Window,
      b: Batch,
      vocabulary: typeof engine,
    ): Promise<ManagerJob>;
  };
  const binding = await internals.prepareManagerJob({} as Window, b, engine);
  await binding.actions.apply(b.entries);
  assert.equal(picked, 1);
});

test("6C bulk acceptance yields between bounded groups while preserving the existing review and save mechanisms", async () => {
  const { Phase4Commands } = await import("../src/zotero/phase4.ts");
  const b = batch(80);
  b.finished = true;
  for (const e of b.entries) {
    e.metadata = {
      ...metadata,
      publication: {
        id: e.id,
        libraryID: e.libraryID,
        key: e.key,
        title: e.title,
      },
    };
    e.proposal = proposal();
    e.proposal.result.scholarlyAssessment.publication = e.metadata.publication;
    e.status = "Completed with unresolved issues";
  }
  let writes = 0,
    yielded = false;
  const commands = new Phase4Commands(
    {
      Prefs: { get: () => undefined },
      ItemTypes: { getName: () => "book" },
      HistoryAutoTaggerBatches: {
        save: async () => {
          writes++;
        },
        list: async () => [],
        export: async () => {},
      },
    },
    { alert: () => {}, confirm: () => true },
    {} as never,
  );
  const internals = commands as unknown as {
    prepareManagerJob(
      parent: Window,
      b: Batch,
      vocabulary: typeof engine,
    ): Promise<ManagerJob>;
  };
  const binding = await internals.prepareManagerJob({} as Window, b, engine);
  const timer = setTimeout(() => {
    yielded = true;
  }, 0);
  await binding.actions.accept!(b.entries);
  clearTimeout(timer);
  assert.equal(yielded, true);
  assert.equal(writes, 1);
  assert.equal(commands.busy, false);
  assert.ok(
    b.entries.every((e) => e.applied === 0 && e.review?.acceptedTermIds.length),
  );
});

test("Current Job bulk action remains visible while processing, becomes prominent, and shows applied/undo without navigation", async (t) => {
  const ui = fixture(),
    b = batch(1),
    j = job(b);
  b.entries[0]!.metadata = metadata;
  completed(b.entries[0]!);
  let applications = 0,
    undos = 0;
  j.actions.acceptAllApply = async (progress) => {
    applications++;
    progress("Tag application: 1 / 1 publications");
    b.entries[0]!.applicationState = "Applied";
  };
  j.actions.undoAllApply = async () => {
    undos++;
    b.entries[0]!.applicationState = "Undone or removed";
  };
  const manager = new ClassificationManager({ rootURI: "chrome://fixture/" });
  t.after(() => manager.close());
  manager.attach(j);
  await manager.open(ui.parent);
  assert.equal(button(ui.root(), "Accept All & Apply Tags").disabled, true);
  b.finished = true;
  const assigned = b.entries[0]!.proposal!.result.assignedTermIds;
  b.entries[0]!.proposal!.result.assignedTermIds = [];
  manager.refresh();
  await settle(300);
  assert.equal(button(ui.root(), "Accept All & Apply Tags").disabled, true);
  b.entries[0]!.proposal!.result.assignedTermIds = assigned;
  manager.refresh();
  await settle(300);
  const ready = button(ui.root(), "Accept All & Apply Tags");
  assert.equal(ready.disabled, false);
  assert.match(ready.className, /cm-bulk-ready/);
  ready.fire("click");
  ready.fire("click");
  await settle(300);
  assert.equal(applications, 1);
  assert.ok(ui.root().textContent.includes("Tags Applied"));
  assert.equal(button(ui.root(), "Accept All & Apply Tags").disabled, true);
  button(ui.root(), "Undo batch tag application…").fire("click");
  await settle(300);
  assert.equal(undos, 1);
  assert.equal(button(ui.root(), "Accept All & Apply Tags").disabled, false);
});
