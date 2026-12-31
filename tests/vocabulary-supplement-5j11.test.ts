import assert from "node:assert/strict";
import { test } from "node:test";
import { engine, metadata, proposal } from "./fixtures/batch.ts";
import { makePassages, type Passage } from "../src/classification/evidence.ts";
import { recognizePublicationTypes } from "../src/classification/publication-types.ts";
import { enforceGenreConsistency } from "../src/classification/genre.ts";
import {
  adjudicate,
  createInventory,
  type CandidateRecord,
} from "../src/classification/adjudication.ts";
import {
  Cancellation,
  RequestBudget,
  type Transport,
} from "../src/llm/client.ts";
import { candidateReply } from "./fixtures/adjudication.ts";
import { EmbeddingClient } from "../src/semantic/client.ts";
import { SemanticService } from "../src/semantic/service.ts";
import {
  memoryCache,
  additiveVocabularyCache,
  vocabularyKey,
  type VocabularyVectors,
} from "../src/semantic/cache.ts";
import { semanticDefaults } from "../src/semantic/settings.ts";
import { VocabularyEngine } from "../src/vocabulary/engine.ts";
import { CLASSIFICATION_REVISION } from "../src/history/batch-selection.ts";
const document = {
  source: "metadata-only" as const,
  sections: [],
  extractionMs: 0,
  warnings: [],
  incomplete: true,
};
const newIDs = ["genre.book-chapter", "genre.journal-article"];
test("new stable genre entries have aliases, explicit parent scope and no false hierarchy", () => {
  assert.equal(engine.vocabulary.vocabulary_version, "0.2.6");
  assert.equal(engine.vocabulary.term_count, 1563);
  for (const [id, alias] of [
    ["genre.journal-article", "Zeitschriftenaufsatz"],
    ["genre.book-chapter", "Buchkapitel"],
  ]) {
    const t = engine.get(id!)!;
    assert.equal(t.facet, "genre");
    assert.equal(engine.lookup(alias!)?.id, id);
    assert.ok(t.definition.length && t.scope_note.includes("itself"));
    assert.deepEqual(t.broader, []);
    assert.deepEqual(t.implies, []);
  }
  assert.equal(CLASSIFICATION_REVISION, "8b1.12");
});
for (const [itemType, id] of [
  ["journalArticle", "genre.journal-article"],
  ["bookSection", "genre.book-chapter"],
])
  test(`${itemType} is assigned deterministically from parent metadata and never offered to the LLM`, async () => {
    const m = { ...metadata, itemType: itemType! };
    const ps = makePassages(m, document);
    const inv: CandidateRecord[] = [];
    recognizePublicationTypes(engine, inv, m, ps);
    const c = inv.find((c) => c.id === id)!;
    assert.equal(c.structuralEvidence?.category, "bibliographic_form");
    assert.equal(c.adjudicationStatus, "deterministic");
    assert.deepEqual(c.structuralEvidence?.evidenceRefs, ["M-item-type-1"]);
    assert.deepEqual(c.structuralEvidence?.sources, [
      { ref: "M-item-type-1", relationship: "parent metadata" },
    ]);
    const result = await adjudicate({
      engine,
      metadata: m,
      passages: ps,
      inventory: inv,
      temporal: [],
      frames: [],
      budget: new RequestBudget({
        ...proposal().settings,
        contextTokens: 32768,
      }),
      cancel: new Cancellation(),
      usableChars: 30000,
      onProgress: () => {},
      infer: async (messages) => {
        const payload = JSON.parse(messages[1]!.content);
        assert.ok(!payload.expectedIds.includes(id));
        return candidateReply(engine, payload);
      },
    });
    assert.ok(
      result.decisions.some((d) => d.termId === id && d.status === "direct"),
    );
    assert.ok(
      engine
        .evaluate({ publication: m.publication, decisions: result.decisions })
        .assignedTermIds.includes(id!),
    );
  });
test("metadata form coexists with book-review purpose without implying containing-volume form", () => {
  const m = {
    ...metadata,
    itemType: "journalArticle",
    abstract: "This review assesses the book's interpretation.",
  };
  const ps = makePassages(m, document),
    inv: CandidateRecord[] = [];
  recognizePublicationTypes(engine, inv, m, ps);
  assert.equal(
    inv.find((c) => c.id === "genre.journal-article")?.adjudicationStatus,
    "deterministic",
  );
  assert.equal(
    inv.find((c) => c.id === "genre.book-review")?.structuralEvidence?.outcome,
    "protected",
  );
  assert.ok(!inv.some((c) => c.id === "genre.book-chapter"));
});
test("attachment and containing-publication type cannot classify a parent book", () => {
  const ps = makePassages(metadata, document);
  const attachment: Passage = {
    id: "attachment-type",
    location: "Attached review",
    text: "journalArticle",
    kind: "item-type",
    source: {
      id: 2,
      libraryID: 1,
      key: "REVIEW01",
      title: "Book review",
      format: "pdf",
      role: "review",
      roleUncertain: false,
      contextual: true,
      attribution: "parent_publication",
      retrievalEligible: true,
      practiceAttribution: false,
      parentScope: true,
    },
  };
  const inv: CandidateRecord[] = [];
  recognizePublicationTypes(
    engine,
    inv,
    { ...metadata, container: "Journal of research" },
    [...ps, attachment],
  );
  assert.ok(inv.every((c) => !newIDs.includes(c.id)));
  // A spurious positive from ordinary semantic adjudication is also withheld.
  const offered = createInventory(
    engine,
    [
      {
        facet: "genre",
        candidates: newIDs.map((id) => ({
          id,
          rank: 1,
          score: 1,
          priority: true,
          signals: [],
        })),
      },
    ],
    ps,
    false,
    [],
  );
  for (const c of offered) {
    c.validationStatus = "accepted";
    c.assessment = {
      termId: c.id,
      status: "direct",
      rationale: "Mock attachment confusion",
      evidence: [attachment.id],
    };
  }
  enforceGenreConsistency(engine, offered, metadata, ps);
  assert.ok(
    offered.every(
      (c) =>
        c.validationStatus === "withheld" &&
        c.assessment?.status === "uncertain",
    ),
  );
});
test("unknown types and attachment-only type evidence cannot establish deterministic form", () => {
  const m = { ...metadata, itemType: "" };
  const inv: CandidateRecord[] = [];
  recognizePublicationTypes(engine, inv, m, makePassages(m, document));
  assert.ok(!inv.some((c) => newIDs.includes(c.id)));
  recognizePublicationTypes(
    engine,
    inv,
    { ...metadata, itemType: "journalArticle" },
    [],
  );
  assert.equal(inv.length, 0);
});
test("additive vocabulary migration embeds only two additions, reuses document/term vectors, then works offline", async () => {
  // Isolate the two form additions while retaining unrelated current terms in both snapshots.
  const release = JSON.parse(JSON.stringify(engine.vocabulary));
  release.terms = release.terms.filter(
    (t: { id: string }) =>
      ![
        "genre.book",
        "genre.dissertation-thesis",
        "genre.conference-paper",
        "genre.report",
      ].includes(t.id),
  );
  release.term_count = release.terms.length;
  release.vocabulary_version = "0.2.1";
  const target = new VocabularyEngine(JSON.stringify(release));
  const old = JSON.parse(JSON.stringify(target.vocabulary));
  old.terms = old.terms.filter((t: { id: string }) => !newIDs.includes(t.id));
  old.term_count = old.terms.length;
  old.vocabulary_version = "0.2.0";
  const previous = new VocabularyEngine(JSON.stringify(old));
  const vocabulary = memoryCache();
  let documents: unknown;
  let offline = false;
  const cache = {
    read: async () => documents,
    write: async (v: unknown) => {
      documents = v;
    },
  };
  const inputs: string[] = [];
  const transport: Transport = async (_method, _url, raw) => {
    if (offline) throw new Error("Offline");
    const batch = (raw as { input: string[] }).input;
    inputs.push(...batch);
    return {
      status: 200,
      body: {
        model: "same-model",
        data: batch.map((text, index) => ({
          index,
          embedding: [text.length + 1, 1, 2],
        })),
      },
    };
  };
  const settings = { ...semanticDefaults, enabled: true };
  const ps = makePassages(
    {
      ...metadata,
      title: "Synthetic publication on citizenship",
      abstract: "This study examines citizenship.",
    },
    document,
  );
  const run = (e: VocabularyEngine) =>
    new SemanticService(
      new EmbeddingClient(settings, transport),
      vocabulary,
      cache,
    ).prepare(e, ps, new Cancellation());
  assert.equal((await run(previous)).diagnostics.status, "success");
  const before = (await vocabulary.read()) as VocabularyVectors;
  inputs.length = 0;
  const migrated = await run(target);
  assert.equal(migrated.diagnostics.status, "success");
  assert.equal(migrated.diagnostics.documentCache?.embedded, 0);
  assert.equal(
    migrated.diagnostics.documentCache?.reused,
    ps.filter((p) => p.kind !== "item-type").length,
  );
  assert.match(
    migrated.diagnostics.cacheReason!,
    new RegExp(
      `reused ${before.ids.length} unchanged term vectors; embedding 2 additions`,
      "u",
    ),
  );
  assert.equal(inputs.filter((s) => s.includes("Aliases:")).length, 2);
  assert.ok(ps.every((p) => !inputs.includes(p.text)));
  const after = (await vocabulary.read()) as VocabularyVectors;
  for (const [i, id] of before.ids.entries())
    assert.deepEqual(after.vectors[after.ids.indexOf(id)], before.vectors[i]);
  offline = true;
  inputs.length = 0;
  const hit = await run(target);
  assert.equal(hit.diagnostics.status, "success");
  assert.equal(hit.diagnostics.requests, 0);
  assert.deepEqual(inputs, []);
  // Fail closed for changed configuration, term content, vector or anchor.
  const key = vocabularyKey(target.vocabulary, settings);
  assert.ok(
    additiveVocabularyCache(
      before,
      key,
      before.dimensions,
      before.responseModel,
      before.compatibility,
    ),
  );
  assert.equal(
    additiveVocabularyCache(
      before,
      key,
      before.dimensions,
      "changed-model",
      before.compatibility,
    ),
    undefined,
  );
  const bad = structuredClone(before);
  bad.vectors[0] = [99, 0, 0];
  assert.equal(
    additiveVocabularyCache(
      bad,
      key,
      before.dimensions,
      before.responseModel,
      before.compatibility,
    ),
    undefined,
  );
  const changed = JSON.parse(key);
  changed.terms[0][2] += " changed";
  assert.equal(
    additiveVocabularyCache(
      before,
      JSON.stringify(changed),
      before.dimensions,
      before.responseModel,
      before.compatibility,
    ),
    undefined,
  );
  changed.terms = JSON.parse(key).terms;
  changed.instruction += " changed";
  assert.equal(
    additiveVocabularyCache(
      before,
      JSON.stringify(changed),
      before.dimensions,
      before.responseModel,
      before.compatibility,
    ),
    undefined,
  );
  assert.equal(
    additiveVocabularyCache(
      before,
      key,
      before.dimensions,
      before.responseModel,
      { ...before.compatibility!, vector: [0, 1, 0] },
    ),
    undefined,
  );
});
