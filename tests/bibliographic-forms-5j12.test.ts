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
import { memoryCache, type VocabularyVectors } from "../src/semantic/cache.ts";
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
const forms = [
  ["book", "genre.book", "Buch"],
  ["thesis", "genre.dissertation-thesis", "Abschlussarbeit"],
  ["conferencePaper", "genre.conference-paper", "Konferenzpapier"],
  ["report", "genre.report", "Forschungsbericht"],
] as const;
const ids = forms.map(([, id]) => id);
function recognize(
  itemType: string,
  abstract = "",
  title = "Synthetic publication",
) {
  const m = { ...metadata, itemType, abstract, title };
  const passages = makePassages(m, document),
    inventory: CandidateRecord[] = [];
  recognizePublicationTypes(engine, inventory, m, passages);
  return { m, passages, inventory };
}
test("four stable forms have independent definitions, German aliases and no false implications", () => {
  assert.equal(engine.vocabulary.vocabulary_version, "0.2.7");
  assert.equal(engine.vocabulary.term_count, 1566);
  assert.equal(CLASSIFICATION_REVISION, "8b1.13");
  for (const [, id, alias] of forms) {
    const t = engine.get(id)!;
    assert.equal(t.facet, "genre");
    assert.equal(engine.lookup(alias)?.id, id);
    assert.ok(t.definition.length && t.scope_note.includes("itself"));
    assert.deepEqual(t.broader, []);
    assert.deepEqual(t.implies, []);
  }
});
for (const [itemType, id] of forms)
  test(`${itemType} parent form is deterministic despite absent retrieval and never offered for LLM adjudication`, async () => {
    const { m, passages, inventory } = recognize(itemType);
    const c = inventory.find((c) => c.id === id)!;
    assert.equal(c.adjudicationStatus, "deterministic");
    assert.equal(c.structuralEvidence?.category, "bibliographic_form");
    assert.deepEqual(c.structuralEvidence?.sources, [
      { ref: "M-item-type-1", relationship: "parent metadata" },
    ]);
    assert.equal(c.rank, Number.MAX_SAFE_INTEGER);
    const result = await adjudicate({
      engine,
      metadata: m,
      passages,
      inventory,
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
    assert.equal(c.validationStatus, "accepted");
    assert.ok(
      engine
        .evaluate({ publication: m.publication, decisions: result.decisions })
        .assignedTermIds.includes(id),
    );
  });
test("Book coexists with monograph structure, collection structure and interpretive character", () => {
  for (const [abstract, specific, status] of [
    [
      "This monograph investigates a bounded problem. This book examines local citizenship.",
      "genre.specialized-monograph",
      "deterministic",
    ],
    [
      "Edited by Jane Example. This volume brings together scholarly essays by multiple contributors on citizenship.",
      "genre.edited-scholarly-collection",
      "deterministic",
    ],
    [
      "This biography reconstructs and interprets a person's life.",
      "genre.biography",
      "not_offered",
    ],
  ]) {
    const { m, passages, inventory } = recognize("book", abstract);
    enforceGenreConsistency(engine, inventory, m, passages);
    assert.equal(
      inventory.find((c) => c.id === "genre.book")?.validationStatus,
      "accepted",
    );
    assert.equal(
      inventory.find((c) => c.id === specific)?.adjudicationStatus,
      status,
    );
  }
});
test("presentations, proceedings volumes, and book chapters are not conference papers", () => {
  for (const type of ["presentation", "book", "bookSection"]) {
    const { inventory } = recognize(
      type,
      "A conference presentation in the published proceedings.",
      "Conference proceedings",
    );
    assert.ok(!inventory.some((c) => c.id === "genre.conference-paper"));
    if (type === "book")
      assert.equal(
        inventory.find((c) => c.id === "genre.book")?.adjudicationStatus,
        "deterministic",
      );
  }
  const { inventory } = recognize(
    "conferencePaper",
    "Individual paper published within proceedings.",
  );
  assert.ok(
    !inventory.some(
      (c) => c.id === "genre.book" || c.id === "genre.book-chapter",
    ),
  );
});
test("articles discussing or reviewing reports and theses do not acquire their forms", () => {
  const { inventory } = recognize(
    "journalArticle",
    "This article examines technical reports, dissertations and conference papers.",
    "Reports and dissertations in historical research",
  );
  assert.ok(!inventory.some((c) => ids.some((id) => c.id === id)));
  assert.equal(
    inventory.find((c) => c.id === "genre.journal-article")?.adjudicationStatus,
    "deterministic",
  );
});
test("attachment type passages cannot establish any of the four parent forms", () => {
  const { m, passages } = recognize("journalArticle");
  const source: NonNullable<Passage["source"]> = {
    id: 2,
    libraryID: 1,
    key: "ATTACH01",
    title: "Supplementary report",
    format: "pdf",
    role: "review",
    roleUncertain: false,
    contextual: true,
    attribution: "parent_publication",
    retrievalEligible: true,
    practiceAttribution: false,
    parentScope: true,
  };
  const attached: Passage[] = forms.map(([type], i) => ({
    id: `attached-${i}`,
    kind: "item-type",
    text: type,
    location: "Attachment",
    source,
  }));
  const inventory: CandidateRecord[] = [];
  recognizePublicationTypes(engine, inventory, m, [...passages, ...attached]);
  assert.ok(!inventory.some((c) => ids.some((id) => c.id === id)));
  for (const [itemType, id] of forms) {
    const inv: CandidateRecord[] = [];
    recognizePublicationTypes(engine, inv, { ...m, itemType }, attached);
    assert.ok(!inv.some((c) => c.id === id));
  }
});
test("known contradictory parent types withhold spurious model positives for the new forms", () => {
  const { m, passages } = recognize("presentation");
  const inventory = createInventory(
    engine,
    [
      {
        facet: "genre",
        candidates: ids.map((id) => ({
          id,
          rank: 1,
          score: 1,
          priority: true,
          signals: [],
        })),
      },
    ],
    passages,
    false,
    [],
  );
  for (const c of inventory) {
    c.validationStatus = "accepted";
    c.assessment = {
      termId: c.id,
      status: "direct",
      rationale: "Mock attachment confusion",
      evidence: ["M-item-type-1"],
    };
  }
  enforceGenreConsistency(engine, inventory, m, passages);
  assert.ok(
    inventory.every(
      (c) =>
        c.validationStatus === "withheld" &&
        c.assessment?.status === "uncertain",
    ),
  );
});
test("missing or unknown parent types do not establish approved forms from title words", () => {
  for (const type of ["", "unknown"])
    assert.ok(
      !recognize(
        type,
        "A thesis report and conference paper",
        "Book",
      ).inventory.some((c) => ids.some((id) => c.id === id)),
    );
});
test("0.2.1 cache extends by four queries, retaining all document and existing term vectors and offline warm reuse", async () => {
  const old = JSON.parse(JSON.stringify(engine.vocabulary));
  old.terms = old.terms.filter(
    (t: { id: string }) => !ids.some((id) => id === t.id),
  );
  old.term_count = old.terms.length;
  old.vocabulary_version = "0.2.1";
  const previous = new VocabularyEngine(JSON.stringify(old));
  const vocabulary = memoryCache();
  let savedDocuments: unknown;
  let offline = false;
  const documents = {
    read: async () => savedDocuments,
    write: async (v: unknown) => {
      savedDocuments = v;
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
  const { passages } = recognize(
    "book",
    "This study examines local citizenship.",
  );
  const run = (e: VocabularyEngine) =>
    new SemanticService(
      new EmbeddingClient(settings, transport),
      vocabulary,
      documents,
    ).prepare(e, passages, new Cancellation());
  assert.equal((await run(previous)).diagnostics.status, "success");
  const before = (await vocabulary.read()) as VocabularyVectors;
  inputs.length = 0;
  const extended = await run(engine);
  assert.equal(extended.diagnostics.status, "success");
  assert.equal(extended.diagnostics.documentCache?.embedded, 0);
  assert.match(
    extended.diagnostics.cacheReason!,
    new RegExp(
      `reused ${before.ids.length} unchanged term vectors; embedding 4 additions`,
      "u",
    ),
  );
  assert.equal(inputs.filter((s) => s.includes("Aliases:")).length, 4);
  assert.ok(passages.every((p) => !inputs.includes(p.text)));
  const after = (await vocabulary.read()) as VocabularyVectors;
  for (const [i, id] of before.ids.entries())
    assert.deepEqual(after.vectors[after.ids.indexOf(id)], before.vectors[i]);
  offline = true;
  const hit = await run(engine);
  assert.equal(hit.diagnostics.status, "success");
  assert.equal(hit.diagnostics.requests, 0);
});
