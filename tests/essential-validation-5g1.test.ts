import assert from "node:assert/strict";
import { test } from "node:test";
import { engine, metadata, proposal } from "./fixtures/batch.ts";
import { protectEssentialCandidates } from "../src/classification/essential.ts";
import {
  corroboratePerson,
  personIdentityRefs,
} from "../src/classification/identity.ts";
import {
  addGenreHypotheses,
  publicationForm,
} from "../src/classification/genre.ts";
import { makePassages, type Passage } from "../src/classification/evidence.ts";
import {
  adjudicate,
  createInventory,
  planBatches,
  candidateCoverage,
} from "../src/classification/adjudication.ts";
import { adaptiveAdmission } from "../src/classification/adaptive.ts";
import {
  mapSupportedPrincipalBins,
  calendarScopeFallback,
  observedSubjectYears,
} from "../src/classification/chronology.ts";
import { classificationCompletion } from "../src/classification/completion.ts";
import { BatchQueue, type Batch } from "../src/batch.ts";
import { batchMetrics } from "../src/batch-reports.ts";
import {
  Cancellation,
  LocalModelClient,
  RequestBudget,
} from "../src/llm/client.ts";

const passage = (
  id: string,
  text: string,
  extra: Partial<Passage> = {},
): Passage => ({ id, text, location: id, kind: "body", ...extra });
const items = (ids: string[], ps: Passage[]) =>
  createInventory(
    engine,
    engine.vocabulary.facets.map((f) => ({
      facet: f.id,
      candidates: ids
        .filter((id) => engine.get(id)?.facet === f.id)
        .map((id, i) => ({
          id,
          rank: i + 1,
          score: 1,
          priority: false,
          signals: [],
        })),
    })),
    ps,
    false,
    [],
  );
const emptyAnalysis = { concepts: [], queries: [] };
async function judge(
  inv: ReturnType<typeof items>,
  ps: Passage[],
  score = 3,
  refs = ["scope"],
  maxRequests = 8,
) {
  const settings = {
    ...proposal().settings,
    contextTokens: 32768,
    generationTokens: 4000,
    maxRequests,
    adjudicationBatchSize: 12,
  };
  const budget = new RequestBudget(settings),
    cancel = new Cancellation();
  const seen: string[][] = [];
  const client = new LocalModelClient(settings, async (_m, _u, body) => {
    const payload = JSON.parse(
      (body as { messages: { content: string }[] }).messages[1]!.content,
    );
    seen.push(payload.expectedIds);
    return {
      status: 200,
      body: {
        choices: [
          {
            finish_reason: "stop",
            message: {
              content: JSON.stringify({
                decisions: payload.expectedIds.map((id: string) => ({
                  id,
                  score,
                  evidence: score ? refs : [],
                  rationale: "Substantive central historical investigation.",
                })),
                checks: payload.checkDimensions.map((id: string) => ({
                  id,
                  status: "not_applicable",
                  rationale: "No applicable subjects.",
                })),
              }),
            },
          },
        ],
      },
    };
  });
  const result = await adjudicate({
    engine,
    metadata,
    passages: ps,
    inventory: inv,
    temporal: [],
    frames: [],
    budget,
    cancel,
    usableChars: 30000,
    onProgress: () => {},
    infer: (m, s, _e, o) =>
      client.complete(m, budget, cancel, s, o, { retryMalformed: false }),
  });
  return { ...result, seen };
}

test("strong title/abstract candidates survive saturated admission and are scheduled before ordinary facets", async () => {
  const ps = [
    passage("title", "John Locke and political thought", { kind: "title" }),
    passage(
      "abstract",
      "This study examines propaganda as its principal subject.",
      { kind: "abstract" },
    ),
  ];
  const ordinary = engine
    .facet("subject")
    .slice(0, 18)
    .map((t) => t.id);
  const inv = items(ordinary, ps);
  protectEssentialCandidates(engine, inv, metadata, ps, emptyAnalysis);
  adaptiveAdmission(engine, inv, metadata, ps, emptyAnalysis, {
    maxCandidates: 32,
    maxAdditional: 0,
    perDimension: 0,
  });
  const person = inv.find((c) => c.id === "person.john-locke")!;
  assert.ok(
    person.admitted &&
      person.protectedAdmission?.evidenceRefs.includes("title"),
  );
  const batches = planBatches(
    inv,
    engine.vocabulary.facets.map((f) => f.id),
    2,
  );
  const flattened = batches.flatMap((b) => b.plannedIds);
  assert.ok(flattened.indexOf(person.id) < flattened.indexOf(ordinary[0]!));
  const result = await judge(inv, ps, 0, [], 1);
  assert.ok(result.seen[0]!.includes(person.id));
  assert.equal(person.assessment?.status, "rejected");
  assert.ok(
    !result.decisions.some(
      (d) => d.termId === person.id && d.status === "direct",
    ),
  );
});

test("principal-subject protection requires documentary corroboration; ungrounded analysis does not suffice", () => {
  const ps = [
    passage(
      "scope",
      "This book examines propaganda and its political uses as the principal historical object of investigation.",
    ),
  ];
  const inv = items([], ps);
  protectEssentialCandidates(engine, inv, metadata, ps, {
    concepts: [
      {
        facet: "subject",
        concept: "Propaganda",
        uncertain: false,
        evidence: ["scope"],
      },
      {
        facet: "person",
        concept: "John Locke",
        uncertain: false,
        evidence: ["missing"],
      },
    ],
    queries: [],
  });
  assert.ok(inv.find((c) => c.id === "subject.propaganda")?.protectedAdmission);
  assert.ok(!inv.find((c) => c.id === "person.john-locke"));
});

test("a central surname judgment receives independently verified full-name evidence with provenance", async () => {
  const ps = [
    passage(
      "identity",
      "John Locke is the principal person investigated by this historical biography.",
    ),
    passage(
      "scope",
      "This book examines Locke's political activities and historical influence through a sustained biographical investigation.",
      { researchScope: true },
    ),
  ];
  const inv = items(["person.john-locke"], ps);
  const result = await judge(inv, ps);
  const c = inv[0]!;
  assert.equal(c.validationStatus, "accepted");
  assert.deepEqual(c.identityCorroboration, {
    source: "verified source inventory",
    addedRefs: ["identity"],
  });
  assert.ok(c.assessment?.evidence.some((e) => e.startsWith("identity —")));
  assert.deepEqual(c.judgment?.evidence, ["scope"]);
  assert.equal(result.record.coverage.withheldPositive, 0);
});

test("identity corroboration accepts typographic OCR normalization but rejects fuzzy, absent and semantic-only identities", async () => {
  const id = "person.john-locke";
  const ps = [
    passage("identity", "John Loc-\nke is the subject of this book."),
    passage("scope", "This study examines Locke's political influence.", {
      researchScope: true,
    }),
  ];
  assert.deepEqual(personIdentityRefs(engine, id, ps), ["identity"]);
  assert.equal(corroboratePerson(engine, id, ["scope"], ps).valid, true);
  assert.equal(
    corroboratePerson(
      engine,
      id,
      ["scope"],
      [passage("bad", "John L0cke"), ps[1]!],
    ).valid,
    false,
  );
  const absent = [
    passage(
      "scope",
      "This study examines political activities and influence through sustained historical investigation.",
      { researchScope: true },
    ),
  ];
  for (const passages of [absent, [ps[0]!, ...absent]]) {
    const inv = items([id], passages);
    await judge(inv, passages);
    assert.equal(inv[0]!.validationStatus, "withheld");
  }
});

test("competing securely named people do not allow ambiguous approved short names", () => {
  const id = "person.napoleon-bonaparte";
  const ps = [
    passage("full", "Napoleon Bonaparte and Napoleon III are compared."),
    passage("short", "This study examines Napoleon's political rule."),
  ];
  assert.equal(corroboratePerson(engine, id, ["short"], ps).valid, false);
});

test("primary front-matter editors override misleading creator roles for admission without proving a collection alone", async () => {
  const ps = makePassages(metadata, {
    source: "epub",
    sections: [
      {
        id: "titlepage",
        location: "Title page",
        kind: "frontmatter",
        text: "Political Structures\nEdited by Alice Example and Bruno Example",
      },
      {
        id: "contents",
        location: "Contents",
        kind: "contents",
        text: "Contents\nContributors\nIndependent chapters by several authors",
      },
    ],
    extractionMs: 0,
    warnings: [],
    incomplete: false,
  });
  const editorial = ps.find((p) => p.publicationForm)!;
  assert.ok(editorial && editorial.kind === "item-type");
  const inv = items([], ps);
  addGenreHypotheses(engine, inv, metadata, ps);
  protectEssentialCandidates(engine, inv, metadata, ps, emptyAnalysis);
  const c = inv.find((c) => c.id === "genre.edited-scholarly-collection")!;
  assert.ok(c.admitted && c.protectedAdmission);
  assert.ok(c.evidenceRefs.includes(editorial.id));
  assert.equal(publicationForm(metadata, ps), "edited_collection");
  assert.equal(publicationForm(metadata, [editorial]), "uncertain");
  await judge(inv, ps, 0, []);
  assert.ok(c.offered);
  assert.equal(c.validationStatus, "not_required");
});

test("review attachment editorial cues and parent collections do not establish the primary publication form", () => {
  const ps = [
    passage("review", "Edited by Alice Example; multiple contributors.", {
      strategic: true,
      source: {
        id: 2,
        libraryID: 1,
        key: "R",
        title: "Review",
        format: "pdf",
        role: "review",
        roleUncertain: false,
        contextual: true,
        attribution: "parent_publication",
        retrievalEligible: true,
        practiceAttribution: false,
        parentScope: false,
      },
    }),
  ];
  const inv = items([], ps);
  addGenreHypotheses(engine, inv, metadata, ps);
  protectEssentialCandidates(engine, inv, metadata, ps, emptyAnalysis);
  assert.equal(publicationForm(metadata, ps), "uncertain");
  assert.ok(!inv.some((c) => c.protectedAdmission));
  assert.equal(
    publicationForm({ ...metadata, itemType: "bookSection" }, [
      passage("front", "Edited by Alice; multiple contributors", {
        strategic: true,
      }),
    ]),
    "uncertain",
  );
});

for (const era of ["BCE", "CE"] as const)
  test(`short ${era} years establish only independently corroborated principal bins despite uncertain endpoints`, () => {
    const range = era === "BCE" ? "90–10 BCE" : "10–90 CE";
    const ps = [
      passage(
        "a",
        `This book examines imperial politics in ${era} 44 through a sustained investigation of political institutions and their transformation.`,
        { researchScope: true },
      ),
      passage(
        "b",
        `This study examines imperial politics in 31 ${era} and reconstructs changing institutions through a substantial historical investigation.`,
        { researchScope: true },
      ),
    ];
    const result = mapSupportedPrincipalBins(
      [
        {
          range,
          role: "principal",
          certainty: "uncertain",
          scopeCertainty: "confident",
          rationale: "Secure principal scope, uncertain boundaries.",
          evidence: ["a", "b"],
        },
      ],
      engine,
      ps,
      "Imperial politics",
    );
    const id = era === "BCE" ? "chrono.1st-century-bce" : "chrono.1st-century";
    assert.deepEqual(
      result.decisions.map((d) => d.termId),
      [id],
    );
    assert.ok(observedSubjectYears(ps).includes("44"));
    assert.match(result.decisions[0]!.rationale, /endpoints.*unverified/);
    const incidental = ps.map((p) => ({
      ...p,
      text: p.text.replace(
        /This (?:book|study) examines imperial politics/iu,
        "Sources dated",
      ),
    }));
    assert.equal(
      mapSupportedPrincipalBins(
        [
          {
            range,
            role: "principal",
            scopeCertainty: "confident",
            rationale: "Secure principal scope, uncertain boundaries.",
            evidence: ["a", "b"],
          },
        ],
        engine,
        incidental,
        "Imperial politics",
      ).decisions.length,
      0,
    );
  });

test("cross-era period bounds permit independent century verification without filling missing centuries", () => {
  const ps = [
    passage(
      "a",
      "This study examines imperial politics in 14 CE and 31 CE through a sustained historical investigation of political institutions.",
      { researchScope: true },
    ),
    passage(
      "b",
      "This study examines imperial politics in 27 CE and 44 CE through a sustained historical investigation of political institutions.",
      { researchScope: true },
    ),
  ];
  const proof = [
    {
      id: "period.roman-imperial-period",
      score: 3 as const,
      evidence: ["a", "b"],
    },
  ];
  assert.deepEqual(
    calendarScopeFallback(engine, ps, [], proof).decisions.map((d) => d.termId),
    ["chrono.1st-century"],
  );
  assert.equal(
    calendarScopeFallback(engine, [], [], proof).decisions.length,
    0,
  );
  assert.equal(
    calendarScopeFallback(
      engine,
      ps.map((p) => ({
        ...p,
        text: p.text.replace(
          "This study examines imperial politics",
          "Sources dated",
        ),
      })),
      [],
      proof,
    ).decisions.length,
    0,
  );
});

function completeProposal() {
  const p = proposal();
  p.result.dimensions = engine.vocabulary.facets.map((f) => ({
    id: f.id,
    status: "not_applicable",
    evaluated: true,
    valid: true,
    selectedTermIds: [],
    rationale: "Evaluated with no applicable terms.",
    evidence: [],
    issues: [],
    queries: [],
  }));
  return p;
}
test("batch outcomes distinguish success, notices, review, incomplete and failure while preserving diagnostics", async () => {
  const outcomes = Array.from({ length: 4 }, completeProposal);
  outcomes[1]!.warnings = [
    "Representative document coverage is incomplete.",
    "Some retrieved candidates were not presented within the per-dimension/context budget.",
  ];
  outcomes[2]!.result.dimensions![0]!.valid = false;
  outcomes[2]!.result.dimensions![0]!.status = "unresolved";
  outcomes[3]!.adjudication = {
    version: 1,
    inventory: [],
    batches: [],
    coverage: candidateCoverage(items(["person.john-locke"], [])),
    validationMs: 0,
    adjudicationMs: 0,
    preparationMs: 0,
  };
  assert.deepEqual(outcomes.map(classificationCompletion), [
    "Completed",
    "Completed with notices",
    "Completed with unresolved issues",
    "Incomplete",
  ]);
  const b: Batch = {
    version: 1,
    id: "mock",
    timestamp: "mock",
    pluginVersion: "mock",
    rejected: [],
    elapsedMs: 0,
    finished: false,
    entries: Array.from({ length: 5 }, (_, id) => ({
      id,
      libraryID: 1,
      key: `I${id}`,
      title: "Synthetic",
      status: "Queued",
      applied: 0,
    })),
  };
  await new BatchQueue(
    b,
    async () => {},
    () => {},
  ).execute(async (e) => {
    if (e.id === 4) throw new Error("mock processing failure");
    e.proposal = outcomes[e.id];
  });
  assert.deepEqual(
    b.entries.map((e) => e.status),
    [
      "Completed",
      "Completed with notices",
      "Completed with unresolved issues",
      "Incomplete",
      "Failed",
    ],
  );
  assert.equal(b.entries[1]!.proposal!.warnings.length, 2);
  const metrics = batchMetrics(b, engine);
  assert.deepEqual(
    [
      metrics.successful,
      metrics.notices,
      metrics.partial,
      metrics.incomplete,
      metrics.failed,
    ],
    [3, 1, 1, 1, 1],
  );
});

test("surname titles are protected only with unambiguous full-name publication evidence", () => {
  const ps = [
    passage("title", "Locke: A political biography", { kind: "title" }),
    passage(
      "full",
      "John Locke is examined as the principal historical subject of this scholarly biography.",
    ),
  ];
  const inv = items([], ps);
  protectEssentialCandidates(engine, inv, metadata, ps, emptyAnalysis);
  assert.ok(inv.find((c) => c.id === "person.john-locke")?.protectedAdmission);
  const absent = items([], [ps[0]!]);
  protectEssentialCandidates(engine, absent, metadata, [ps[0]!], emptyAnalysis);
  assert.ok(!absent.find((c) => c.id === "person.john-locke"));
});

test("independent ancient centuries are partitioned without inferring intervening bins or bare short numbers", () => {
  const ps = [
    passage(
      "a",
      "This study examines imperial politics in 14 CE and 220 CE and reconstructs the political institutions as substantive historical subjects.",
      { researchScope: true },
    ),
    passage(
      "b",
      "This study examines imperial politics in 27 CE and 240 CE and reconstructs the political institutions as substantive historical subjects.",
      { researchScope: true },
    ),
  ];
  const proof = [
    {
      id: "period.roman-imperial-period",
      score: 3 as const,
      evidence: ["a", "b"],
    },
  ];
  assert.deepEqual(
    calendarScopeFallback(engine, ps, [], proof).decisions.map((d) => d.termId),
    ["chrono.1st-century", "chrono.3rd-century"],
  );
  const bare = ps.map((p) => ({
    ...p,
    text: p.text.replace(/ CE/gu, "").replace(/(?:220|240)/gu, "50"),
  }));
  assert.equal(
    calendarScopeFallback(engine, bare, [], proof).decisions.length,
    0,
  );
});

test("local era markers keep mixed BCE/CE citations from grounding the wrong century", async () => {
  const { validateDecisions } = await import(
    "../src/classification/responses.ts"
  );
  const ps = [
    passage(
      "scope",
      "This study examines political life in 44 BCE and AD 117 as distinct historical subjects.",
      { researchScope: true },
    ),
  ];
  const check = (id: string) =>
    validateDecisions(
      {
        decisions: [
          {
            id,
            status: "supported",
            rationale: "Explicit historical scope.",
            evidence: ["scope"],
          },
        ],
        missing: [],
        queries: [],
      },
      engine,
      new Set([id]),
      ps,
    ).decisions[0]!.status;
  assert.equal(check("chrono.1st-century-bce"), "direct");
  assert.equal(check("chrono.2nd-century"), "direct");
  assert.equal(check("chrono.2nd-century-bce"), "uncertain");
});

test("a protected packet shares spare capacity with ordinary candidates", () => {
  const ps = [passage("title", "John Locke", { kind: "title" })];
  const inv = items(["subject.propaganda"], ps);
  protectEssentialCandidates(engine, inv, metadata, ps, emptyAnalysis);
  const planned = planBatches(
    inv,
    engine.vocabulary.facets.map((f) => f.id),
    12,
  );
  assert.equal(planned.length, 1);
  assert.deepEqual(planned[0]!.plannedIds, [
    "person.john-locke",
    "subject.propaganda",
  ]);
});
