import assert from "node:assert/strict";
import { test } from "node:test";
import {
  assessFreshness,
  sourceSnapshot,
  recordedSources,
  selectPublications,
  preflightCounts,
  inspectSelection,
  latestClassifications,
  selectionEntries,
  readSelectionOptions,
  BATCH_MODE_KEY,
  CLASSIFICATION_REVISION,
  type SelectionOptions,
  type PreflightRow,
  type PreviousClassification,
} from "../src/history/batch-selection.ts";
import {
  historySummary,
  metadataFingerprint,
  compactBatch,
} from "../src/history/records.ts";
import { historyConfiguration } from "../src/zotero/history-context.ts";
import { nativeBatchStorage } from "../src/zotero/batch-storage.ts";
import { BatchQueue, type Batch } from "../src/batch.ts";
import { batchMetrics, markdownReport } from "../src/batch-reports.ts";
import { HistoryStatusIndex } from "../src/zotero/history-column.ts";
import { engine, metadata, proposal } from "./fixtures/batch.ts";
import { writeProfiles, newProfile } from "../src/llm/profiles.ts";
import { DOCUMENT_CACHE_LIMIT_KEY } from "../src/semantic/cache-management.ts";
import {
  semanticDefaults,
  writeSemanticSettings,
} from "../src/semantic/settings.ts";
import { DocumentExtraction } from "../src/document/extraction.ts";
import {
  ZoteroAttachmentSource,
  type NativeItem,
} from "../src/zotero/pdf-source.ts";
import type { AttachmentCandidate } from "../src/pdf/extraction.ts";

const attachment = (
  extra: Partial<AttachmentCandidate> = {},
): AttachmentCandidate => ({
  id: 2,
  libraryID: 1,
  key: "ATTACH",
  title: "Primary text",
  format: "pdf",
  availability: "available",
  sizeBytes: 1000,
  modifiedAt: 100,
  dateModified: "date",
  filename: "text.pdf",
  ...extra,
});
const source = recordedSources(["ATTACH"]);
const identity = {
  id: 1,
  libraryID: 1,
  key: "PUB",
  title: "Synthetic publication",
};
const previous = (
  extra: Partial<PreviousClassification["entry"]> = {},
): PreviousClassification => ({
  jobID: "old-job",
  timestamp: "2026-01-01",
  entry: {
    ...identity,
    status: "Completed",
    approved: 2,
    applied: 2,
    metadataFingerprint: "meta",
    sourceSnapshot: source,
    configurationFingerprint: "cfg",
    classificationRevision: CLASSIFICATION_REVISION,
    ...extra,
  },
});
const current = {
  metadataFingerprint: "meta",
  source: sourceSnapshot([attachment()]),
  configurationFingerprint: "cfg",
  revision: CLASSIFICATION_REVISION,
};
const options = (
  mode: SelectionOptions["mode"],
  extra: Partial<SelectionOptions> = {},
): SelectionOptions => ({
  mode,
  includeConfiguration: true,
  includeReview: false,
  force: false,
  ...extra,
});
function rows(): PreflightRow[] {
  return [
    assessFreshness({ ...identity, key: "new" }, undefined, current),
    assessFreshness({ ...identity, key: "same" }, previous(), current),
    assessFreshness({ ...identity, key: "source" }, previous(), {
      ...current,
      metadataFingerprint: "changed",
    }),
    assessFreshness({ ...identity, key: "config" }, previous(), {
      ...current,
      configurationFingerprint: "changed",
    }),
    assessFreshness(
      { ...identity, key: "failed" },
      previous({ status: "Failed" }),
      current,
    ),
    assessFreshness(
      { ...identity, key: "incomplete" },
      previous({ status: "Incomplete" }),
      current,
    ),
    assessFreshness(
      { ...identity, key: "review" },
      previous({ status: "Completed with unresolved issues" }),
      current,
    ),
    assessFreshness(
      { ...identity, key: "unknown" },
      previous({ sourceSnapshot: undefined }),
      current,
    ),
  ];
}
for (const [mode, expected] of [
  [
    "all",
    [
      "new",
      "same",
      "source",
      "config",
      "failed",
      "incomplete",
      "review",
      "unknown",
    ],
  ],
  [
    "new_changed",
    ["new", "source", "config", "failed", "incomplete", "unknown"],
  ],
  ["changed_only", ["source", "config", "unknown"]],
  ["retry", ["failed", "incomplete"]],
] as const)
  test(`${mode} processes only publications admitted by that mode`, () => {
    assert.deepEqual(
      selectPublications(rows(), options(mode))
        .filter((d) => d.process)
        .map((d) => d.row.key),
      expected,
    );
  });

test("scholarly uncertainty is distinct from processing failure and explicitly opt-in for retries", () => {
  const plan = selectPublications(
    rows(),
    options("retry", { includeReview: true }),
  );
  assert.deepEqual(
    plan.filter((d) => d.process).map((d) => d.row.key),
    ["failed", "incomplete", "review"],
  );
  assert.equal(preflightCounts(plan).failedIncomplete, 2);
  assert.equal(preflightCounts(plan).review, 1);
});

test("force overrides every filter but never expands or duplicates the original selection", () => {
  const selected = rows().filter((r) => ["same", "review"].includes(r.key));
  const plan = selectPublications(
    [...selected, selected[0]!],
    options("changed_only", { force: true }),
  );
  assert.deepEqual(
    plan.map((d) => d.row.key),
    ["same", "review"],
  );
  assert.ok(plan.every((d) => d.process && /force/iu.test(d.reason)));
});

test("configuration-only changes can be declined independently of source changes", () => {
  for (const mode of ["new_changed", "changed_only"] as const) {
    const decisions = selectPublications(
      rows(),
      options(mode, { includeConfiguration: false }),
    );
    assert.equal(decisions.find((d) => d.row.key === "config")!.process, false);
    assert.match(
      decisions.find((d) => d.row.key === "config")!.reason,
      /Configuration-only/,
    );
    assert.equal(decisions.find((d) => d.row.key === "source")!.process, true);
    assert.equal(decisions.find((d) => d.row.key === "unknown")!.process, true);
  }
});

test("only removing or replacing used attachments changes a full-text source", () => {
  for (const candidates of [
    [attachment(), attachment({ id: 3, key: "REVIEW", title: "Book review" })],
    [attachment({ sizeBytes: 2000, modifiedAt: 101 })],
    [
      attachment({
        title: "New title",
        filename: "renamed.pdf",
        dateModified: "changed",
      }),
    ],
    [attachment({ availability: "missing", sizeBytes: null })],
    [attachment()],
  ]) {
    assert.equal(
      assessFreshness(identity, previous(), {
        ...current,
        source: sourceSnapshot(candidates),
      }).freshness,
      "unchanged",
    );
  }
  for (const candidates of [[], [attachment({ key: "REPLACEMENT" })]]) {
    assert.equal(
      assessFreshness(identity, previous(), {
        ...current,
        source: sourceSnapshot(candidates),
      }).freshness,
      "source_changed",
    );
  }
  assert.equal(
    assessFreshness(identity, previous(), {
      ...current,
      metadataFingerprint: "different",
    }).sourceChanged,
    true,
  );
});

test("metadata-only freshness detects newly usable PDF or EPUB sources", () => {
  const old = previous({
    sourceSnapshot: recordedSources([], ["ALREADY_AVAILABLE"]),
  });
  for (const a of [
    attachment({ availability: "missing" }),
    attachment({ format: "unsupported" }),
    attachment({ key: "ALREADY_AVAILABLE", title: "Renamed" }),
  ]) {
    assert.equal(
      assessFreshness(identity, old, {
        ...current,
        source: sourceSnapshot([a]),
      }).freshness,
      "unchanged",
    );
  }
  for (const format of ["pdf", "epub"] as const) {
    assert.equal(
      assessFreshness(identity, old, {
        ...current,
        source: sourceSnapshot([attachment({ format })]),
      }).freshness,
      "source_changed",
    );
  }
});

test("unavailable history and unknown revisions are conservative rather than silent skips", async () => {
  for (const old of [
    previous({ classificationRevision: undefined }),
    previous({ metadataFingerprint: undefined }),
    previous({ sourceSnapshot: undefined }),
    previous({
      sourceSnapshot: { fingerprint: "old-inventory", complete: true },
    }),
    previous({ outdated: true }),
  ]) {
    const row = assessFreshness(identity, old, current);
    assert.equal(row.freshness, "unknown");
    assert.ok(selectPublications([row], options("changed_only"))[0]!.process);
  }
  const legacy = { ...historySummary(job()), legacy: true, entries: [] };
  const observed = await inspectSelection(
    [item()],
    [legacy],
    async () => ({}),
    () => {},
  );
  assert.equal(observed[0]!.freshness, "unknown");
  assert.ok(selectPublications(observed, options("new_changed"))[0]!.process);
  assert.equal(
    selectPublications(observed, options("retry"))[0]!.skipStatus,
    "Skipped outside mode",
  );
});

test("engine/instruction revisions trigger configuration freshness without release-number invalidation", () => {
  const changed = assessFreshness(identity, previous(), {
    ...current,
    revision: "future-engine-revision",
  });
  assert.equal(changed.configurationChanged, true);
  assert.equal(changed.sourceChanged, false);
  const old = previous();
  Object.assign(old, { pluginVersion: "cosmetic-release" });
  assert.equal(assessFreshness(identity, old, current).freshness, "unchanged");
});

test("configuration fingerprints ignore cache capacity, preferred mode and cosmetic names but track substantive settings and vocabulary", () => {
  const data = new Map<string, unknown>(),
    prefs = {
      get: (key: string) => data.get(key),
      set: (key: string, value: unknown) => {
        data.set(key, value);
      },
    };
  const profile = { ...newProfile("lm-studio"), modelIdentifier: "model-one" };
  const profiles = {
    version: 1 as const,
    activeId: profile.id,
    profiles: [profile],
  };
  writeProfiles(prefs, profiles);
  writeSemanticSettings(prefs, semanticDefaults);
  const host = { Prefs: prefs },
    original = historyConfiguration(host, "vocab-one");
  prefs.set(DOCUMENT_CACHE_LIMIT_KEY, 8192);
  prefs.set(BATCH_MODE_KEY, JSON.stringify({ mode: "retry" }));
  profile.connectionName = "Cosmetic rename";
  writeProfiles(prefs, profiles);
  assert.equal(historyConfiguration(host, "vocab-one"), original);
  assert.notEqual(historyConfiguration(host, "vocab-two"), original);
  profile.modelIdentifier = "model-two";
  writeProfiles(prefs, profiles);
  assert.notEqual(historyConfiguration(host, "vocab-one"), original);
});

function job(id = "old-job"): Batch {
  return {
    version: 1,
    id,
    pluginVersion: "test",
    timestamp: "2026-01-01T00:00:00Z",
    elapsedMs: 1,
    finished: true,
    rejected: [],
    entries: [
      {
        id: metadata.publication.id,
        libraryID: metadata.publication.libraryID,
        key: metadata.publication.key,
        title: metadata.title,
        status: "Completed",
        applied: 2,
        proposal: proposal(),
        metadata,
        history: {
          metadataFingerprint: metadataFingerprint(metadata),
          sourceSnapshot: source,
          classificationRevision: CLASSIFICATION_REVISION,
          configurationFingerprint: "cfg",
        },
      },
    ],
  };
}
function item(key = identity.key, libraryID = identity.libraryID) {
  return { ...identity, key, libraryID, getDisplayTitle: () => identity.title };
}
function files() {
  const data = new Map<string, unknown>();
  return {
    data,
    exists: async (p: string) => data.has(p),
    readJSON: async (p: string) => structuredClone(data.get(p)),
    writeJSON: async (p: string, value: unknown) => {
      data.set(p, structuredClone(value));
    },
  };
}

test("selection inspection is bounded and scoped to stable selected library/key identities without history detail reads", async () => {
  const selected = Array.from({ length: 1001 }, (_, i) => ({
    ...item(`KEY${i}`),
    id: i + 1,
  }));
  let active = 0,
    maximum = 0,
    observed = 0;
  const result = await inspectSelection(
    [...selected, selected[0]!],
    [historySummary(job())],
    async (publication) => {
      assert.ok(selected.includes(publication));
      active++;
      maximum = Math.max(maximum, active);
      await Promise.resolve();
      active--;
      observed++;
      return current;
    },
    () => {},
  );
  assert.equal(observed, 1001);
  assert.equal(result.length, 1001);
  assert.ok(maximum <= 8);
  assert.ok(result.every((r) => r.freshness === "new"));
  const otherLibrary = await inspectSelection(
    [item(metadata.publication.key, 9)],
    [historySummary(job())],
    async () => current,
    () => {},
  );
  assert.equal(otherLibrary[0]!.freshness, "new");
});

test("queue never calls extraction, embedding or inference for skipped rows and reports distinct skip reasons", async () => {
  const decisions = selectPublications(rows(), options("new_changed")),
    batch = job("new-job");
  batch.entries = selectionEntries(decisions);
  batch.finished = false;
  const called: string[] = [];
  await new BatchQueue(
    batch,
    async () => {},
    () => {},
  ).execute(async (entry) => {
    called.push(entry.key);
    entry.proposal = proposal();
  });
  assert.deepEqual(
    called,
    decisions.filter((d) => d.process).map((d) => d.row.key),
  );
  assert.equal(
    batch.entries.find((e) => e.key === "same")!.status,
    "Skipped unchanged",
  );
  const metrics = batchMetrics(batch, engine);
  assert.equal(metrics.skippedUnchanged, 2);
  assert.equal(metrics.processed, 6);
  assert.match(
    [...markdownReport(batch, engine)].join(""),
    /Skip reason: Completed unchanged/,
  );
  const none = job("none");
  none.entries = selectionEntries(
    selectPublications([rows()[1]!], options("changed_only")),
  );
  await new BatchQueue(
    none,
    async () => {},
    () => {},
  ).execute(async () => {
    throw new Error("Skipped rows must not run any processing.");
  });
  assert.equal(none.entries[0]!.status, "Skipped unchanged");
});

test("reclassification creates a distinct persisted result while previous reviews, applications and latest status survive skips", async () => {
  const f = files(),
    storage = nativeBatchStorage("/test", f),
    before = job();
  const { ClassificationReview } = await import("../src/review/state.ts");
  const reviewed = new ClassificationReview(
    engine,
    before.entries[0]!.proposal!.result,
    [],
  );
  reviewed.acceptAll(metadata.publication);
  before.entries[0]!.review = reviewed.reviewed();
  await storage.save(before);
  const original = JSON.stringify(await storage.load!(before.id));
  const next = job("new-job");
  next.timestamp = "2027-01-01";
  next.entries[0]!.applied = 0;
  await storage.save(next);
  assert.equal(JSON.stringify(await storage.load!(before.id)), original);
  assert.equal((await storage.load!(before.id))!.entries[0]!.applied, 2);
  assert.deepEqual(
    (await storage.load!(before.id))!.entries[0]!.review!.acceptedTermIds,
    reviewed.reviewed().acceptedTermIds,
  );
  const skipped = job("skip-job");
  skipped.timestamp = "2028-01-01";
  skipped.entries = [
    {
      ...next.entries[0]!,
      status: "Skipped unchanged",
      proposal: undefined,
      skipReason: "Unchanged",
      previousClassification: { jobID: next.id, status: "Completed" },
    },
  ];
  await storage.save(skipped);
  const summaries = await storage.summaries!();
  assert.equal(
    latestClassifications(summaries).get(
      `${metadata.publication.libraryID}:${metadata.publication.key}`,
    )!.jobID,
    next.id,
  );
  const index = new HistoryStatusIndex();
  index.replace(summaries);
  assert.equal(index.status(metadata.publication), "Classified");
  const restored = await nativeBatchStorage("/test", f).load!(skipped.id);
  assert.equal(restored!.entries[0]!.previousClassification!.jobID, next.id);
  assert.equal(restored!.entries[0]!.skipReason, "Unchanged");
});

test("preferred mode persists locally but force is never silently remembered", () => {
  const prefs = {
    get: () =>
      JSON.stringify({
        mode: "retry",
        includeReview: true,
        includeConfiguration: false,
        force: true,
      }),
  };
  assert.deepEqual(
    readSelectionOptions(prefs),
    options("retry", { includeReview: true, includeConfiguration: false }),
  );
  assert.equal(readSelectionOptions({ get: () => "invalid" }).mode, "all");
});

test("lightweight document inventory uses no text extraction and native stat stamps reach the source fingerprint", async () => {
  const parent = {
    ...item(),
    getAttachments: () => [2],
    isRegularItem: () => true,
  };
  const child: NativeItem = {
    ...item("ATTACH"),
    id: 2,
    parentID: parent.id,
    isRegularItem: () => false,
    isPDFAttachment: () => true,
    attachmentPath: "storage:text.pdf",
    getFilePathAsync: async () => "/file.pdf",
  };
  let extracted = 0,
    stats = 0;
  const sourceAdapter = new ZoteroAttachmentSource(
    { Items: { getAsync: async (id) => (id === 2 ? child : parent) } },
    {
      stat: async () => {
        stats++;
        return { type: "regular", size: 1000, lastModified: 123 };
      },
    },
    "pdf",
  );
  const extraction = new DocumentExtraction(
    {
      discoverAttachments: (p) => sourceAdapter.discoverAttachments(p),
      discover: async () => [],
      extract: async () => {
        extracted++;
        throw new Error("No text read");
      },
    },
    {
      discover: async () => [],
      resolveLocal: async () => {
        throw new Error("No EPUB open");
      },
    },
    () => {
      throw new Error("No EPUB open");
    },
  );
  const inventory = await extraction.inspectSources(identity);
  assert.equal(stats, 1);
  assert.equal(extracted, 0);
  assert.equal(inventory![0]!.modifiedAt, 123);
  assert.equal(sourceSnapshot(inventory!).complete, true);
  assert.equal(
    compactBatch(job()).entries[0]!.history!.sourceSnapshot!.fingerprint,
    source.fingerprint,
  );
});

async function skippedPreflight(count: number) {
  const { Phase4Commands } = await import("../src/zotero/phase4.ts");
  const { ReviewTestNode } = await import("./review-dom.ts");
  const { publicationMetadata } = await import("../src/zotero/metadata.ts");
  const data = new Map<string, unknown>(),
    prefs = {
      get: (key: string) => data.get(key),
      set: (key: string, value: unknown) => {
        data.set(key, value);
      },
    };
  const profile = {
    ...newProfile("lm-studio"),
    modelIdentifier: "offline-classifier",
    auth: "bearer" as const,
  };
  writeProfiles(prefs, {
    version: 1,
    activeId: profile.id,
    profiles: [profile],
  });
  writeSemanticSettings(prefs, { ...semanticDefaults, enabled: true });
  prefs.set(BATCH_MODE_KEY, JSON.stringify({ mode: "new_changed" }));
  const selected = Array.from({ length: count }, (_, i) => i + 1).map((id) => ({
    id,
    libraryID: 1,
    key: `PUB${id}`,
    itemTypeID: 1,
    isRegularItem: () => true,
    getDisplayTitle: () => `Publication ${id}`,
    dateModified: "original",
    getField: (field: string) => (field === "title" ? `Publication ${id}` : ""),
    getCreatorsJSON: () => [],
  }));
  const f = files(),
    storage = nativeBatchStorage("/mock-profile", f);
  let credentialReads = 0,
    extracted = 0,
    applications = 0,
    inspected = 0;
  const host = {
    Prefs: prefs,
    ItemTypes: { getName: () => "book" },
    HistoryAutoTaggerBatches: { ...storage, export: async () => {} },
    get HistoryAutoTaggerCredentials() {
      credentialReads++;
      throw new Error(
        "Credentials must not be accessed for skipped publications.",
      );
    },
    Items: { get: (id: number) => selected.find((i) => i.id === id) },
  };
  const configuration = historyConfiguration(host, engine.identity);
  const old = job();
  old.entries = await Promise.all(
    selected.map(async (i) => ({
      id: i.id,
      libraryID: i.libraryID,
      key: i.key,
      title: i.getDisplayTitle(),
      status: "Completed" as const,
      applied: 1,
      history: {
        metadataFingerprint: metadataFingerprint(
          await publicationMetadata(i, host),
        ),
        configurationFingerprint: configuration,
        sourceSnapshot: source,
        classificationRevision: CLASSIFICATION_REVISION,
      },
    })),
  );
  await storage.save(old);
  const roots: InstanceType<typeof ReviewTestNode>[] = [],
    windows: { close(): void }[] = [];
  const parentEvents = new EventTarget();
  const parent = {
    closed: false,
    addEventListener: parentEvents.addEventListener.bind(parentEvents),
    removeEventListener: parentEvents.removeEventListener.bind(parentEvents),
    openDialog: () => {
      const root = new ReviewTestNode("main"),
        events = new EventTarget();
      roots.push(root);
      const child = {
        closed: false,
        document: {
          title: "",
          getElementById: () => root,
          createElementNS: (_ns: string, tag: string) =>
            new ReviewTestNode(tag),
          createTextNode: (text: string) => {
            const n = new ReviewTestNode("text");
            n.textContent = text;
            return n;
          },
        },
        addEventListener: events.addEventListener.bind(events),
        close() {
          this.closed = true;
          events.dispatchEvent(new Event("unload"));
        },
      };
      windows.push(child);
      return child;
    },
  } as unknown as Window;
  const commands = new Phase4Commands(
    host as unknown as import("../src/zotero/phase4.ts").Phase4Host,
    {
      alert: (_p, _t, message) => {
        throw new Error(message);
      },
    },
    {
      inspectSources: async () => {
        inspected++;
        return [attachment()];
      },
      extract: async () => {
        extracted++;
        throw new Error("Unexpected extraction");
      },
    } as unknown as DocumentExtraction,
    async () => {
      applications++;
      throw new Error("Unexpected application");
    },
  );
  commands.configureReview("chrome://fixture/", "test");
  try {
    const running = commands.classify(parent, selected, engine);
    let button: InstanceType<typeof ReviewTestNode> | undefined;
    for (let i = 0; i < 100; i++) {
      button = roots[0]
        ?.all()
        .find(
          (n) =>
            n.tagName === "button" &&
            n.textContent === "Run selected mode" &&
            !n.disabled,
        );
      if (button) break;
      await new Promise((r) => setTimeout(r, 5));
    }
    assert.ok(button);
    assert.ok(
      roots[0]!.textContent.includes(`0 to process · ${count} to skip`),
    );
    button.fire("click");
    await running;
    assert.equal(credentialReads, 0);
    assert.equal(extracted, 0);
    assert.equal(applications, 0);
    assert.equal(inspected, count);
    const summaries = await storage.summaries!();
    assert.equal(summaries.length, 2);
    const skipped = summaries.find((j) => j.id !== old.id)!;
    assert.ok(skipped.entries.every((e) => e.status === "Skipped unchanged"));
    assert.ok(
      (await storage.load!(old.id))!.entries.every((e) => e.applied === 1),
    );
  } finally {
    commands.shutdown();
    windows.forEach((w) => w.close());
  }
}
for (const count of [1, 2])
  test(`${count}-item all-skipped native preflight completes without credentials, extraction, embeddings, inference or tag application`, () =>
    skippedPreflight(count));

test("selection cancellation stops bounded inspection and retains the prior preferred mode", async () => {
  const { Cancellation } = await import("../src/llm/client.ts");
  const cancel = new Cancellation();
  let started = 0;
  await assert.rejects(
    inspectSelection(
      Array.from({ length: 100 }, (_, i) => ({
        ...item(`ITEM${i}`),
        id: i + 1,
      })),
      [],
      async () => {
        if (++started === 3) cancel.cancel();
        await Promise.resolve();
        return current;
      },
      () => cancel.check(),
    ),
  );
  assert.ok(started <= 8);
  assert.equal(
    readSelectionOptions({ get: () => JSON.stringify({ mode: "retry" }) }).mode,
    "retry",
  );
});
