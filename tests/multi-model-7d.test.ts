import assert from "node:assert/strict";
import { test } from "node:test";
import { performance } from "node:perf_hooks";
import { BatchQueue, type Batch } from "../src/batch.ts";
import { modelIdentity } from "../src/comparison/identity.ts";
import {
  comparison,
  compareRow,
  consolidate,
  project,
  loadResults,
  exportComparison,
  comparisonMatches,
} from "../src/comparison/model.ts";
import { ComparisonService } from "../src/comparison/service.ts";
import { modelPreflight, modelResults } from "../src/comparison/selection.ts";
import { historySummary, compactBatch } from "../src/history/records.ts";
import {
  selectPublications,
  CLASSIFICATION_REVISION,
} from "../src/history/batch-selection.ts";
import {
  newProfile,
  readProfiles,
  writeProfiles,
  type ConnectionProfile,
} from "../src/llm/profiles.ts";
import { nativeBatchStorage } from "../src/zotero/batch-storage.ts";
import { nativeTagJournal } from "../src/zotero/tag-journal.ts";
import { TagManager, type TagAPI } from "../src/application/operations.ts";
import { tagKey, type NativeTag } from "../src/application/service.ts";
import { ClassificationReview } from "../src/review/state.ts";
import { Phase4Commands } from "../src/zotero/phase4.ts";
import { ClassificationManager } from "../src/zotero/classification-manager.ts";
import {
  methodFingerprint,
  historyConfiguration,
} from "../src/zotero/history-context.ts";
import { renderComparisonPanel } from "../src/zotero/comparison-panel.ts";
import { engine, proposal, metadata } from "./fixtures/batch.ts";
import { ReviewTestNode } from "./review-dom.ts";
import { semanticDefaults } from "../src/semantic/settings.ts";
import { readAdmissionLimits } from "../src/classification/adaptive.ts";
import { nativeSemanticRetrieval } from "../src/zotero/semantic.ts";
import { Cancellation } from "../src/llm/client.ts";

const profile = (id = "a", model = "model-a"): ConnectionProfile => ({
  ...newProfile(id),
  modelIdentifier: model,
});
const prefs = () => {
  const data = new Map<string, unknown>();
  return {
    get: (k: string) => data.get(k),
    set: (k: string, v: unknown) => {
      data.set(k, v);
    },
    data,
  };
};
function files() {
  const data = new Map<string, string>();
  const reads: string[] = [];
  return {
    data,
    reads,
    exists: async (p: string) => data.has(p),
    readJSON: async (p: string) => {
      reads.push(p);
      return JSON.parse(data.get(p)!);
    },
    writeJSON: async (p: string, v: unknown) => {
      data.set(p, JSON.stringify(v));
    },
    remove: async (p: string) => {
      data.delete(p);
    },
  };
}
function batch(
  id: string,
  roots = ["geo.bavaria"],
  p = profile(id),
  n = 1,
): Batch {
  const b: Batch = {
    version: 1,
    id,
    pluginVersion: "test",
    timestamp: `2026-12-${id === "a" ? "01" : "02"}T00:00:00Z`,
    elapsedMs: 100,
    finished: true,
    rejected: [],
    entries: [],
  };
  for (let i = 0; i < n; i++) {
    const pub = { ...metadata.publication, id: i + 1, key: `KEY${i}` };
    const proposed = proposal();
    proposed.model = p.modelIdentifier;
    proposed.settings = p;
    proposed.result = engine.evaluate({
      publication: pub,
      decisions: roots.map((termId) => ({
        termId,
        status: "direct",
        rationale: "Synthetic evidence",
        evidence: ["Synthetic substantive treatment"],
      })),
    });
    proposed.result.vocabularyIdentity = engine.identity;
    const review = new ClassificationReview(engine, proposed.result, []);
    review.acceptAll(pub);
    b.entries.push({
      ...pub,
      title: `Publication ${i}`,
      status: "Completed",
      metadata: { ...metadata, publication: pub },
      proposal: proposed,
      review: review.reviewed(),
      applied: 0,
      elapsedMs: 100,
      history: {
        modelIdentity: modelIdentity(p),
        methodFingerprint: "same-method",
        vocabulary: engine.identity,
        metadataFingerprint: "same-metadata",
        sourceSnapshot: {
          fingerprint: "same-source",
          complete: true,
          attachmentKeys: ["ATT"],
        },
        classificationRevision: CLASSIFICATION_REVISION,
        configurationFingerprint: `config-${p.id}`,
        deterministicIds: [],
      },
    });
  }
  return b;
}
const row = (
  a = batch("a"),
  b = batch("b", ["geo.france"], profile("b", "model-b")),
) => compareRow(project(a, a.entries[0]!), project(b, b.entries[0]!), engine);
const map = (b: Batch) =>
  new Map(b.entries.map((e) => [`${e.libraryID}:${e.key}`, project(b, e)]));
const opts = {
  mode: "new_changed" as const,
  includeReview: false,
  includeConfiguration: true,
  force: false,
};
const current = {
  metadataFingerprint: "same-metadata",
  source: {
    fingerprint: "same-source",
    complete: true,
    attachmentKeys: ["ATT"],
  },
  configurationFingerprint: "config-a",
  revision: CLASSIFICATION_REVISION,
};
function tagFixture() {
  const f = files(),
    tags: NativeTag[] = [
      { tag: "to read", type: 0 },
      { tag: engine.get("geo.france")!.label, type: 0 },
    ];
  const p = batch("a").entries[0]!;
  let native = structuredClone(tags),
    revision = 0;
  const api: TagAPI = {
    snapshot: async () => ({
      publication: p,
      tags: structuredClone(native),
      stamp: JSON.stringify([revision, tagKey(native)]),
      source: "same-metadata",
      category: "publication",
    }),
    transaction: async (f) => f(),
    setTags: async (_p, tags) => {
      native = structuredClone(tags);
      revision++;
    },
    libraries: () => [],
    publications: async () => [],
  };
  const manager = new TagManager(api, nativeTagJournal("/temporary-tags", f));
  return { manager, native: () => native, f, p };
}
function ui() {
  const root = new ReviewTestNode("main");
  const document = {
    createElementNS: (_n: string, t: string) => {
      const n = new ReviewTestNode(t);
      Object.assign(n, { ownerDocument: document });
      return n;
    },
    createTextNode: (t: string) => {
      const n = new ReviewTestNode("text");
      n.textContent = t;
      return n;
    },
    getElementById: () => root,
    title: "",
    defaultView: {},
  };
  Object.assign(root, { ownerDocument: document });
  const events = new EventTarget();
  const window = {
    document,
    closed: false,
    close() {
      this.closed = true;
      events.dispatchEvent(new Event("unload"));
    },
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
    focus: () => {},
  };
  document.defaultView = window;
  return {
    root,
    window,
    parent: { openDialog: () => window } as unknown as Window,
  };
}
const settle = async () => {
  await new Promise((r) => setTimeout(r, 35));
};
const button = (root: ReviewTestNode, label: string) =>
  root.all().find((n) => n.tagName === "button" && n.textContent === label)!;

test("7D result identity distinguishes profiles/backends/settings and reports unknown model revision", () => {
  const a = modelIdentity(profile());
  assert.equal(a.revision, null);
  assert.notEqual(
    a.configuration,
    modelIdentity(profile("other")).configuration,
  );
  assert.notEqual(
    a.configuration,
    modelIdentity({ ...profile(), provider: "basalt" }).configuration,
  );
  assert.notEqual(
    a.configuration,
    modelIdentity({ ...profile(), generationTokens: 500 }).configuration,
  );
  assert.equal(
    project(batch("a"), batch("a").entries[0]!).identity.model!.model,
    "model-a",
  );
});
test("7D alternative connection capture preserves global preferences and cache configuration", async () => {
  const preferences = prefs(),
    a = profile(),
    b = profile("b", "model-b");
  writeProfiles(preferences, { version: 1, activeId: a.id, profiles: [a, b] });
  const before = JSON.stringify([...preferences.data]);
  let captured: ConnectionProfile | undefined;
  const commands = new Phase4Commands(
    { Prefs: preferences, ItemTypes: { getName: () => "book" } },
    {
      alert: () => {},
      select: (_p, _t, _s, _o, selected) => {
        selected.value = 1;
        return true;
      },
    },
    {} as never,
  );
  (
    commands as unknown as {
      classifyBatch: (
        parent: Window,
        items: unknown[],
        engine: unknown,
        rejected: unknown[],
        profile: ConnectionProfile,
      ) => Promise<void>;
    }
  ).classifyBatch = async (_p, _i, _e, _r, p) => {
    captured = p;
  };
  await commands.classifyWithAnotherModel(
    {} as Window,
    [{ ...metadata.publication } as never],
    engine,
  );
  assert.equal(captured!.id, "b");
  assert.equal(readProfiles(preferences).activeId, "a");
  assert.equal(JSON.stringify([...preferences.data]), before);
  assert.equal(
    methodFingerprint({ Prefs: preferences }, a),
    methodFingerprint({ Prefs: preferences }, b),
  );
  assert.notEqual(
    historyConfiguration({ Prefs: preferences }, engine.identity, a),
    historyConfiguration({ Prefs: preferences }, engine.identity, b),
  );
});
test("7D compatible completed results are reused without inference", () => {
  const a = batch("a"),
    index = modelResults([historySummary(a)], modelIdentity(profile()));
  const assessed = modelPreflight({ ...a.entries[0]! }, index, current);
  assert.equal(assessed.freshness, "unchanged");
  assert.equal(selectPublications([assessed], opts)[0]!.process, false);
  assert.equal(
    selectPublications([assessed], { ...opts, force: true })[0]!.process,
    true,
  );
});
test("7D prior compatible completion wins over a later failed same-model attempt", () => {
  const a = batch("a"),
    b = batch("b", ["geo.france"], profile());
  b.entries[0]!.status = "Failed";
  const r = modelPreflight(
    { ...a.entries[0]! },
    modelResults(
      [historySummary(b), historySummary(a)],
      modelIdentity(profile()),
    ),
    current,
  );
  assert.equal(r.previous!.jobID, "a");
  assert.equal(selectPublications([r], opts)[0]!.process, false);
});
test("7D same model alias on another connection does not count as prior compatible work", () => {
  const a = batch("a");
  const r = modelPreflight(
    { ...a.entries[0]! },
    modelResults([historySummary(a)], modelIdentity(profile("other"))),
    current,
  );
  assert.equal(r.processing, "new");
  assert.ok(selectPublications([r], opts)[0]!.process);
});
test("7D stale and failed alternatives are eligible for classification and retry modes", () => {
  const a = batch("a");
  a.entries[0]!.history!.sourceSnapshot!.attachmentKeys = ["OLD"];
  let r = modelPreflight(
    { ...a.entries[0]! },
    modelResults([historySummary(a)], modelIdentity(profile())),
    current,
  );
  assert.equal(r.freshness, "source_changed");
  assert.ok(selectPublications([r], opts)[0]!.process);
  a.entries[0]!.status = "Incomplete";
  r = modelPreflight(
    { ...a.entries[0]! },
    modelResults([historySummary(a)], modelIdentity(profile())),
    current,
  );
  assert.ok(selectPublications([r], { ...opts, mode: "retry" })[0]!.process);
});
test("7D compares different models by stable IDs and distinguishes assignments from unique terms", () => {
  const a = batch("a", ["geo.bavaria"], profile(), 2),
    b = batch("b", ["geo.bavaria", "geo.france"], profile("b", "model-b"), 2);
  const c = comparison(a.id, b.id, map(a), map(b), engine);
  assert.equal(c.summary.compared, 2);
  assert.ok(c.summary.shared > 0);
  assert.equal(c.summary.discovered, 2);
  assert.ok(c.summary.combined > c.summary.uniqueVocabularyTerms);
  assert.ok(c.rows[0]!.alternativeOnly.includes("geo.france"));
});
test("7D two dated runs of one model remain distinct and directly comparable", () => {
  const a = batch("a"),
    b = batch("b", ["geo.bavaria"], profile());
  const r = row(a, b);
  assert.ok(r.comparable);
  assert.equal(r.agreement, 1);
  assert.notEqual(r.original!.identity.date, r.alternative!.identity.date);
});
test("7D dimensions and direct/inherited/deterministic differences remain explicit", () => {
  const r = row();
  assert.ok(Object.keys(r.dimensions).length);
  assert.ok(r.origins.direct);
  assert.ok(r.origins.inherited);
  assert.ok(r.origins.deterministic);
  const a = batch("a"),
    b = batch("b");
  delete a.entries[0]!.history!.deterministicIds;
  assert.equal(row(a, b).origins.deterministic, undefined);
});
test("7D batch matching uses library/key rather than item id or title", () => {
  const a = batch("a"),
    b = batch("b");
  b.entries[0]!.id = 999;
  assert.equal(row(a, b).key, "1:KEY0");
  const bb = map(b);
  const p = bb.get("1:KEY0")!;
  p.publication.libraryID = 2;
  bb.delete("1:KEY0");
  bb.set("2:KEY0", p);
  const c = comparison("a", "b", map(a), bb, engine);
  assert.equal(c.summary.missing, 2);
  assert.equal(c.summary.compared, 0);
});
for (const change of [
  "vocabulary",
  "metadata",
  "source",
  "algorithm",
  "method",
] as const)
  test(`7D ${change} incompatibility permits qualified read-only inspection and blocks consolidation`, () => {
    const a = batch("a"),
      b = batch("b");
    if (change === "vocabulary")
      b.entries[0]!.history!.vocabulary = {
        ...engine.identity,
        fingerprint: "other",
      };
    if (change === "metadata")
      b.entries[0]!.history!.metadataFingerprint = "other";
    if (change === "source")
      b.entries[0]!.history!.sourceSnapshot!.attachmentKeys = ["OTHER"];
    if (change === "algorithm")
      b.entries[0]!.history!.classificationRevision = "other";
    if (change === "method") b.entries[0]!.history!.methodFingerprint = "other";
    const r = row(a, b);
    assert.ok(!r.comparable);
    assert.ok(r.limitations.length);
    assert.ok(consolidate(r, "merge", engine).conflicts.length);
    if (change === "vocabulary") {
      assert.equal(r.shared.length, 0);
      assert.equal(r.agreement, null);
    }
  });
for (const status of [
  "Incomplete",
  "Failed",
  "Canceled or not processed",
] as const)
  test(`7D ${status} alternative is never an empty valid replacement`, () => {
    const a = batch("a"),
      b = batch("b");
    b.entries[0]!.status = status;
    const r = row(a, b);
    assert.equal(r.unique, null);
    assert.equal(r.agreement, null);
    for (const strategy of ["alternative", "shared"] as const)
      assert.ok(consolidate(r, strategy, engine).conflicts.length);
  });
for (const strategy of ["original", "alternative", "merge", "shared"] as const)
  test(`7D ${strategy} strategy uses accepted sets with no unsupported assignments`, () => {
    const r = row(),
      p = consolidate(r, strategy, engine);
    assert.deepEqual(p.conflicts, []);
    const aa = new Set(r.original!.accepted!),
      bb = new Set(r.alternative!.accepted!);
    const expected =
      strategy === "original"
        ? [...aa]
        : strategy === "alternative"
          ? [...bb]
          : strategy === "merge"
            ? [...new Set([...aa, ...bb])]
            : [...aa].filter((id) => bb.has(id));
    assert.deepEqual(new Set(p.ids), new Set(expected));
    for (const id of p.ids) assert.ok(p.provenance[id]!.length);
  });
test("7D merging reports explicit review rejection conflicts", () => {
  const a = batch("a"),
    b = batch("b", ["geo.france"]);
  a.entries[0]!.review!.decisions.push({
    termId: "geo.france",
    decision: "rejected",
  });
  assert.match(
    consolidate(row(a, b), "merge", engine).conflicts.join(" "),
    /explicit source rejection/,
  );
});
test("7D intersection cannot invent missing implications or convert inherited-only terms to direct", () => {
  const a = batch("a"),
    b = batch("b");
  b.entries[0]!.review!.acceptedTermIds = ["geo.bavaria"];
  const r = row(a, b);
  assert.match(
    consolidate(r, "shared", engine).conflicts.join(" "),
    /hierarchy/,
  );
});
test("7D unreviewed source sets block automatic consolidation", () => {
  const a = batch("a"),
    b = batch("b");
  delete b.entries[0]!.review;
  assert.match(
    consolidate(row(a, b), "merge", engine).conflicts.join(" "),
    /explicitly accept/,
  );
});
test("7D histories with missing model information stay honest and readable", () => {
  const a = batch("a"),
    b = batch("b");
  delete a.entries[0]!.history!.modelIdentity;
  const r = row(a, b);
  assert.equal(r.original!.identity.model, null);
  assert.equal(r.agreement, 1);
  assert.equal(
    modelResults([historySummary(a)], modelIdentity(profile())).size,
    0,
  );
});
test("7D local filters use creators, dimensions and significant differences", () => {
  const r = row();
  assert.ok(comparisonMatches(r, "synthetic author", "", true));
  assert.ok(!comparisonMatches(r, "absent", "", false));
  assert.ok(!comparisonMatches(r, "", "absent", false));
  assert.ok(!comparisonMatches(row(batch("a"), batch("b")), "", "", true));
});
test("7D JSON/CSV exports contain identities, stable IDs and summaries without source text or credentials", () => {
  const a = batch("a"),
    b = batch("b");
  a.entries[0]!.proposal!.settings.apiToken = "SECRET";
  a.entries[0]!.metadata!.abstract = "FULL SOURCE TEXT";
  const c = comparison("a", "b", map(a), map(b), engine);
  const json = [...exportComparison(c, "json")].join("");
  const csv = [...exportComparison(c, "csv")].join("");
  assert.equal(JSON.parse(json).publications.length, 1);
  assert.ok(csv.includes("originalIdentity"));
  assert.ok(json.includes("same-source"));
  for (const output of [json, csv]) {
    assert.ok(!output.includes("SECRET"));
    assert.ok(!output.includes("FULL SOURCE TEXT"));
    assert.ok(!output.includes("evidence"));
  }
});
test("7D persistence survives a restart and protects referenced source jobs from retention/deletion", async () => {
  const f = files(),
    preferences = prefs();
  preferences.set("extensions.history-zotero-auto-tagger.historyLimit", 1);
  const storage = nativeBatchStorage("/temporary", f, preferences),
    a = batch("a"),
    b = batch("b");
  preferences.data.clear();
  await storage.save(a);
  await storage.save(b);
  const service = new ComparisonService(storage, () => engine),
    c = await service.load("a", "b");
  const saved = await service.save(c);
  preferences.set("extensions.history-zotero-auto-tagger.historyLimit", 1);
  await storage.save(batch("third"));
  const restarted = nativeBatchStorage("/temporary", f, preferences),
    reopened = new ComparisonService(restarted, () => engine);
  assert.equal(
    (await restarted.comparisons!.list())[0]!.fingerprint,
    saved.fingerprint,
  );
  assert.equal((await reopened.load("a", "b")).fingerprint, c.fingerprint);
  await assert.rejects(restarted.delete!("a"), /saved comparisons/);
  await assert.rejects(restarted.clear!(), /saved comparisons/);
  await restarted.comparisons!.delete(saved.id);
  await restarted.delete!("a");
  assert.equal(await restarted.load!("a"), undefined);
  assert.ok(f.reads.every((p) => !p.includes("diagnostics")));
});
test("7D compact results preserve all model and consolidation provenance", () => {
  const a = batch("a");
  a.entries[0]!.history!.consolidation = {
    comparisonID: "c",
    strategy: "merge",
    terms: { "geo.bavaria": ["a", "b"] },
    direct: ["geo.bavaria"],
    inherited: [],
  };
  const e = compactBatch(a).entries[0]!;
  assert.deepEqual(
    e.history!.modelIdentity,
    a.entries[0]!.history!.modelIdentity,
  );
  assert.deepEqual(
    e.history!.consolidation,
    a.entries[0]!.history!.consolidation,
  );
});
test("7D skipped compatible rows reopen their exact previous result without inference", async () => {
  const f = files(),
    storage = nativeBatchStorage("/temporary", f),
    a = batch("a"),
    b = batch("b");
  b.entries[0]!.status = "Skipped unchanged";
  b.entries[0]!.previousClassification = { jobID: "a", status: "Completed" };
  delete b.entries[0]!.proposal;
  await storage.save(a);
  await storage.save(b);
  const rows = await loadResults(storage, historySummary(b));
  assert.equal(rows.get("1:KEY0")!.identity.jobID, "a");
  assert.ok(rows.get("1:KEY0")!.terms.length);
});
test("7D scoped replacement preserves manual vocabulary tags and unrelated owned classifications, and undo restores changes", async () => {
  const f = tagFixture(),
    t = f.manager;
  const original = await t.prepare("add", [
    {
      publication: f.p,
      classificationID: "a",
      accepted: [
        { tag: "old model tag", type: 0 },
        { tag: "shared tag", type: 0 },
      ],
    },
  ]);
  await t.execute(original.id);
  const unrelated = await t.prepare("add", [
    {
      publication: f.p,
      classificationID: "unrelated",
      accepted: [{ tag: "unrelated plugin tag", type: 0 }],
    },
  ]);
  await t.execute(unrelated.id);
  const before = structuredClone(f.native());
  const op = await t.prepare("replace", [
    {
      publication: f.p,
      classificationID: "consolidated",
      replaceClassificationIDs: ["a"],
      accepted: [
        { tag: "new model tag", type: 0 },
        { tag: "shared tag", type: 0 },
      ],
      comparison: {
        id: "c",
        strategy: "alternative",
        sources: ["a", "b"],
        terms: { "shared tag": ["a", "b"] },
      },
    },
  ]);
  assert.deepEqual(
    (await t.journal.record(op.id, 0)).removed.map((t) => t.tag),
    ["old model tag"],
  );
  assert.equal(op.counts.add, 1);
  assert.equal(op.counts.preserve, 4);
  await t.execute(op.id);
  for (const tag of [
    "to read",
    engine.get("geo.france")!.label,
    "unrelated plugin tag",
  ])
    assert.ok(f.native().some((t) => t.tag === tag));
  const ownership = await t.journal.ownership(f.p);
  assert.equal(
    ownership!.tags.find((t) => t.tag === "shared tag")!.classificationID,
    "consolidated",
  );
  const undo = await t.undo(op.id);
  await t.execute(undo.id);
  assert.equal(tagKey(f.native()), tagKey(before));
});
test("7D consolidation preview saves derived provenance and uses Phase 6B without applying tags", async () => {
  const f = files(),
    storage = nativeBatchStorage("/temporary", f),
    a = batch("a"),
    b = batch("b", ["geo.france"]);
  await storage.save(a);
  await storage.save(b);
  const service = new ComparisonService(storage, () => engine),
    c = await service.load("a", "b"),
    native = tagFixture();
  const before = tagKey(native.native());
  const prepared = await service.prepare(
    c,
    "merge",
    new Set(["1:KEY0"]),
    native.manager,
    async () => {},
    "test",
    () => false,
  );
  assert.equal(tagKey(native.native()), before);
  assert.ok(prepared.operation.verified);
  assert.ok(
    prepared.derived.entries[0]!.history!.consolidation!.terms[
      "geo.bavaria"
    ]!.includes("a"),
  );
  assert.equal(
    (await storage.load!("a"))!.entries[0]!.proposal!.model,
    "model-a",
  );
  await native.manager.execute(prepared.operation.id);
  assert.ok(
    native.native().some((t) => t.tag === engine.get("geo.bavaria")!.label),
  );
  const undo = await native.manager.undo(prepared.operation.id);
  await native.manager.execute(undo.id);
  assert.equal(tagKey(native.native()), before);
});
test("7D source changes after comparison or after preview block unsafe removal", async () => {
  const f = files(),
    storage = nativeBatchStorage("/temporary", f),
    a = batch("a"),
    b = batch("b");
  await storage.save(a);
  await storage.save(b);
  const service = new ComparisonService(storage, () => engine),
    c = await service.load("a", "b"),
    native = tagFixture();
  await assert.rejects(
    service.prepare(
      c,
      "shared",
      new Set(["1:KEY0"]),
      native.manager,
      async () => {
        throw new Error("source changed");
      },
      "test",
      () => false,
    ),
    /No current publications/,
  );
  b.entries[0]!.review!.acceptedTermIds = [];
  await storage.save(b);
  await assert.rejects(
    service.prepare(
      c,
      "shared",
      new Set(["1:KEY0"]),
      native.manager,
      async () => {},
      "test",
      () => false,
    ),
    /changed/,
  );
});
test("7D interrupted alternative-model queue resumes only pending rows and preserves completed work", async () => {
  const f = files(),
    storage = nativeBatchStorage("/temporary", f),
    b = batch("a", ["geo.bavaria"], profile("other", "other-model"), 2);
  b.alternativeModel = true;
  b.finished = false;
  b.queue = {
    version: 1,
    state: "running",
    snapshot: {
      inference: profile("other", "other-model"),
      embedding: { ...semanticDefaults },
      admission: readAdmissionLimits({ get: () => undefined }),
      vocabulary: engine.identity,
      revision: CLASSIFICATION_REVISION,
      diagnostics: false,
    },
  };
  b.entries[1]!.status = "Processing";
  delete b.entries[1]!.proposal;
  await storage.save(b);
  const restarted = nativeBatchStorage("/temporary", f);
  await restarted.recover!();
  const restored = (await restarted.load!("a"))!;
  assert.equal(restored.queue!.state, "interrupted");
  assert.equal(restored.alternativeModel, true);
  const processed: number[] = [];
  await new BatchQueue(
    restored,
    (e) => restarted.save(restored, e),
    () => {},
  ).execute(async (e) => {
    processed.push(e.id);
    e.proposal = proposal();
  });
  assert.deepEqual(processed, [2]);
  assert.equal(restored.entries[0]!.proposal!.model, "other-model");
});
test("7D alternative resume resolves the saved job profile without changing the global connection", async () => {
  const preferences = prefs(),
    a = profile(),
    b = profile("b", "model-b");
  writeProfiles(preferences, { version: 1, activeId: "a", profiles: [a, b] });
  const job = batch("b", [], b);
  job.alternativeModel = true;
  job.queue = {
    version: 1,
    state: "interrupted",
    snapshot: {
      inference: b,
      embedding: { ...semanticDefaults },
      admission: readAdmissionLimits(preferences),
      vocabulary: engine.identity,
      revision: CLASSIFICATION_REVISION,
      diagnostics: false,
    },
  };
  let used = "";
  const commands = new Phase4Commands(
    { Prefs: preferences, ItemTypes: { getName: () => "book" } },
    { alert: () => {} },
    {} as never,
  );
  const internal = commands as unknown as {
    executeBatch: (
      p: Window,
      b: Batch,
      e: unknown,
      s: ConnectionProfile,
    ) => Promise<void>;
    resumeBatch: (
      p: Window,
      b: Batch,
      e: unknown,
      retry: boolean,
    ) => Promise<void>;
  };
  internal.executeBatch = async (_p, _b, _e, s) => {
    used = s.id;
  };
  await internal.resumeBatch({} as Window, job, engine, false);
  assert.equal(used, "b");
  assert.equal(readProfiles(preferences).activeId, "a");
});
test("7D 5000-publication comparison scales by assignments with paginated lazy UI and zero inference", async (t) => {
  const a = batch("a", [], profile()),
    b = batch("b", [], profile("b", "b"));
  const baseA = project(a, a.entries[0]!),
    baseB = project(b, b.entries[0]!),
    terms = engine.vocabulary.terms.slice(0, 90).map((t) => t.id),
    aa = new Map(),
    bb = new Map();
  for (let i = 0; i < 5000; i++) {
    const publication = {
      ...baseA.publication,
      id: i,
      key: `SCALE${i}`,
      title: `Publication ${i}`,
    };
    aa.set(`1:SCALE${i}`, { ...baseA, publication, terms: terms.slice(0, 80) });
    bb.set(`1:SCALE${i}`, {
      ...baseB,
      publication,
      terms: terms.slice(10, 90),
    });
  }
  const before = process.memoryUsage().heapUsed,
    start = performance.now();
  const c = comparison("a", "b", aa, bb, engine);
  const elapsed = performance.now() - start,
    heap = process.memoryUsage().heapUsed - before;
  assert.equal(c.summary.compared, 5000);
  assert.equal(c.summary.shared, 350000);
  assert.equal(c.summary.originalOnly, 50000);
  assert.equal(c.summary.alternativeOnly, 50000);
  assert.equal(c.summary.combined, 450000);
  const fixture = ui();
  let loads = 0,
    previews = 0;
  await renderComparisonPanel(
    fixture.root as unknown as HTMLElement,
    {
      summaries: async () => [historySummary(a), historySummary(b)],
      saved: async () => [],
      load: async () => {
        loads++;
        return c;
      },
      save: async () => {},
      delete: async () => {},
      preview: async () => {
        previews++;
      },
      export: async () => {},
    },
    { original: "a" },
  );
  fixture.root
    .all()
    .find(
      (n) => n.attributes["aria-label"] === "Alternative result or batch",
    )!.value = "b";
  button(fixture.root, "Compare saved results").fire("click");
  await settle();
  assert.equal(loads, 1);
  assert.equal(previews, 0);
  assert.equal(
    fixture.root.all().filter((n) => n.tagName === "details").length,
    50,
  );
  assert.ok(fixture.root.all().length < 1000);
  button(fixture.root, "Preview actual Zotero tag changes…").fire("click");
  await settle();
  assert.equal(previews, 0);
  assert.ok(fixture.root.textContent.includes("Explicitly choose"));
  button(fixture.root, "Next comparisons").fire("click");
  await settle();
  assert.equal(loads, 1);
  t.diagnostic(
    JSON.stringify({
      publications: 5000,
      assignments: 450000,
      elapsedMs: elapsed,
      netHeapBytes: heap,
      renderedPublications: 50,
    }),
  );
});
test("7D Classification Manager comparison stays mounted during background refresh and never controls an active queue", async (t) => {
  const fixture = ui(),
    a = batch("a"),
    b = batch("b"),
    manager = new ClassificationManager({
      rootURI: "chrome://test/",
      comparisons: {
        summaries: async () => [historySummary(a), historySummary(b)],
        saved: async () => [],
        load: async () => comparison("a", "b", map(a), map(b), engine),
        save: async () => {},
        delete: async () => {},
        preview: async () => {},
        export: async () => {},
      },
    });
  t.after(() => manager.close());
  await manager.compare(fixture.parent, "a");
  assert.ok(
    fixture.root.textContent.includes("Batch Classification Comparison"),
  );
  manager.refresh();
  await settle();
  assert.ok(
    fixture.root.textContent.includes("Batch Classification Comparison"),
  );
});
test("7D alternate inference profiles share the existing document cache object", async () => {
  const documents = {
    read: async () => undefined,
    write: async () => {},
    limitBytes: () => 1024 * 1024,
  };
  const host = {
    Prefs: { get: () => undefined },
    HistoryAutoTaggerSemantic: {
      cache: { read: async () => undefined, write: async () => {} },
      documents,
      vocabulary: async () => engine,
    },
  };
  const before = host.HistoryAutoTaggerSemantic.documents;
  // Constructing alternative retrieval services is local and does not touch caches.
  nativeSemanticRetrieval(host, { ...semanticDefaults, enabled: true });
  nativeSemanticRetrieval(host, { ...semanticDefaults, enabled: true });
  assert.equal(host.HistoryAutoTaggerSemantic.documents, before);
  assert.equal(new Cancellation().stopped, false);
});

test("7D native alternative batch preflight defaults to reuse and executes no inference for compatible results", async () => {
  const { publicationMetadata } = await import("../src/zotero/metadata.ts");
  const { metadataFingerprint } = await import("../src/history/records.ts");
  const { sourceSnapshot } = await import("../src/history/batch-selection.ts");
  const preferences = prefs(),
    a = profile(),
    b = profile("b", "model-b"),
    f = files(),
    storage = nativeBatchStorage("/temporary", f);
  writeProfiles(preferences, { version: 1, activeId: "a", profiles: [a, b] });
  const item = {
    id: 1,
    libraryID: 1,
    key: "KEY0",
    itemTypeID: 1,
    getDisplayTitle: () => "Publication 0",
    getField: (key: string) => (key === "title" ? "Publication 0" : ""),
    getCreatorsJSON: () => [],
    isRegularItem: () => true,
  };
  const host = {
    Prefs: preferences,
    ItemTypes: { getName: () => "book" },
    HistoryAutoTaggerBatches: { ...storage, export: async () => {} },
    Items: { get: () => item },
  };
  const saved = batch("b", ["geo.bavaria"], b);
  saved.entries[0]!.history = {
    ...saved.entries[0]!.history,
    metadataFingerprint: metadataFingerprint(
      await publicationMetadata(item, host),
    ),
    configurationFingerprint: historyConfiguration(host, engine.identity, b),
    sourceSnapshot: sourceSnapshot([]),
  };
  await storage.save(saved);
  const fixture = ui(),
    events = new EventTarget();
  Object.assign(fixture.parent, {
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
  });
  let inference = 0,
    viewed: Batch | undefined;
  const alerts: string[] = [];
  const commands = new Phase4Commands(
    host,
    {
      alert: (_p, _t, text) => {
        alerts.push(text);
      },
    },
    {
      inspectSources: async () => [],
      extract: async () => {
        throw new Error("No extraction allowed");
      },
    } as never,
  );
  commands.configureReview("chrome://test/", "test");
  const internal = commands as unknown as {
    classifyBatch: (
      p: Window,
      items: unknown[],
      engine: unknown,
      rejected: unknown[],
      profile: ConnectionProfile,
    ) => Promise<void>;
    batchWindow: (p: Window, b: Batch) => Promise<unknown>;
    executeBatch: () => Promise<void>;
  };
  internal.batchWindow = async (_p, b) => {
    viewed = b;
    return { refresh: () => {} };
  };
  internal.executeBatch = async () => {
    inference++;
  };
  const running = internal.classifyBatch(fixture.parent, [item], engine, [], b);
  for (let i = 0; i < 20 && !button(fixture.root, "Run selected mode"); i++)
    await settle();
  const run = button(fixture.root, "Run selected mode");
  assert.ok(run);
  for (let i = 0; i < 20 && run.disabled; i++) await settle();
  assert.ok(fixture.root.textContent.includes("Previously classified all"));
  assert.ok(fixture.root.textContent.includes("0 to process"));
  run.fire("click");
  await running;
  assert.deepEqual(alerts, []);
  assert.equal(inference, 0);
  assert.equal(viewed!.entries[0]!.status, "Skipped unchanged");
  assert.equal(viewed!.entries[0]!.previousClassification!.jobID, "b");
  assert.equal(readProfiles(preferences).activeId, "a");
});

test("7D native alternative batch captures chosen connection/settings without changing the active profile", async () => {
  const preferences = prefs(),
    a = profile(),
    b = profile("b", "model-b"),
    f = files(),
    storage = nativeBatchStorage("/temporary", f);
  writeProfiles(preferences, { version: 1, activeId: "a", profiles: [a, b] });
  const item = {
    id: 1,
    libraryID: 1,
    key: "KEY0",
    itemTypeID: 1,
    getDisplayTitle: () => "Publication 0",
    getField: (key: string) => (key === "title" ? "Publication 0" : ""),
    getCreatorsJSON: () => [],
    isRegularItem: () => true,
  };
  const fixture = ui(),
    events = new EventTarget();
  Object.assign(fixture.parent, {
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
  });
  const host = {
    Prefs: preferences,
    ItemTypes: { getName: () => "book" },
    HistoryAutoTaggerBatches: { ...storage, export: async () => {} },
    Items: { get: () => item },
  };
  let captured: Batch | undefined, used: ConnectionProfile | undefined;
  const alerts: string[] = [];
  const commands = new Phase4Commands(
    host,
    {
      alert: (_p, _t, text) => {
        alerts.push(text);
      },
    },
    { inspectSources: async () => [] } as never,
  );
  commands.configureReview("chrome://test/", "test");
  const internal = commands as unknown as {
    classifyBatch: (
      p: Window,
      items: unknown[],
      engine: unknown,
      rejected: unknown[],
      profile: ConnectionProfile,
    ) => Promise<void>;
    executeBatch: (
      p: Window,
      b: Batch,
      e: unknown,
      s: ConnectionProfile,
    ) => Promise<void>;
  };
  internal.executeBatch = async (_p, b, _e, s) => {
    captured = b;
    used = s;
  };
  const running = internal.classifyBatch(fixture.parent, [item], engine, [], b);
  for (let i = 0; i < 20 && !button(fixture.root, "Run selected mode"); i++)
    await settle();
  const run = button(fixture.root, "Run selected mode");
  for (let i = 0; i < 20 && run.disabled; i++) await settle();
  run.fire("click");
  await running;
  assert.deepEqual(alerts, []);
  assert.equal(used!.modelIdentifier, "model-b");
  assert.equal(captured!.queue!.snapshot.inference.id, "b");
  assert.equal(captured!.entries[0]!.history!.modelIdentity!.profileID, "b");
  assert.equal(
    captured!.entries[0]!.history!.configurationFingerprint,
    historyConfiguration(host, engine.identity, b),
  );
  assert.equal(readProfiles(preferences).activeId, "a");
});

test("7D actual compatible document and vocabulary embeddings survive an inference-profile change with zero network requests", async () => {
  const { EmbeddingClient } = await import("../src/semantic/client.ts"),
    { SemanticService } = await import("../src/semantic/service.ts"),
    { makePassages } = await import("../src/classification/evidence.ts"),
    { metadata, document } = await import("./fixtures/multidimensional.ts"),
    { nativeDocumentCache, nativeEmbeddingCache } = await import(
      "../src/zotero/semantic.ts"
    );
  const f = files(),
    preferences = prefs(),
    a = profile(),
    b = profile("b", "model-b");
  writeProfiles(preferences, { version: 1, activeId: "a", profiles: [a, b] });
  const config = { ...semanticDefaults, enabled: true },
    vocabulary = nativeEmbeddingCache("/temporary", f),
    documents = nativeDocumentCache("/temporary", f),
    passages = makePassages(metadata, document);
  let requests = 0;
  const warm = await new SemanticService(
    new EmbeddingClient(config, async (_m, _u, body) => {
      requests++;
      const inputs = (body as { input: string[] }).input;
      return {
        status: 200,
        body: {
          model: "embedding-response",
          data: inputs.map((text, index) => ({
            index,
            embedding: [text.length + 1, 1, 2],
          })),
        },
      };
    }),
    vocabulary,
    documents,
  ).prepare(engine, passages, new Cancellation());
  assert.equal(warm.diagnostics.status, "success");
  const before = requests;
  writeProfiles(preferences, { version: 1, activeId: "b", profiles: [a, b] });
  const hit = await nativeSemanticRetrieval(
    {
      Prefs: preferences,
      HistoryAutoTaggerSemantic: {
        cache: vocabulary,
        documents,
        vocabulary: async () => engine,
      },
    },
    config,
  ).prepare(engine, passages, new Cancellation());
  assert.equal(requests, before);
  assert.equal(hit.diagnostics.requests, 0);
  assert.equal(hit.diagnostics.documentCache!.embedded, 0);
  assert.ok(hit.diagnostics.documentCache!.reused > 0);
  assert.deepEqual(hit.matches, warm.matches);
});

test("7D observes only public model identity fields without retaining raw responses or claiming hidden revisions", async () => {
  const { observeModel } = await import("../src/comparison/identity.ts");
  const id = modelIdentity(profile());
  observeModel(id, {
    model: "actual-response-alias",
    system_fingerprint: "backend-17",
    model_revision: "reported-rev-3",
    choices: [{ message: { content: "RAW RESPONSE" } }],
    token: "SECRET",
  });
  assert.equal(id.revision, "reported-rev-3");
  assert.deepEqual(id.responseModels, ["actual-response-alias"]);
  assert.deepEqual(id.backendFingerprints, ["backend-17"]);
  assert.ok(!JSON.stringify(id).includes("RAW RESPONSE"));
  assert.ok(!JSON.stringify(id).includes("SECRET"));
});

test("7D alternative failed-result retries fork a new job and preserve the earlier result", async () => {
  const f = files(),
    storage = nativeBatchStorage("/temporary", f),
    preferences = prefs(),
    a = profile(),
    b = profile("b", "model-b");
  writeProfiles(preferences, { version: 1, activeId: "a", profiles: [a, b] });
  const job = batch("b", ["geo.france"], b, 2);
  job.alternativeModel = true;
  job.entries[1]!.status = "Incomplete";
  job.queue = {
    version: 1,
    state: "completed_with_failures",
    snapshot: {
      inference: b,
      embedding: { ...semanticDefaults },
      admission: readAdmissionLimits(preferences),
      vocabulary: engine.identity,
      revision: CLASSIFICATION_REVISION,
      diagnostics: false,
    },
  };
  await storage.save(job);
  const commands = new Phase4Commands(
    {
      Prefs: preferences,
      ItemTypes: { getName: () => "book" },
      HistoryAutoTaggerBatches: { ...storage, export: async () => {} },
    },
    { alert: () => {} },
    {} as never,
  );
  let retry: Batch | undefined;
  const internal = commands as unknown as {
    resumeBatch: (
      p: Window,
      b: Batch,
      e: unknown,
      retry: boolean,
    ) => Promise<void>;
    executeBatch: (p: Window, b: Batch) => Promise<void>;
  };
  internal.executeBatch = async (_p, b) => {
    retry = b;
  };
  await internal.resumeBatch({} as Window, job, engine, true);
  assert.notEqual(retry!.id, job.id);
  assert.equal(retry!.entries.length, 1);
  assert.equal(retry!.entries[0]!.status, "Queued");
  const original = (await storage.load!(job.id))!;
  assert.equal(original.entries[1]!.status, "Incomplete");
  assert.ok(original.entries[1]!.proposal);
  assert.equal(original.entries[0]!.status, "Completed");
});

test("7D alternative jobs retain earlier results even at a one-job retention limit", async () => {
  const f = files(),
    preferences = prefs();
  preferences.set("extensions.history-zotero-auto-tagger.historyLimit", 1);
  const storage = nativeBatchStorage("/temporary", f, preferences),
    a = batch("a"),
    b = batch("b");
  await storage.save(a);
  b.alternativeModel = true;
  b.preservedSources = ["a"];
  await storage.save(b);
  assert.ok(await storage.load!("a"));
  assert.ok(await storage.load!("b"));
  await assert.rejects(storage.delete!("a"), /alternative jobs/);
  await storage.delete!("b");
  await storage.delete!("a");
});

test("7D consolidation can be repeated with additional models while retaining result lineage", async () => {
  const f = files(),
    storage = nativeBatchStorage("/temporary", f),
    a = batch("a"),
    b = batch("b", ["geo.france"]),
    third = batch(
      "third",
      ["geo.bavaria", "geo.france"],
      profile("third", "model-third"),
    );
  await storage.save(a);
  await storage.save(b);
  await storage.save(third);
  const service = new ComparisonService(storage, () => engine),
    native = tagFixture(),
    first = await service.prepare(
      await service.load("a", "b"),
      "merge",
      new Set(["1:KEY0"]),
      native.manager,
      async () => {},
      "test",
      () => false,
    );
  const next = await service.prepare(
    await service.load(first.derived.id, "third"),
    "merge",
    new Set(["1:KEY0"]),
    native.manager,
    async () => {},
    "test",
    () => false,
  );
  assert.ok(
    next.derived.entries[0]!.history!.consolidation!.sourceResults!.includes(
      "a",
    ),
  );
  assert.ok(next.reference.sources!.includes("b"));
  assert.ok(next.reference.sources!.includes(first.derived.id));
  assert.ok(
    (await storage.load!(first.derived.id))!.entries[0]!.review!.acceptedTermIds
      .length,
  );
  assert.ok(await storage.load!("a"));
  assert.ok(await storage.load!("b"));
  assert.equal(
    (await storage.load!("third"))!.entries[0]!.proposal!.model,
    "model-third",
  );
});

test("7D saved intersection preserves inherited origins and can be reopened for accepted-set application", async () => {
  const f = files(),
    storage = nativeBatchStorage("/temporary", f);
  await storage.save(batch("a"));
  await storage.save(batch("b", ["geo.france"]));
  const service = new ComparisonService(storage, () => engine),
    native = tagFixture();
  const prepared = await service.prepare(
      await service.load("a", "b"),
      "shared",
      new Set(["1:KEY0"]),
      native.manager,
      async () => {},
      "test",
      () => false,
    ),
    e = prepared.derived.entries[0]!;
  assert.ok(e.history!.consolidation!.inherited.length);
  for (const id of e.history!.consolidation!.inherited)
    assert.equal(
      e.proposal!.result.terms.find((t) => t.termId === id)!.status,
      "inherited",
    );
  const review = new ClassificationReview(engine, e.proposal!.result, []);
  for (const d of e.review!.decisions)
    review.decide(e.review!.publication, [d.termId], d.decision);
  assert.deepEqual(
    new Set(review.reviewed().acceptedTermIds),
    new Set(e.review!.acceptedTermIds),
  );
});

test("7D comparison persistence uses atomic files in temporary storage across adapter restarts", async (t) => {
  const { mkdtemp, readFile, writeFile, rename, access, rm } = await import(
      "node:fs/promises"
    ),
    { tmpdir } = await import("node:os"),
    { join } = await import("node:path");
  const dir = await mkdtemp(join(tmpdir(), "autotagger-7d-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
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
    writeJSON: async (p: string, v: unknown, o: { tmpPath: string }) => {
      assert.equal(o.tmpPath, p + ".tmp");
      writes++;
      await writeFile(o.tmpPath, JSON.stringify(v));
      await rename(o.tmpPath, p);
    },
  };
  const storage = nativeBatchStorage(dir, files);
  await storage.save(batch("a"));
  await storage.save(batch("b"));
  const s = new ComparisonService(storage, () => engine),
    c = await s.load("a", "b");
  await s.save(c);
  const count = writes;
  const restarted = new ComparisonService(
    nativeBatchStorage(dir, files),
    () => engine,
  );
  assert.equal((await restarted.load("a", "b")).fingerprint, c.fingerprint);
  assert.equal(writes, count);
  assert.equal((await restarted.storage.comparisons!.list()).length, 1);
});

test("7D saved comparison reopening exposes changed review state without inference or automatic consolidation", async () => {
  const a = batch("a"),
    b = batch("b"),
    c = comparison("a", "b", map(a), map(b), engine),
    fixture = ui();
  let previews = 0;
  const saved = {
    version: 1 as const,
    id: "comparison-test",
    createdAt: "2026",
    original: "a",
    alternative: "b",
    fingerprint: "old-fingerprint",
  };
  await renderComparisonPanel(fixture.root as unknown as HTMLElement, {
    summaries: async () => [historySummary(a), historySummary(b)],
    saved: async () => [saved],
    load: async () => c,
    save: async () => {},
    delete: async () => {},
    preview: async () => {
      previews++;
    },
    export: async () => {},
  });
  fixture.root
    .all()
    .find((n) => n.attributes["aria-label"] === "Saved comparisons")!.value =
    saved.id;
  button(fixture.root, "Reopen saved comparison").fire("click");
  await settle();
  assert.ok(fixture.root.textContent.includes("read-only inspection"));
  const choice = fixture.root
    .all()
    .find((n) => n.attributes["aria-label"] === "Consolidation strategy")!;
  choice.value = "merge";
  choice.fire("change");
  button(fixture.root, "Preview actual Zotero tag changes…").fire("click");
  await settle();
  assert.equal(previews, 0);
});

test("7D consolidation excludes incompatible publications while preserving their existing results", async () => {
  const f = files(),
    storage = nativeBatchStorage("/temporary", f),
    a = batch("a", ["geo.bavaria"], profile(), 2),
    b = batch("b", ["geo.france"], profile("b", "model-b"), 2);
  b.entries[1]!.status = "Failed";
  await storage.save(a);
  await storage.save(b);
  const s = new ComparisonService(storage, () => engine),
    native = tagFixture(),
    p = await s.prepare(
      await s.load("a", "b"),
      "alternative",
      new Set(["1:KEY0", "1:KEY1"]),
      native.manager,
      async () => {},
      "test",
      () => false,
    );
  assert.equal(p.exclusions.length, 1);
  assert.equal(p.operation.targets.length, 1);
  assert.equal((await storage.load!("a"))!.entries[1]!.status, "Completed");
  assert.ok((await storage.load!("b"))!.entries[1]!.proposal);
});

test("7D saved comparisons can inspect completed results in an inactive interrupted job", async () => {
  const f = files(),
    storage = nativeBatchStorage("/temporary", f),
    a = batch("a"),
    b = batch("b");
  b.finished = false;
  b.queue = {
    version: 1,
    state: "interrupted",
    snapshot: {
      inference: profile("b", "model-b"),
      embedding: { ...semanticDefaults },
      admission: readAdmissionLimits({ get: () => undefined }),
      vocabulary: engine.identity,
      revision: CLASSIFICATION_REVISION,
      diagnostics: false,
    },
  };
  await storage.save(a);
  await storage.save(b);
  const service = new ComparisonService(storage, () => engine),
    c = await service.load("a", "b");
  assert.equal(c.summary.compared, 1);
  await service.save(c);
  assert.equal((await storage.load!("b"))!.queue!.state, "interrupted");
});

test("7D Phase 7C exposes saved comparison measures by library without reading diagnostic records", async () => {
  const { nativeStatisticsSource } = await import(
      "../src/zotero/statistics-source.ts"
    ),
    f = files(),
    storage = nativeBatchStorage("/temporary", f);
  await storage.save(batch("a"));
  await storage.save(batch("b", ["geo.france"]));
  const service = new ComparisonService(storage, () => engine);
  await service.save(await service.load("a", "b"));
  const source = nativeStatisticsSource(
      {} as never,
      storage,
      undefined,
      async () => [],
      () => undefined,
      () => false,
    ),
    rows = await source.comparisons!({
      libraryID: 1,
      libraryName: "Synthetic",
    });
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.summary.compared, 1);
  assert.equal(
    (await source.comparisons!({ libraryID: 2, libraryName: "Other" })).length,
    0,
  );
  assert.equal(
    (
      await source.comparisons!({
        libraryID: 1,
        libraryName: "Synthetic",
        collectionID: 1,
      })
    ).length,
    0,
  );
  assert.ok(f.reads.every((p) => !p.includes("diagnostics")));
});

test("7D retrying an original job referenced by an alternative forks rather than changing the source result", async () => {
  const f = files(),
    storage = nativeBatchStorage("/temporary", f),
    preferences = prefs(),
    p = profile();
  writeProfiles(preferences, { version: 1, activeId: p.id, profiles: [p] });
  const original = batch("a", ["geo.bavaria"], p);
  original.entries[0]!.status = "Incomplete";
  original.queue = {
    version: 1,
    state: "completed_with_failures",
    snapshot: {
      inference: p,
      embedding: { ...semanticDefaults },
      admission: readAdmissionLimits(preferences),
      vocabulary: engine.identity,
      revision: CLASSIFICATION_REVISION,
      diagnostics: false,
    },
  };
  await storage.save(original);
  const alternative = batch("b");
  alternative.preservedSources = ["a"];
  await storage.save(alternative);
  const commands = new Phase4Commands(
    {
      Prefs: preferences,
      ItemTypes: { getName: () => "book" },
      HistoryAutoTaggerBatches: { ...storage, export: async () => {} },
    },
    { alert: () => {} },
    {} as never,
  );
  let retry: Batch | undefined;
  const internal = commands as unknown as {
    resumeBatch: (
      p: Window,
      b: Batch,
      e: unknown,
      retry: boolean,
    ) => Promise<void>;
    executeBatch: (p: Window, b: Batch) => Promise<void>;
  };
  internal.executeBatch = async (_p, b) => {
    retry = b;
  };
  await internal.resumeBatch({} as Window, original, engine, true);
  assert.notEqual(retry!.id, "a");
  assert.equal((await storage.load!("a"))!.entries[0]!.status, "Incomplete");
  assert.ok((await storage.load!("a"))!.entries[0]!.proposal);
});
