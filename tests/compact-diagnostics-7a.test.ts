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
import { engine, metadata, proposal } from "./fixtures/batch.ts";
import {
  captureCompactDiagnostics,
  readCompactDiagnostics,
} from "../src/classification/compact-diagnostics.ts";
import {
  compactReportSchema,
  matchesReportSchema,
} from "../src/classification/compact-schema.ts";
import {
  compactDiagnosticReport,
  diagnosticEntries,
  writeReportAtomically,
} from "../src/compact-report.ts";
import {
  createInventory,
  candidateCoverage,
  type CandidateRecord,
} from "../src/classification/adjudication.ts";
import { compactBatch } from "../src/history/records.ts";
import { nativeBatchStorage } from "../src/zotero/batch-storage.ts";
import { queueSnapshot } from "../src/persistent-queue.ts";
import { BatchQueue, type Batch, type BatchEntry } from "../src/batch.ts";
import { semanticDefaults } from "../src/semantic/settings.ts";
import { defaultAdmissionLimits } from "../src/classification/adaptive.ts";
import { Cancellation, LocalModelClient } from "../src/llm/client.ts";
import { classifyPublication } from "../src/classification/pipeline.ts";
import { candidateReply, yearScope } from "./fixtures/adjudication.ts";
import type { Passage } from "../src/classification/evidence.ts";

const passages: Passage[] = [
  {
    id: "P1",
    kind: "body",
    location: "page 1",
    text:
      "This publication investigates Bavaria between 1900 and 1920. " +
      "Relevant supporting scholarly evidence. ".repeat(40),
  },
];
function candidate(
  id: string,
  extra: Partial<CandidateRecord> = {},
): CandidateRecord {
  const c = createInventory(
    engine,
    [
      {
        facet: "geography",
        candidates: [
          {
            id,
            rank: 1,
            score: 8,
            priority: true,
            signals: [{ source: "title", score: 8, boost: 1 }],
          },
        ],
      },
    ],
    passages,
    false,
    [],
  )[0]!;
  assert.ok(c);
  return { ...c, evidenceRefs: ["P1"], ...extra };
}
function diagnosticProposal() {
  const p = proposal();
  const ids = engine.vocabulary.terms
    .filter(
      (t) => t.id !== "geo.bavaria" && !p.result.assignedTermIds.includes(t.id),
    )
    .slice(0, 8)
    .map((t) => t.id);
  const inventory = [
    candidate("geo.bavaria", {
      admitted: true,
      judgment: { score: 3, evidence: ["P1"], rationale: "Principal subject" },
      validationStatus: "accepted",
      adjudicationStatus: "judged",
      offered: 1,
      protectedAdmission: {
        reasons: ["Title-level scope"],
        evidenceRefs: ["P1"],
      },
    }),
    candidate(ids[0]!, {
      admitted: false,
      admissionRoute: "excluded",
      admissionReason: "Outside retained admission allocation",
    }),
    candidate(ids[1]!, { admitted: true, adjudicationStatus: "not_offered" }),
    candidate(ids[2]!, {
      admitted: true,
      adjudicationStatus: "judged",
      judgment: { score: 0, evidence: ["P1"], rationale: "Not relevant" },
    }),
    candidate(ids[3]!, {
      admitted: true,
      adjudicationStatus: "judged",
      judgment: { score: 3, evidence: ["P1"], rationale: "Model positive" },
      validationStatus: "withheld",
      validationIssues: ["Identity contradicted by parent publication"],
    }),
    candidate(ids[4]!, {
      admitted: true,
      evidenceState: "resource_excluded",
      adjudicationStatus: "not_offered",
    }),
    candidate(ids[5]!, {
      admitted: true,
      adjudicationStatus: "judged",
      judgment: { score: null, evidence: [], rationale: "Uncertain" },
    }),
    candidate(ids[6]!, {
      admitted: true,
      adjudicationStatus: "judged",
      judgment: { score: 3, evidence: ["P1"], rationale: "Positive" },
      validationStatus: "accepted",
    }),
  ];
  p.adjudication = {
    version: 1,
    inventory,
    batches: [],
    coverage: candidateCoverage(inventory),
    validationMs: 1,
    preparationMs: 1,
    adjudicationMs: 4,
  };
  p.result.dimensions = [
    {
      id: "geography",
      status: "classified",
      evaluated: true,
      valid: true,
      selectedTermIds: ["geo.bavaria"],
      rationale: "Substantive scope",
      evidence: ["Short supporting excerpt"],
      issues: [],
      queries: [],
    },
  ];
  p.semantic = {
    enabled: true,
    status: "success",
    model: "synthetic-embedding",
    cache: "hit",
    requests: 0,
    inputs: 0,
    requestMs: 0,
    totalMs: 1,
    passageCount: 1,
    documentCache: { reused: 1, embedded: 0, status: "hit" } as NonNullable<
      typeof p.semantic
    >["documentCache"],
  };
  p.compactDiagnostics = captureCompactDiagnostics(
    p,
    metadata,
    passages,
    engine,
  );
  assert.ok(
    readCompactDiagnostics(p.compactDiagnostics),
    "captured report must pass strict persisted schema",
  );
  return p;
}
function batch(n = 1, persist = false): Batch {
  const b: Batch = {
    id: "compact-test",
    version: 1,
    pluginVersion: "test",
    timestamp: "2026-12-01T00:00:00Z",
    finished: true,
    completedAt: "2026-12-01T00:01:00Z",
    elapsedMs: 40,
    rejected: [],
    entries: Array.from({ length: n }, (_, i) => ({
      id: i + 1,
      libraryID: 1,
      key: i ? `K${i}` : metadata.publication.key,
      title: metadata.title,
      metadata: {
        ...metadata,
        publication: {
          ...metadata.publication,
          key: i ? `K${i}` : metadata.publication.key,
        },
      },
      proposal: i ? undefined : diagnosticProposal(),
      status: i ? "Queued" : "Completed",
      applied: 0,
      elapsedMs: i ? undefined : 40,
    })),
  };
  if (persist)
    b.queue = {
      version: 1,
      state: "completed",
      snapshot: queueSnapshot({
        inference: {
          ...proposal().settings,
          id: "local",
          auth: "none",
          provider: "generic",
          structuredMode: "auto",
          connectionName: "Synthetic",
          adjudicationBatchSize: 12,
        },
        embedding: { ...semanticDefaults },
        admission: { ...defaultAdmissionLimits },
        vocabulary: engine.identity,
        revision: "5k",
        diagnostics: false,
      }),
    };
  return b;
}
async function exported(
  b: Batch,
  entries = b.entries,
  storage?: Parameters<typeof compactDiagnosticReport>[2],
) {
  let json = "";
  for await (const chunk of compactDiagnosticReport(
    b,
    entries,
    storage,
    entries.length === b.entries.length ? "batch" : "selected",
  ))
    json += chunk;
  const r = JSON.parse(json);
  assert.ok(matchesReportSchema(r, compactReportSchema), "whole report schema");
  return r;
}
function files() {
  const data = new Map<string, unknown>(),
    writes: string[] = [],
    reads: string[] = [];
  let failure = "";
  return {
    data,
    writes,
    reads,
    fail: (v: string) => {
      failure = v;
    },
    exists: async (p: string) => data.has(p),
    readJSON: async (p: string) => {
      reads.push(p);
      return structuredClone(data.get(p));
    },
    writeJSON: async (p: string, v: unknown, options?: { tmpPath: string }) => {
      assert.equal(options?.tmpPath, p + ".tmp");
      if (failure && p.includes(failure))
        throw Error("Synthetic storage failure");
      writes.push(p);
      data.set(p, structuredClone(v));
    },
    remove: async (p: string) => {
      data.delete(p);
    },
  };
}

test("7A single publication retains distinct candidate outcomes and stage counts", async () => {
  const b = batch(),
    r = await exported(b),
    d = r.publications[0].diagnostics;
  assert.equal(r.reportType, "compact-classification-diagnostics");
  assert.equal(r.schemaVersion, 1);
  assert.deepEqual(
    d.candidates.map((c: { outcome: string }) => c.outcome),
    [
      "assigned_directly",
      "retrieved_not_admitted",
      "admitted_not_adjudicated",
      "adjudicated_rejected",
      "accepted_withheld_by_validation",
      "unresolved_resource_limit",
      "adjudicated_uncertain",
      "accepted_not_assigned",
    ],
  );
  assert.equal(
    d.candidates[1].admissionReason,
    "Outside retained admission allocation",
  );
  assert.equal(d.candidates[4].judgment.score, 3);
  assert.match(d.candidates[4].validationIssues[0], /Identity contradicted/);
  assert.equal(
    d.candidates[0].protectedAdmission.reasons[0],
    "Title-level scope",
  );
  assert.equal(d.metrics.inventory, 8);
  assert.equal(d.metrics.validationRejected, 1);
  assert.ok(
    d.assignments.some(
      (a: { source: string }) => a.source === "hierarchy_or_implication",
    ),
  );
  assert.equal(r.evaluationSummary.outcomes.successful, 1);
  assert.equal(r.evaluationSummary.metrics.embeddingRequests.value, 0);
});

test("7A full, selected, single and significant-attention scopes preserve partial jobs", async () => {
  const b = batch(4);
  b.finished = false;
  b.completedAt = undefined;
  b.entries[1]!.status = "Failed";
  b.entries[1]!.error = "Server unavailable";
  b.entries[2]!.status = "Skipped unchanged";
  b.entries[3]!.status = "Processing";
  const all = await exported(b);
  assert.equal(all.batch.finished, false);
  assert.deepEqual(all.evaluationSummary.outcomes, {
    successful: 1,
    partial: 0,
    failed: 1,
    skipped: 1,
    pending: 0,
    running: 1,
    unprocessed: 0,
  });
  const selected = diagnosticEntries(b, "selected", [
    b.entries[0]!,
    b.entries[2]!,
  ]);
  assert.equal((await exported(b, selected)).publications.length, 2);
  assert.equal(diagnosticEntries(b, "attention").length, 1);
  assert.equal(diagnosticEntries(b, "single", [b.entries[0]!]).length, 1);
  assert.equal(diagnosticEntries(b, "batch").length, 4);
  assert.throws(() => diagnosticEntries(b, "single", b.entries));
  assert.equal(all.publications[1].availability, "unavailable");
  assert.equal(
    all.evaluationSummary.metrics.inventory.unavailablePublications,
    3,
  );
});

test("7A zero statistics differ from unavailable legacy histories and missing decisions are never reconstructed", async () => {
  const b = batch();
  b.entries[0]!.proposal = compactBatch(b).entries[0]!.proposal;
  const r = await exported(b);
  assert.equal(r.publications[0].diagnostics, null);
  assert.equal(r.evaluationSummary.metrics.inventory.value, null);
  assert.equal(r.evaluationSummary.metrics.inferenceRequests.value, 0);
  assert.equal(r.evaluationSummary.diagnosticsUnavailable, 1);
  assert.match(r.publications[0].unavailableReason, /not recorded/);
});

test("7A evidence is deduplicated, bounded with explicit omissions and references remain resolvable", () => {
  const d = diagnosticProposal().compactDiagnostics!;
  const p1 = d.evidence.filter((e) => e.id === "P1");
  assert.equal(p1.length, 1);
  assert.equal(String(p1[0]!.excerpt).length, 420);
  assert.ok(Number(p1[0]!.omittedCharacters) > 0);
  assert.ok(d.limitations.some((l) => l.includes("shortened")));
  const missing = captureCompactDiagnostics(
    diagnosticProposal(),
    metadata,
    [],
    engine,
  ).evidence.find((e) => e.id === "P1");
  assert.equal(missing?.available, false);
  assert.equal(missing?.excerpt, null);
});

test("7A strict decoder rejects malformed, unknown-version, credential and raw payload additions", () => {
  const d = diagnosticProposal().compactDiagnostics!;
  for (const v of [
    null,
    {},
    { ...d, schemaVersion: 2 },
    { ...d, candidates: [{ id: "broken" }] },
    { ...d, metrics: {} },
    { ...d, headers: { Authorization: "secret" } },
    { ...d, rawResponse: "raw" },
    { ...d, configuration: { ...d.configuration, prompt: "large prompt" } },
    { ...d, evidence: [{ ...d.evidence[0], text: "full text" }] },
    { ...d, candidates: [...d.candidates, d.candidates[0]] },
  ])
    assert.equal(readCompactDiagnostics(v), undefined);
  assert.ok(
    !matchesReportSchema(JSON.parse('{"__proto__":{}}'), {
      type: "object",
      properties: {},
      additionalProperties: false,
    }),
  );
});

test("7A allowlisted projection excludes credentials, full source, vectors, prompts and raw model exchanges", async () => {
  const p = diagnosticProposal();
  Object.assign(p.settings, {
    apiBaseURL: "http://user:secret@127.0.0.1/v1?token=secret",
    headers: { Authorization: "sentinel-secret" },
    token: "sentinel-secret",
    password: "sentinel-secret",
  });
  Object.assign(p, {
    rawResponse: "sentinel-secret",
    embeddings: [123456789],
    prompt: "sentinel-secret",
    diagnostics: {
      requests: [
        { messages: [{ content: "FULL-PROMPT" }], response: "RAW-RESPONSE" },
      ],
      source: { text: "FULL-DOCUMENT" },
    },
  });
  p.compactDiagnostics = captureCompactDiagnostics(
    p,
    metadata,
    passages,
    engine,
  );
  const b = batch();
  b.entries[0]!.proposal = p;
  Object.assign(b, {
    configuration: {
      inference: p.settings,
      embedding: {
        ...semanticDefaults,
        apiBaseURL: "http://user:secret@127.0.0.1/v1",
        queryInstruction: "FULL-PROMPT",
      },
      admission: {
        ...defaultAdmissionLimits,
        headers: { Authorization: "sentinel-secret" },
      },
    },
  });
  const text = JSON.stringify(await exported(b));
  for (const sentinel of [
    "sentinel-secret",
    "FULL-PROMPT",
    "RAW-RESPONSE",
    "FULL-DOCUMENT",
    "123456789",
    "user:secret",
  ])
    assert.ok(!text.includes(sentinel), sentinel);
  assert.ok(text.includes('"apiBaseURL":null'));
});

test("7A deterministic calendar mappings and structural recognition retain sources and withholding", () => {
  const p = diagnosticProposal(),
    c = p.adjudication!.inventory[0]!;
  c.adjudicationStatus = "deterministic";
  c.deterministic = "Verified structural form";
  c.judgment = undefined;
  c.structuralEvidence = {
    category: "bibliographic_form",
    outcome: "deterministic",
    reason: "Native parent bibliographic form",
    evidenceRefs: ["P1"],
    sources: [
      {
        ref: "P1",
        relationship: "parent-publication type",
        attachment: "1:ATTACH",
      },
    ],
  };
  p.adjudication!.chronology = {
    summary: {
      status: "classified",
      validatedScopes: 1,
      withheldScopes: 1,
      mappedCalendarIds: [c.id],
      granularityExclusions: 1,
      boundaryNotices: 0,
    },
    namedPeriods: [
      {
        id: "period.synthetic",
        status: "judged",
        validation: "withheld",
        score: 3,
        admitted: true,
        offered: 1,
        protected: true,
        admissionReason: "Title",
        issues: ["No independent period scope"],
      },
    ],
    scopes: [
      {
        expression: "1900–1920",
        role: "principal",
        status: "mapped",
        reason: "Explicit parent scope",
        start: { year: 1900, era: "CE" },
        end: { year: 1920, era: "CE" },
        precision: "year",
        granularity: "decade",
        evidenceRefs: ["P1"],
        provenance: [{ ref: "P1", relationship: "parent scope" }],
        mappedIds: [c.id],
        excludedIds: ["century.synthetic"],
      },
    ],
  };
  const d = captureCompactDiagnostics(p, metadata, passages, engine);
  assert.ok(readCompactDiagnostics(d));
  assert.equal(d.candidates[0]!.outcome, "assigned_deterministically");
  assert.equal(d.metrics.deterministicAssignments, 1);
  assert.ok(d.chronology);
  assert.equal(
    (d.chronology.scopes as { mappedIds: string[] }[])[0]!.mappedIds[0],
    c.id,
  );
  assert.equal(
    (d.candidates[0]!.structural as { outcome: string }).outcome,
    "deterministic",
  );
});

test("7A incremental queue checkpoints persist compact decisions separately and restart reads on demand", async () => {
  const b = batch(2, true),
    f = files(),
    storage = nativeBatchStorage("/temporary", f);
  b.finished = false;
  b.queue!.state = "queued";
  b.entries[0]!.status = "Queued";
  b.entries[0]!.proposal = undefined;
  await storage.save(b);
  const q = new BatchQueue(
    b,
    (e) => storage.save(b, e),
    () => {},
  );
  await q.execute(async (e) => {
    const p = diagnosticProposal();
    p.compactDiagnostics!.publication.key = e.key;
    e.metadata = {
      ...metadata,
      publication: { ...metadata.publication, key: e.key },
    };
    e.proposal = p;
  });
  assert.equal(
    f.writes.filter((p) => p.includes("-compact-diagnostics-")).length,
    2,
  );
  assert.ok(
    !JSON.stringify(
      f.data.get("/temporary/history-auto-tagger-batches-v1.json"),
    ).includes("Title-level scope"),
  );
  assert.ok(b.entries.every((e) => !e.proposal?.compactDiagnostics));
  const live = await exported(b, b.entries, storage);
  const selected = await exported(b, [b.entries[1]!], storage);
  assert.equal(live.evaluationSummary.diagnosticsAvailable, 2);
  assert.equal(selected.evaluationSummary.diagnosticsAvailable, 1);
  assert.equal(selected.publications[0]?.publication.key, b.entries[1]!.key);
  const restarted = nativeBatchStorage("/temporary", f);
  f.reads.length = 0;
  await restarted.summaries!();
  const restored = (await restarted.load!(b.id))!;
  assert.ok(!f.reads.some((p) => p.includes("-compact-diagnostics-")));
  const r = await exported(restored, restored.entries, restarted);
  assert.equal(r.evaluationSummary.diagnosticsAvailable, 2);
  assert.equal(
    f.reads.filter((p) => p.includes("-compact-diagnostics-")).length,
    2,
  );
  await restarted.delete!(b.id);
  assert.ok(
    ![...f.data.keys()].some((p) => p.includes("-compact-diagnostics")),
  );
});

test("7A interrupted exports read committed companions only and malformed storage stays accessible", async () => {
  const b = batch(2, true),
    f = files(),
    storage = nativeBatchStorage("/temporary", f);
  b.finished = false;
  b.queue!.state = "interrupted";
  await storage.save(b);
  const restored = (await nativeBatchStorage("/temporary", f).load!(b.id))!;
  assert.equal(
    (await exported(restored, restored.entries, storage)).evaluationSummary
      .diagnosticsAvailable,
    1,
  );
  const path = [...f.data.keys()].find((p) =>
    p.includes("-compact-diagnostics-"),
  )!;
  f.data.set(path, { schemaVersion: 1 });
  const r = await exported(restored, restored.entries, storage);
  assert.equal(r.publications[0].availability, "unavailable");
  assert.match(r.publications[0].unavailableReason, /malformed/);
  assert.ok(await storage.load!(b.id));
});

test("7A failed companion writes stop checkpointing without claiming durable diagnostics", async () => {
  const b = batch(1, true),
    f = files(),
    storage = nativeBatchStorage("/temporary", f);
  b.entries[0]!.proposal = undefined;
  b.entries[0]!.status = "Queued";
  await storage.save(b);
  b.entries[0]!.proposal = diagnosticProposal();
  b.entries[0]!.status = "Completed";
  f.fail("-compact-diagnostics-");
  await assert.rejects(storage.save(b, b.entries[0]!));
  assert.equal(b.entries[0]!.compactDiagnosticRecord, undefined);
  f.fail("");
  assert.equal((await storage.load!(b.id))!.entries[0]!.proposal, undefined);
});

test("7A legacy single-result saves retain companions across review saves and clean up together", async () => {
  const b = batch(),
    f = files(),
    storage = nativeBatchStorage("/temporary", f);
  await storage.save(b);
  await storage.save(b);
  assert.equal(
    f.writes.filter((p) => p.includes("-compact-diagnostics-")).length,
    1,
  );
  const restarted = nativeBatchStorage("/temporary", f),
    loaded = (await restarted.load!(b.id))!;
  await restarted.save(loaded);
  assert.ok(await restarted.compactDiagnostics!(b.id, loaded.entries[0]!));
  await restarted.clear!();
  assert.equal(f.data.size, 1);
});

test("7A actual temporary atomic storage survives adapter recreation without diagnostic summary loads", async () => {
  const dir = await mkdtemp(join(tmpdir(), "compact-7a-"));
  try {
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
      writeJSON: async (p: string, v: unknown, o?: { tmpPath: string }) => {
        await writeFile(o!.tmpPath, JSON.stringify(v));
        await rename(o!.tmpPath, p);
      },
      remove: async (p: string) => {
        await rm(p, { force: true });
      },
    };
    const b = batch(),
      s = nativeBatchStorage(dir, f);
    await s.save(b);
    const restarted = nativeBatchStorage(dir, f),
      loaded = (await restarted.load!(b.id))!;
    assert.equal(
      (await exported(loaded, loaded.entries, restarted)).evaluationSummary
        .diagnosticsAvailable,
      1,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("7A capture runs with full developer diagnostics disabled using mocked model replies", async () => {
  const settings = { ...proposal().settings, maxRequests: 20 };
  let calls = 0;
  const client = new LocalModelClient(settings, async (_method, _url, raw) => {
    calls++;
    const payload = JSON.parse(
      (raw as { messages: { content: string }[] }).messages[1]!.content,
    );
    const content = payload.expectedIds
      ? candidateReply(engine, payload)
      : { concepts: [], queries: [], subjectRanges: [] };
    return {
      status: 200,
      body: {
        choices: [
          {
            message: { content: JSON.stringify(content) },
            finish_reason: "stop",
          },
        ],
      },
    };
  });
  const p = await classifyPublication(
    engine,
    metadata,
    {
      source: "metadata-only",
      sections: [],
      warnings: [],
      extractionMs: 0,
      incomplete: true,
    },
    client,
    new Cancellation(),
    () => {},
    Date.now(),
    { diagnostics: false },
  );
  assert.ok(calls > 0);
  assert.equal(p.inference.failures, undefined);
  assert.ok(
    !p.warnings.some((w) => /service unavailable|Inference failed/iu.test(w)),
  );
  assert.equal(p.diagnostics, undefined);
  assert.ok(readCompactDiagnostics(p.compactDiagnostics));
  const before = calls,
    b = batch();
  b.entries[0]!.proposal = p;
  await exported(b);
  assert.equal(calls, before);
});

test("7A 5000-publication export streams one companion at a time and preserves every candidate decision", async () => {
  const b = batch(5000);
  let active = 0,
    peak = 0,
    reads = 0;
  const template = diagnosticProposal().compactDiagnostics!;
  for (const e of b.entries) {
    e.proposal = undefined;
    e.status = "Completed";
    e.compactDiagnosticRecord = {
      version: 1,
      fingerprint: "synthetic",
      slot: 0,
    };
  }
  const storage = {
    compactDiagnostics: async (_id: string, e: BatchEntry) => {
      active++;
      peak = Math.max(peak, active);
      reads++;
      await Promise.resolve();
      active--;
      return {
        ...template,
        publication: { ...template.publication, key: e.key },
      };
    },
  };
  let bytes = 0,
    records = 0;
  for await (const chunk of compactDiagnosticReport(
    b,
    b.entries,
    storage,
    "batch",
  )) {
    bytes += Buffer.byteLength(chunk);
    if (chunk.startsWith('{"publication":')) {
      records++;
      const r = JSON.parse(chunk);
      assert.equal(r.diagnostics.candidates.length, 8);
    }
  }
  assert.equal(records, 5000);
  assert.equal(reads, 5000);
  assert.equal(peak, 1);
  assert.ok(bytes > 1000000);
});

test("7A compact/full synthetic size comparison retains candidate outcomes without request/source payloads", async (t) => {
  const b = batch(),
    p = b.entries[0]!.proposal!;
  p.diagnostics = {
    version: 1,
    source: { document: { text: "FULL EXTRACTED SOURCE ".repeat(100000) } },
    retrieval: [],
    requests: Array.from({ length: 20 }, () => ({
      stage: "adjudication",
      messages: [
        {
          role: "user" as const,
          content: "FULL REQUEST PAYLOAD ".repeat(20000),
        },
      ],
      schema: {},
      exchanges: [],
      response: { content: "RAW RESPONSE ".repeat(10000) },
    })),
    validation: [],
    postprocessing: [],
    adjudication: p.adjudication,
  };
  const full = Buffer.byteLength(JSON.stringify(p.diagnostics)),
    r = await exported(b),
    compact = Buffer.byteLength(JSON.stringify(r)),
    reduction = 100 * (1 - compact / full);
  assert.ok(reduction > 90);
  assert.equal(
    r.publications[0].diagnostics.candidates.length,
    p.adjudication!.inventory.length,
  );
  t.diagnostic(
    JSON.stringify({
      fullBytes: full,
      compactBytes: compact,
      reductionPercent: Number(reduction.toFixed(2)),
    }),
  );
});

test("7A retry sidecar write followed by failed result commit preserves the previous committed diagnostic slot", async () => {
  const b = batch(1, true),
    f = files(),
    s = nativeBatchStorage("/temporary", f);
  await s.save(b);
  const original = b.entries[0]!.compactDiagnosticRecord!.fingerprint;
  const next = diagnosticProposal();
  next.compactDiagnostics!.candidates[0]!.admissionReason =
    "New retry diagnostic";
  b.entries[0]!.proposal = next;
  f.fail("-publication-0.json");
  await assert.rejects(s.save(b, b.entries[0]!));
  f.fail("");
  const restarted = nativeBatchStorage("/temporary", f),
    previous = (await restarted.load!(b.id))!;
  assert.equal(
    previous.entries[0]!.compactDiagnosticRecord!.fingerprint,
    original,
  );
  const d = await restarted.compactDiagnostics!(b.id, previous.entries[0]!);
  assert.ok(d);
  assert.notEqual(d.candidates[0]!.admissionReason, "New retry diagnostic");
  await s.save(b, b.entries[0]!);
  const current = (await restarted.load!(b.id))!;
  assert.equal(
    (await restarted.compactDiagnostics!(b.id, current.entries[0]!))!
      .candidates[0]!.admissionReason,
    "New retry diagnostic",
  );
  assert.equal(
    [...f.data.keys()].filter((p) => p.includes("-compact-diagnostics-"))
      .length,
    2,
  );
});

test("7A real specialized pathways retain structural assignments and deterministic calendar mapping with full diagnostics off", async () => {
  const m = {
    ...metadata,
    title: "Local institutions, 1933–1945",
    abstract:
      "Edited by Jane Example. This volume brings together scholarly essays by multiple contributors. This volume investigates local institutions during 1933–1945.",
    creators: ["editor: Jane Example"],
  };
  const settings = {
    ...proposal().settings,
    contextTokens: 32768,
    generationTokens: 4000,
    maxRequests: 8,
  };
  const client = new LocalModelClient(settings, async (_method, _url, body) => {
    const payload = JSON.parse(
      (body as { messages: { content: string }[] }).messages[1]!.content,
    );
    const response = payload.expectedIds
      ? candidateReply(engine, payload)
      : payload.temporalEvidenceRefs
        ? { scopes: [yearScope(1933, 1945, "M-abstract-1")] }
        : { concepts: [], queries: [] };
    return {
      status: 200,
      body: {
        choices: [
          {
            finish_reason: "stop",
            message: { content: JSON.stringify(response) },
          },
        ],
      },
    };
  });
  const p = await classifyPublication(
    engine,
    m,
    {
      source: "metadata-only",
      sections: [],
      warnings: [],
      extractionMs: 0,
      incomplete: true,
    },
    client,
    new Cancellation(),
    () => {},
    Date.now(),
    { diagnostics: false },
  );
  const d = readCompactDiagnostics(p.compactDiagnostics)!;
  assert.ok(d);
  assert.equal(p.diagnostics, undefined);
  const structural = d.candidates.find(
    (c) => c.id === "genre.edited-scholarly-collection",
  );
  assert.equal(structural?.outcome, "assigned_deterministically");
  assert.ok(structural?.structural);
  assert.ok(
    d.assignments.some(
      (a) => String(a.id).startsWith("chrono.") && a.source === "deterministic",
    ),
  );
  assert.ok(d.chronology);
});

test("7A Phase4 exposes distinct reporting levels and selected/attention exports without network or full diagnostic reads", async () => {
  const { Phase4Commands } = await import("../src/zotero/phase4.ts");
  const b = batch(3);
  b.entries[1]!.status = "Failed";
  let fullReads = 0;
  let failExport = false;
  const notices: string[] = [];
  const outputs: { name: string; value: unknown }[] = [];
  const commands = new Phase4Commands(
    {
      Prefs: { get: () => undefined },
      ItemTypes: { getName: () => "book" },
      HistoryAutoTaggerBatches: {
        save: async () => {},
        list: async () => [],
        diagnostics: async () => {
          fullReads++;
          return undefined;
        },
        export: async (name, chunks) => {
          if (failExport) throw new Error("Permission denied");
          let value = "";
          for await (const c of chunks) value += c;
          outputs.push({ name, value: JSON.parse(value) });
          return "/sandbox/" + name;
        },
      },
    },
    {
      alert: (_parent, _title, text) => notices.push(text),
      confirm: () => true,
      select: (_parent, _title, _text, options, choice) => {
        assert.ok(
          options.includes(
            "Export Compact Diagnostics (private research material)",
          ),
        );
        assert.ok(
          options.includes(
            "Export Full Developer Diagnostics (private research material)",
          ),
        );
        choice.value = 4;
        return true;
      },
    },
    {} as never,
  );
  const internal = commands as unknown as {
    prepareManagerJob(
      parent: Window,
      batch: Batch,
      v: typeof engine,
    ): Promise<import("../src/zotero/classification-manager.ts").ManagerJob>;
    retainedReview(
      b: Batch,
      e: BatchEntry,
      p: Window,
    ): { exportDiagnostics(): Promise<void> };
  };
  const job = await internal.prepareManagerJob({} as Window, b, engine);
  await job.actions.export([b.entries[0]!], "compact", "selected");
  await job.actions.export([b.entries[1]!], "compact", "attention");
  await job.actions.export(b.entries);
  const single = internal.retainedReview(b, b.entries[0]!, {} as Window);
  await single.exportDiagnostics();
  assert.equal(fullReads, 0);
  assert.deepEqual(
    outputs.map((o) => o.name),
    [
      "compact-test-compact-diagnostics-selected.json",
      "compact-test-compact-diagnostics-attention.json",
      "compact-test-compact-diagnostics-batch.json",
      "compact-test-compact-diagnostics-single.json",
    ],
  );
  for (const o of outputs)
    assert.ok(matchesReportSchema(o.value, compactReportSchema));
  await job.actions.export([b.entries[0]!], "share-safe", "selected");
  assert.equal(outputs.at(-1)!.name, "share-safe-diagnostics.json");
  assert.equal(
    notices.filter((text) => text.includes("Compact Diagnostics saved")).length,
    4,
  );
  failExport = true;
  await job.actions.export(b.entries, "compact", "batch");
  assert.match(notices.at(-1) ?? "", /export failed.*Permission denied/u);
  assert.equal(outputs.length, 5);
  const support = outputs.at(-1)!.value as Record<string, unknown>;
  assert.equal(support.reportType, "share-safe-classification-diagnostics");
  assert.equal(support.publications, 1);
  assert.ok(!JSON.stringify(support).includes(b.entries[0]!.key));
  assert.equal(fullReads, 0);
});

test("7A individual result review offers explicit compact export without applying or copying tags", async () => {
  const { ReviewView } = await import("../src/zotero/review-window.ts"),
    { ReviewTestNode } = await import("./review-dom.ts");
  const root = new ReviewTestNode("main"),
    doc = {
      createElementNS: (_ns: string, tag: string) => new ReviewTestNode(tag),
      defaultView: { addEventListener: () => {} },
    } as unknown as Document;
  const view = new ReviewView(doc, root as unknown as HTMLElement, () => {});
  let exports = 0;
  view.show(diagnosticProposal(), metadata, [], engine, undefined, {
    changed: () => {},
    applied: () => {
      throw Error("No native changes authorized");
    },
    exportDiagnostics: async () => {
      exports++;
    },
  });
  root
    .all()
    .find(
      (n) =>
        n.tagName === "button" &&
        n.textContent === "Export Compact Diagnostics…",
    )!
    .fire("click");
  await Promise.resolve();
  assert.equal(exports, 1);
});

test("7A 5000 durable publication checkpoints have linear separate diagnostics and no growing diagnostic rewrites", async (t) => {
  const b = batch(5000, true),
    f = files(),
    s = nativeBatchStorage("/temporary", f),
    template = diagnosticProposal();
  b.finished = false;
  b.queue!.state = "queued";
  for (const e of b.entries) {
    e.proposal = undefined;
    e.status = "Queued";
  }
  await s.save(b);
  let diagnosticBytes = 0,
    maxDiagnosticBytes = 0;
  const original = f.writeJSON;
  f.writeJSON = async (p, v, o) => {
    if (p.includes("-compact-diagnostics-")) {
      const bytes = Buffer.byteLength(JSON.stringify(v));
      diagnosticBytes += bytes;
      maxDiagnosticBytes = Math.max(maxDiagnosticBytes, bytes);
    }
    return original(p, v, o);
  };
  const queue = new BatchQueue(
    b,
    (e) => s.save(b, e),
    () => {},
  );
  await queue.execute(async (e) => {
    e.proposal = {
      ...template,
      compactDiagnostics: {
        ...template.compactDiagnostics!,
        publication: {
          ...template.compactDiagnostics!.publication,
          key: e.key,
        },
      },
    };
  });
  assert.equal(
    f.writes.filter((p) => p.includes("-compact-diagnostics-")).length,
    5000,
  );
  assert.equal(f.writes.filter((p) => p.endsWith("batches-v1.json")).length, 3);
  assert.ok(maxDiagnosticBytes < 32000);
  assert.ok(diagnosticBytes < 160000000);
  assert.ok(b.entries.every((e) => !e.proposal?.compactDiagnostics));
  f.reads.length = 0;
  await nativeBatchStorage("/temporary", f).summaries!();
  assert.equal(
    f.reads.filter((p) => p.includes("-compact-diagnostics-")).length,
    0,
  );
  t.diagnostic(
    JSON.stringify({
      publications: 5000,
      diagnosticWrites: 5000,
      diagnosticBytes,
      maxDiagnosticBytes,
    }),
  );
});

test("7A documented JSON schema matches the runtime report allowlist", async () => {
  const documented = JSON.parse(
    await readFile(
      new URL("../docs/compact-diagnostics-v1.schema.json", import.meta.url),
      "utf8",
    ),
  );
  assert.deepEqual(documented, compactReportSchema);
});

test("7A Classification Manager routes selected, entire-batch and attention compact exports explicitly", async (t) => {
  const { ClassificationManager } = await import(
      "../src/zotero/classification-manager.ts"
    ),
    { ReviewTestNode } = await import("./review-dom.ts");
  const root = new ReviewTestNode("main"),
    events = new EventTarget(),
    child = {
      closed: false,
      focus: () => {},
      document: {
        getElementById: () => root,
        createElementNS: (_ns: string, tag: string) => new ReviewTestNode(tag),
      },
      addEventListener: events.addEventListener.bind(events),
      close() {
        this.closed = true;
        events.dispatchEvent(new Event("unload"));
      },
    };
  const parent = { openDialog: () => child } as unknown as Window,
    b = batch(2);
  b.entries[1]!.status = "Failed";
  const exports: {
    keys: string[];
    format: string | undefined;
    scope: string | undefined;
  }[] = [];
  const m = new ClassificationManager({ rootURI: "fixture/" });
  t.after(() => m.close());
  m.attach({
    batch: b,
    actions: {
      review: async () => {},
      apply: async () => {},
      export: async (entries, format, scope) => {
        exports.push({ keys: entries.map((e) => e.key), format, scope });
      },
    },
  });
  await m.open(parent);
  const click = (name: string) => {
    const button = root
      .all()
      .find((n) => n.tagName === "button" && n.textContent === name);
    assert.ok(button, name);
    button.fire("click");
  };
  click("View results");
  await new Promise((r) => setTimeout(r, 0));
  const checkbox = root
    .all()
    .find((n) => n.tagName === "input" && n.type === "checkbox");
  assert.ok(checkbox);
  checkbox.checked = true;
  checkbox.fire("change");
  click("Export Compact Diagnostics — selected…");
  await Promise.resolve();
  click("Export Compact Diagnostics — entire batch…");
  await Promise.resolve();
  click("Export Compact Diagnostics — need attention…");
  await Promise.resolve();
  assert.deepEqual(
    exports.map((e) => e.scope),
    ["selected", "batch", "attention"],
  );
  assert.deepEqual(
    exports.map((e) => e.keys.length),
    [1, 2, 1],
  );
  assert.ok(exports.every((e) => e.format === "compact"));
  click("Export Share-Safe Diagnostics — selected…");
  await Promise.resolve();
  click("Export Share-Safe Diagnostics — entire batch…");
  await Promise.resolve();
  assert.deepEqual(
    exports.slice(-2).map((e) => [e.format, e.scope, e.keys.length]),
    [
      ["share-safe", "selected", 1],
      ["share-safe", "batch", 2],
    ],
  );
  assert.match(root.textContent, /private research material/u);
});

test("7A classification history and full developer exports remain available as separate existing report levels", async () => {
  const { Phase4Commands } = await import("../src/zotero/phase4.ts");
  const b = batch(),
    p = b.entries[0]!.proposal!;
  p.diagnostics = {
    version: 1,
    source: { retained: "Original full developer source" },
    requests: [],
    retrieval: [],
    validation: [],
    postprocessing: [],
  };
  const names: string[] = [],
    contents: string[] = [];
  let selection = 1;
  const commands = new Phase4Commands(
    {
      Prefs: { get: () => undefined },
      ItemTypes: { getName: () => "book" },
      HistoryAutoTaggerBatches: {
        save: async () => {},
        list: async () => [],
        export: async (name, chunks) => {
          names.push(name);
          let text = "";
          for await (const chunk of chunks) text += chunk;
          contents.push(text);
        },
      },
    },
    {
      alert: () => {},
      select: (_p, _t, _text, _options, out) => {
        out.value = selection;
        return true;
      },
    },
    {} as never,
  );
  const internal = commands as unknown as {
    prepareManagerJob(
      p: Window,
      b: Batch,
      v: typeof engine,
    ): Promise<import("../src/zotero/classification-manager.ts").ManagerJob>;
  };
  const job = await internal.prepareManagerJob({} as Window, b, engine);
  await job.actions.export(b.entries);
  selection = 3;
  await job.actions.export(b.entries);
  assert.deepEqual(names, [
    "compact-test-classification-history.json",
    "compact-test-full-developer-diagnostics.json",
  ]);
  assert.ok(!contents[0]!.includes("Original full developer source"));
  assert.ok(contents[1]!.includes("Original full developer source"));
  assert.ok(!contents[0]!.includes('"candidates"'));
});

test("7A retained proposal references can be checkpointed in another job without losing its own diagnostic companion", async () => {
  const b = batch(),
    other = { ...b, id: "second-job" },
    f = files(),
    s = nativeBatchStorage("/temporary", f);
  await s.save(b);
  await s.save(other);
  const restarted = nativeBatchStorage("/temporary", f),
    loaded = (await restarted.load!(other.id))!;
  assert.ok(await restarted.compactDiagnostics!(other.id, loaded.entries[0]!));
  assert.equal(
    f.writes.filter((p) => p.includes("-compact-diagnostics-")).length,
    2,
  );
});

test("compact report write preserves the previous file if the async generator fails", async () => {
  const folder = await mkdtemp(join(tmpdir(), "compact-atomic-"));
  try {
    const destination = join(folder, "report.json");
    const temporary = join(folder, "report.tmp");
    await writeFile(destination, '"previous valid JSON"');
    const output = {
      createTemporary: async () => {
        await writeFile(temporary, "");
        return temporary;
      },
      append: (path: string, text: string) =>
        writeFile(path, text, { flag: "a" }),
      commit: (path: string) => rename(path, destination),
      discard: (path: string) => rm(path),
    };
    async function* broken() {
      yield '{"unfinished":';
      throw new Error("Synthetic generator failure");
    }
    await assert.rejects(
      writeReportAtomically(destination, broken(), output),
      /Could not export.*Synthetic generator failure/u,
    );
    assert.equal(
      JSON.parse(await readFile(destination, "utf8")),
      "previous valid JSON",
    );
    await assert.rejects(access(temporary));
    const b = batch(2);
    await writeReportAtomically(
      destination,
      compactDiagnosticReport(b, b.entries),
      output,
    );
    const report = JSON.parse(await readFile(destination, "utf8"));
    assert.ok(matchesReportSchema(report, compactReportSchema));
    assert.equal(report.publications.length, 2);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test("opening legacy history recovers the used PDF and EPUB keys from verified compact diagnostics", async () => {
  const b = batch();
  const entry = b.entries[0]!;
  const doc = entry.proposal!.compactDiagnostics!.document;
  const attachment = (key: string, format: string, usedPassages: number) => ({
    status: "processed",
    reason: null,
    duplicateOf: null,
    sections: 1,
    characters: 400,
    passages: 1,
    eligiblePassages: 1,
    usedPassages,
    extractionMs: 1,
    warnings: [],
    embedding: null,
    attachment: {
      key,
      format,
      title: key,
      filename: null,
      libraryID: entry.libraryID,
    },
    role: { role: "primary", uncertain: false, reason: "fixture" },
  });
  doc.attachments = [
    attachment("PRIMARY", "pdf", 1),
    attachment("EPUB", "epub", 2),
    attachment("REVIEW", "pdf", 0),
  ];
  entry.history = {
    sourceSnapshot: { fingerprint: "legacy-inventory", complete: true },
    sourceIDs: [10, 11, 12],
  };
  const f = files();
  const storage = nativeBatchStorage("/temporary", f);
  await storage.save(b);
  const restarted = nativeBatchStorage("/temporary", f);
  assert.equal(
    (await restarted.summaries!())[0]!.entries[0]!.sourceSnapshot
      ?.attachmentKeys,
    undefined,
  );
  const opened = await restarted.load!(b.id);
  assert.deepEqual(
    opened?.entries[0]?.history?.sourceSnapshot?.attachmentKeys,
    ["EPUB", "PRIMARY"],
  );
  const after = nativeBatchStorage("/temporary", f);
  const migrated = (await after.summaries!())[0]!.entries[0]!.sourceSnapshot;
  assert.deepEqual(migrated?.attachmentKeys, ["EPUB", "PRIMARY"]);
  assert.equal(migrated?.fingerprint, "legacy-inventory");
});
