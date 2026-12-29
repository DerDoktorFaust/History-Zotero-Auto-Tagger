import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { VocabularyEngine } from "../src/vocabulary/engine.ts";
import {
  adjudicate,
  createInventory,
} from "../src/classification/adjudication.ts";
import {
  candidatePassages,
  type Passage,
} from "../src/classification/evidence.ts";
import { validateDecisions } from "../src/classification/responses.ts";
import { retrieveCandidates } from "../src/classification/pipeline.ts";
import {
  mapSupportedPrincipalBins,
  mapSubjectRanges,
} from "../src/classification/chronology.ts";
import {
  LocalModelClient,
  RequestBudget,
  Cancellation,
} from "../src/llm/client.ts";
import { metadata } from "./fixtures/multidimensional.ts";
const engine = new VocabularyEngine(
  readFileSync(
    new URL("../vocabulary/scholarly-vocabulary.json", import.meta.url),
    "utf8",
  ),
);
const facets = engine.vocabulary.facets.map((f) => f.id);
const body = (id: string, text: string): Passage => ({
  id,
  text,
  kind: "body",
  section: id,
  location: id,
});
type Payload = {
  expectedIds: string[];
  checkDimensions: string[];
  evidence: { ref: string; text: string }[];
  dimensions: {
    candidates: {
      id: string;
      evidenceRefs: string[];
      additionalEvidenceRefs?: string[];
      previousJudgment?: unknown;
    }[];
  }[];
};
async function run(
  ids: string[],
  passages: Passage[],
  contextTokens = 8192,
  respond?: (p: Payload, n: number) => object,
  usableChars = 3000,
) {
  const inventory = createInventory(
    engine,
    facets.map((facet) => ({
      facet,
      candidates: ids
        .filter((id) => engine.get(id)!.facet === facet)
        .map((id, i) => ({
          id,
          rank: i + 1,
          score: 10,
          priority: true,
          signals: [],
        })),
    })),
    passages,
    false,
    [],
  );
  const settings = {
    apiBaseURL: "http://127.0.0.1:1234/v1",
    modelIdentifier: "mock",
    contextTokens,
    generationTokens: 1000,
    timeoutSeconds: 30,
    maxRequests: 32,
    maxSeconds: 120,
    thorough: false,
    adjudicationBatchSize: 12,
  };
  const budget = new RequestBudget(settings),
    cancel = new Cancellation(),
    seen: Payload[] = [];
  const client = new LocalModelClient(settings, async (_m, _u, b) => {
    const p: Payload = JSON.parse(
      (b as { messages: { content: string }[] }).messages[1]!.content,
    );
    seen.push(p);
    const raw = respond?.(p, seen.length) ?? {
      decisions: p.expectedIds.map((id) => ({
        id,
        score: 0,
        evidence: [],
        rationale: "No substantive treatment.",
      })),
      checks: p.checkDimensions.map((id) => ({
        id,
        status: "not_applicable",
        rationale: "No relevant investigation.",
      })),
    };
    return {
      status: 200,
      body: {
        choices: [
          { finish_reason: "stop", message: { content: JSON.stringify(raw) } },
        ],
      },
    };
  });
  const result = await adjudicate({
    engine,
    metadata,
    passages,
    inventory,
    temporal: [],
    frames: [],
    budget,
    cancel,
    usableChars,
    onProgress: () => {},
    infer: (m, s) =>
      client.complete(m, budget, cancel, s, undefined, {
        retryMalformed: false,
      }),
  });
  return { ...result, seen };
}

test("candidate-specific strongest argument and model refs survive actual serialized requests, deduplicated", async () => {
  const ps = [
    body("ordinary", "Propaganda and disability recur in the sources."),
    body(
      "argument",
      "We argue that propaganda constructs disability through exclusion from political belonging.",
    ),
  ];
  const r = await run(["subject.propaganda", "subject.disability"], ps);
  const p = r.seen.find((p) => p.expectedIds.length)!;
  assert.equal(p.evidence.filter((p) => p.ref === "argument").length, 1);
  for (const c of r.record.inventory) {
    assert.equal(c.evidenceRefs[0], "argument");
    assert.ok(
      r.record.batches
        .flatMap((b) => b.candidateEvidence)
        .find((e) => e.id === c.id)
        ?.offered.includes("argument"),
    );
    assert.ok(
      p.dimensions
        .flatMap((d) => d.candidates)
        .find((d) => d.id === c.id)
        ?.evidenceRefs.includes("argument"),
    );
  }
  const inventory = createInventory(
    engine,
    [
      {
        facet: "concept",
        candidates: [
          {
            id: "concept.national-belonging",
            rank: 1,
            score: 10,
            priority: true,
            signals: [],
            evidenceRefs: ["semantic"],
          },
        ],
      },
    ],
    [
      body(
        "semantic",
        "We argue that membership depends on the boundaries of the imagined political community.",
      ),
    ],
    false,
    [],
  );
  assert.ok(inventory[0]!.evidenceRefs.includes("semantic"));
  assert.equal(r.record.coverage.decisionCoverageComplete, true);
});

test("context pressure splits candidates without dropping their essential evidence", async () => {
  const ids = [
    "subject.propaganda",
    "subject.disability",
    "subject.exile",
    "concept.citizenship",
  ];
  const ps = ids.flatMap((id, i) =>
    [0, 1].map((j) =>
      body(
        `${i}-${j}`,
        `${engine.get(id)!.label}. ${"Detailed evidence. ".repeat(60)}`,
      ),
    ),
  );
  const r = await run(ids, ps, 4096);
  assert.ok(r.seen.filter((p) => p.expectedIds.length).length > 1);
  for (const b of r.record.batches.filter((b) => b.expectedIds.length))
    for (const c of b.candidateEvidence) {
      assert.ok(c.required.length >= 2);
      assert.ok(c.required.every((ref) => b.evidenceRefs.includes(ref)));
    }
  assert.equal(r.record.coverage.decisionCoverageComplete, true);
});

test("focused positive repair includes original and genuinely new relevant evidence and preserves disagreement", async () => {
  const ps = Array.from({ length: 20 }, (_, i) =>
    body(
      `E${i}`,
      `Propaganda in campaign ${i}. ${"Detailed source discussion. ".repeat(12)}`,
    ),
  );
  const r = await run(
    ["subject.propaganda"],
    ps,
    8192,
    (p) => ({
      decisions: p.expectedIds.map((id) => ({
        id,
        score: p.dimensions
          .flatMap((d) => d.candidates)
          .some((c) => c.previousJudgment)
          ? 0
          : 3,
        evidence: ["E0"],
        rationale: "Substantive propaganda investigation.",
      })),
      checks: p.checkDimensions.map((id) => ({
        id,
        status: "not_applicable",
        rationale: "No relevant scope.",
      })),
    }),
    1500,
  );
  const c = r.record.inventory[0]!;
  assert.equal(c.offered, 2);
  const repair = r.seen.find((p) =>
    p.dimensions.flatMap((d) => d.candidates).some((c) => c.previousJudgment),
  )!;
  assert.deepEqual(repair.expectedIds, [c.id]);
  assert.ok(repair.evidence.some((p) => p.ref === "E0"));
  const extra = repair.dimensions.flatMap((d) => d.candidates)[0]!
    .additionalEvidenceRefs!;
  assert.ok(extra.length);
  assert.ok(
    extra.every(
      (ref) =>
        repair.evidence.some((p) => p.ref === ref) &&
        !r.seen[0]!.evidence.some((p) => p.ref === ref),
    ),
  );
  assert.equal(c.judgment?.score, 3);
  assert.equal(c.history.length, 2);
  assert.match(c.history[1]!.issues.join(" "), /disagrees/);
  assert.equal(c.validationStatus, "withheld");
});

test("single explicit argument supports conceptual inquiry without exact label or multiple citations", () => {
  const ps = [
    body(
      "A",
      "We argue that the boundaries of an imagined political community determine who can claim membership.",
    ),
  ];
  const validated = validateDecisions(
    {
      decisions: [
        {
          id: "concept.national-belonging",
          status: "supported",
          evidence: ["A"],
          rationale: "Political membership structures the argument.",
        },
      ],
      missing: [],
      queries: [],
    },
    engine,
    new Set(["concept.national-belonging"]),
    ps,
  );
  assert.equal(validated.decisions[0]!.status, "direct");
  assert.equal(candidatePassages(ps, ["membership"])[0]!.id, "A");
});

test("method and discipline require practice or orientation, not source provenance even with real citations", () => {
  const ps = [
    body("A", "This chapter analyzes physical leaflets and literary journals."),
    body("B", "The sources include printed documents and literary texts."),
  ];
  const classify = (
    id: string,
    relationship: string,
    explanation: string,
    passages = ps,
  ) =>
    validateDecisions(
      {
        decisions: [
          {
            id,
            status: "supported",
            evidence: passages.map((p) => p.id),
            rationale: "The cited evidence establishes scholarly practice.",
            scholarly: { relationship, explanation },
          },
        ],
        missing: [],
        queries: [],
      },
      engine,
      new Set([id]),
      passages,
    ).decisions[0]!.status;
  assert.equal(
    classify(
      "method.material-culture-studies",
      "source_material_only",
      "The author uses leaflets and journals as sources.",
    ),
    "uncertain",
  );
  assert.equal(
    classify(
      "method.material-culture-studies",
      "employed",
      "The author analyzes physical leaflets and literary journals.",
    ),
    "uncertain",
  );
  assert.equal(
    classify(
      "discipline.literature",
      "source_material_only",
      "Literary journals supply historical evidence.",
    ),
    "uncertain",
  );
  assert.equal(
    classify(
      "method.material-culture-studies",
      "employed",
      "Physical form and circulation are treated as constitutive of political meaning.",
      [
        body(
          "C",
          "We argue that the leaflets' physical form and circulation shaped political meaning, employing a material culture approach.",
        ),
      ],
    ),
    "direct",
  );
});

test("calendar retrieval excludes fuzzy and unobserved model calendar hypotheses", () => {
  const ps = [
    body(
      "A",
      "This chapter investigates propaganda during the Second World War. Background 2020–2021. Published 1990–1995.",
    ),
  ];
  const ids = retrieveCandidates(
    engine,
    {
      ...metadata,
      title: "Wartime propaganda",
      abstract: "",
      publicationDate: "2025",
    },
    ps,
    {
      concepts: [{ facet: "chronology", concept: "2020s", uncertain: false }],
      queries: ["21st Century BCE"],
    },
  );
  assert.deepEqual(
    ids.filter((id) => engine.get(id)!.facet === "chronology"),
    [],
  );
});

test("verified decade survives uncertain exact endpoints, while uncertain principal scope does not", () => {
  const ps = [
    body(
      "A",
      "In 1942 national propaganda represented disability as a political threat. The analysis follows injured bodies and the political projects that shaped their national meaning.",
    ),
    body(
      "B",
      "National propaganda in 1944 connected disability to national identity. These campaigns are principal objects of investigation rather than passing background.",
    ),
  ];
  const row = {
    range: "1939–1945",
    role: "principal",
    basis: "synthesized",
    certainty: "uncertain",
    scopeCertainty: "confident",
    rationale:
      "Substantive wartime propaganda is the principal historical investigation.",
    evidence: ["A", "B"],
  };
  assert.deepEqual(mapSubjectRanges([row], engine, ps).decisions, []);
  const bins = mapSupportedPrincipalBins(
    [row],
    engine,
    ps,
    "National propaganda and disability",
  ).decisions;
  assert.deepEqual(
    bins.map((d) => d.termId),
    ["chrono.1940s"],
  );
  assert.deepEqual(
    mapSupportedPrincipalBins(
      [{ ...row, scopeCertainty: "uncertain" }],
      engine,
      ps,
      "National propaganda and disability",
    ).decisions,
    [],
  );
});

test("diagnostics distinguish absent evidence from evidence blocked by context", async () => {
  const none = await run(
    ["subject.propaganda"],
    [body("A", "Unrelated matter.")],
  );
  assert.equal(none.record.inventory[0]!.evidenceState, "none_retrieved");
  const blocked = await run(
    ["subject.propaganda"],
    [body("huge", `Propaganda ${"evidence ".repeat(3000)}`)],
    4096,
  );
  assert.equal(blocked.record.inventory[0]!.evidenceState, "resource_excluded");
  assert.equal(blocked.record.inventory[0]!.offered, 0);
  assert.equal(blocked.record.coverage.decisionCoverageComplete, false);
});
