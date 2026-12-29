import assert from "node:assert/strict";
import { test } from "node:test";
import { engine, metadata, proposal } from "./fixtures/batch.ts";
import { recognizePublicationTypes } from "../src/classification/publication-types.ts";
import {
  type Passage,
  type PublicationMetadata,
  makePassages,
} from "../src/classification/evidence.ts";
import {
  adjudicate,
  type CandidateRecord,
  validateBatch,
  planBatches,
} from "../src/classification/adjudication.ts";
import { adaptiveAdmission } from "../src/classification/adaptive.ts";
import { enforceGenreConsistency } from "../src/classification/genre.ts";
import { Cancellation, RequestBudget } from "../src/llm/client.ts";
import { compactProposal } from "../src/history/records.ts";
import { classifyPublication } from "../src/classification/pipeline.ts";
import { LocalModelClient } from "../src/llm/client.ts";
import { candidateReply } from "./fixtures/adjudication.ts";
const mono =
  "This monograph investigates a bounded problem in citizenship. This book examines the changing legal status of a local community.";
const collection =
  "Edited by Jane Example. This volume brings together scholarly essays by multiple contributors on citizenship.";
const p = (text: string, extra: Partial<Passage> = {}): Passage => ({
  id: "scope",
  text,
  location: "Introduction",
  kind: "abstract",
  ...extra,
});
const recognize = (
  text: string,
  m: Partial<PublicationMetadata> = {},
  extra: Partial<Passage> = {},
) => {
  const inv: CandidateRecord[] = [];
  recognizePublicationTypes(engine, inv, { ...metadata, ...m }, [
    p(text, extra),
  ]);
  return inv;
};
const candidate = (inv: CandidateRecord[], id: string) =>
  inv.find((c) => c.id === `genre.${id}`);
for (const creators of [
  ["author: Jane Example"],
  ["author: Jane Example", "author: John Example"],
])
  test(`${creators.length}-author scholarly monograph uses explicit structure`, () => {
    const inv = recognize(mono, { creators });
    const c = candidate(inv, "specialized-monograph")!;
    assert.equal(c.adjudicationStatus, "deterministic");
    assert.deepEqual(
      engine.evaluate({
        publication: metadata.publication,
        decisions: [c.assessment!],
      }).assignedTermIds,
      [c.id],
    );
  });
test("edited scholarly collection bypasses retrieval exclusion with primary corroboration", () => {
  const inv = recognize(collection, { creators: ["editor: Jane Example"] });
  const c = candidate(inv, "edited-scholarly-collection")!;
  assert.equal(c.adjudicationStatus, "deterministic");
  assert.ok(c.protectedAdmission);
  assert.equal(c.rank, Number.MAX_SAFE_INTEGER);
});
test("edition of historical documents is not a collection of research essays", () => {
  const inv = recognize(
    "Edited by Jane Example. This edition of historical letters presents critically edited historical documents.",
    { creators: ["editor: Jane Example"] },
  );
  assert.equal(
    candidate(inv, "documentary-edition")?.structuralEvidence?.outcome,
    "protected",
  );
  assert.notEqual(
    candidate(inv, "edited-scholarly-collection")?.adjudicationStatus,
    "deterministic",
  );
});
test("translation does not change a scholarly work's form", () => {
  const inv = recognize(mono, {
    creators: ["author: Jane Example", "translator: John Example"],
  });
  assert.equal(
    candidate(inv, "specialized-monograph")?.adjudicationStatus,
    "deterministic",
  );
});
test("chapter in an edited collection cannot inherit the volume's form", () => {
  const inv = recognize(collection, {
    itemType: "bookSection",
    container: "Collected research",
  });
  assert.equal(
    candidate(inv, "edited-scholarly-collection")?.structuralEvidence?.outcome,
    "conflicting",
  );
  assert.ok(inv.every((c) => c.adjudicationStatus !== "deterministic"));
});
test("journal article metadata creates no invented genre or book-review assignment", () => {
  const inv = recognize("This article examines citizenship.", {
    itemType: "journalArticle",
  });
  assert.equal(inv.length, 0);
});
test("standalone book review needs focused evaluative judgment", () => {
  const inv = recognize(
    "This review assesses the book's evidence and interpretation.",
    { itemType: "journalArticle" },
  );
  assert.equal(
    candidate(inv, "book-review")?.structuralEvidence?.outcome,
    "protected",
  );
});
const source: NonNullable<Passage["source"]> = {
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
};
test("attached reviews cannot supply their own form to the parent monograph", () => {
  const inv = recognize(mono);
  recognizePublicationTypes(engine, inv, metadata, [
    p("This review assesses the book. " + collection, { source, id: "review" }),
  ]);
  assert.ok(!candidate(inv, "book-review"));
  assert.ok(!candidate(inv, "edited-scholarly-collection"));
  assert.equal(
    candidate(inv, "specialized-monograph")?.adjudicationStatus,
    "deterministic",
  );
});
for (const [id, text] of [
  ["biography", mono + " This biography reconstructs a person's life."],
  [
    "synthetic-history",
    "This book offers an integrative synthesis of substantial historical research.",
  ],
  [
    "historiographical-intervention",
    mono + " This work challenges the established interpretation.",
  ],
] as const)
  test(`${id} requires interpretation and may coexist with monograph`, () => {
    const inv = recognize(text);
    assert.equal(candidate(inv, id)?.structuralEvidence?.outcome, "protected");
    if (text.startsWith(mono))
      assert.equal(
        candidate(inv, "specialized-monograph")?.adjudicationStatus,
        "deterministic",
      );
  });
test("missing and contradictory metadata preserve uncertainty", () => {
  assert.ok(
    recognize("A book about citizenship", { creators: [] }).every(
      (c) => c.adjudicationStatus !== "deterministic",
    ),
  );
  const inv = recognize(collection + " " + mono);
  assert.equal(
    candidate(inv, "edited-scholarly-collection")?.structuralEvidence?.outcome,
    "conflicting",
  );
  assert.equal(
    candidate(inv, "specialized-monograph")?.structuralEvidence?.outcome,
    "conflicting",
  );
  for (const c of inv) {
    c.validationStatus = "accepted";
    c.assessment = {
      termId: c.id,
      status: "direct",
      rationale: "Mock positive",
      evidence: ["scope"],
    };
  }
  enforceGenreConsistency(engine, inv, metadata, [p(collection + " " + mono)]);
  assert.ok(inv.every((c) => c.validationStatus === "withheld"));
});
test("ambiguous editors and tentative attachment roles cannot establish collection", () => {
  assert.notEqual(
    candidate(
      recognize("Edited by Jane Example.", {
        creators: ["editor: Jane Example"],
      }),
      "edited-scholarly-collection",
    )?.adjudicationStatus,
    "deterministic",
  );
  const inv = recognize(
    collection,
    {},
    {
      source: {
        ...source,
        role: "primary",
        roleUncertain: true,
        parentScope: false,
      },
    },
  );
  assert.equal(
    candidate(inv, "edited-scholarly-collection")?.structuralEvidence?.outcome,
    "protected",
  );
});
test("strong structural hypotheses survive zero adaptive allocation and use expected-ID validation", async () => {
  const inv = recognize(
    "Edited by Jane Example. Contributors to a research volume.",
  );
  adaptiveAdmission(
    engine,
    inv,
    metadata,
    [p("Edited by Jane Example. Contributors to a research volume.")],
    { concepts: [], queries: [] },
    { maxCandidates: 32, maxAdditional: 0, perDimension: 0 },
  );
  const c = candidate(inv, "edited-scholarly-collection")!;
  assert.ok(c.admitted && c.protectedAdmission);
  assert.ok(
    planBatches(
      inv,
      engine.vocabulary.facets.map((f) => f.id),
      12,
    )[0]!.plannedIds.includes(c.id),
  );
  const refs = new Set(["scope"]);
  assert.deepEqual(validateBatch({ decisions: [] }, [c.id], refs).missingIds, [
    c.id,
  ]);
  assert.deepEqual(
    validateBatch({ decisions: [{ id: "genre.invented" }] }, [c.id], refs)
      .unknownIds,
    ["genre.invented"],
  );
  const settings = {
    ...proposal().settings,
    contextTokens: 32768,
    generationTokens: 4000,
  };
  const seen: string[][] = [];
  const result = await adjudicate({
    engine,
    metadata,
    passages: [p("Edited by Jane Example. Contributors to a research volume.")],
    inventory: inv,
    temporal: [],
    frames: [],
    budget: new RequestBudget(settings),
    cancel: new Cancellation(),
    usableChars: 30000,
    onProgress: () => {},
    infer: async (messages) => {
      const payload = JSON.parse(messages[1]!.content);
      seen.push(payload.expectedIds);
      return candidateReply(engine, payload, [c.id], "scope");
    },
  });
  assert.ok(seen.flat().includes(c.id));
  assert.ok(
    result.decisions.some((d) => d.termId === c.id && d.status === "direct"),
  );
});
test("real pipeline retains deterministic provenance, unrelated dimensions and compact history", async () => {
  const m = {
    ...metadata,
    title: "Citizenship research",
    abstract: collection,
    creators: ["editor: Jane Example"],
  };
  const settings = {
    ...proposal().settings,
    contextTokens: 32768,
    generationTokens: 4000,
    maxRequests: 8,
  };
  const seen: string[][] = [];
  const client = new LocalModelClient(settings, async (_method, _url, body) => {
    const payload = JSON.parse(
      (body as { messages: { content: string }[] }).messages[1]!.content,
    );
    const response = payload.expectedIds
      ? candidateReply(engine, payload)
      : { concepts: [], queries: [], subjectRanges: [] };
    if (payload.expectedIds) seen.push(payload.expectedIds);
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
  const result = await classifyPublication(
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
    { diagnostics: true },
  );
  assert.ok(
    result.result.assignedTermIds.includes("genre.edited-scholarly-collection"),
  );
  assert.ok(
    result.result.assignedTermIds.every(
      (id) => engine.get(id)!.facet === "genre",
    ),
  );
  assert.ok(!seen.flat().includes("genre.edited-scholarly-collection"));
  const c = candidate(
    result.adjudication!.inventory,
    "edited-scholarly-collection",
  )!;
  assert.match(c.deterministic!, /Parent publication scholarly_structure/);
  assert.equal(c.assignmentSource, "direct");
  const compact = compactProposal(result);
  assert.equal(compact.adjudication, undefined);
  assert.equal(compact.diagnostics, undefined);
  assert.ok(compact.result.assignedTermIds.includes(c.id));
});
test("frontmatter structural evidence is retained as genre-only evidence", () => {
  const ps = makePassages(metadata, {
    source: "epub",
    sections: [
      { id: "front", location: "Title page", kind: "frontmatter", text: mono },
    ],
    extractionMs: 0,
    warnings: [],
    incomplete: false,
  });
  assert.ok(
    ps.some((p) => p.publicationForm && p.text.includes("This monograph")),
  );
});
test("attributed review descriptions nominate parent structure without adopting review form", () => {
  const inv = recognize(
    "The book is an edited scholarly collection of essays by multiple contributors.",
    {},
    { source },
  );
  const c = candidate(inv, "edited-scholarly-collection")!;
  assert.equal(c.structuralEvidence?.outcome, "protected");
  assert.equal(
    c.structuralEvidence?.sources[0]?.relationship,
    "secondary report about parent",
  );
  assert.ok(!candidate(inv, "book-review"));
});
test("contradictory attributed secondary reports block automatic structural claims", () => {
  const inv: CandidateRecord[] = [];
  recognizePublicationTypes(engine, inv, metadata, [
    p(mono),
    p(
      "The book is an edited scholarly collection of essays by multiple contributors.",
      { id: "review", source },
    ),
  ]);
  assert.equal(
    candidate(inv, "specialized-monograph")?.structuralEvidence?.outcome,
    "conflicting",
  );
  assert.ok(inv.every((c) => c.adjudicationStatus !== "deterministic"));
});
test("negated form descriptions and non-scholarly collections require judgment", () => {
  for (const text of [
    "This is not an edited scholarly collection. " + collection,
    "Edited by Jane Example. This volume contains essays by multiple contributors.",
  ]) {
    assert.ok(
      recognize(text).every((c) => c.adjudicationStatus !== "deterministic"),
    );
  }
});
