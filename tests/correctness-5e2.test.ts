import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { VocabularyEngine } from "../src/vocabulary/engine.ts";
import {
  adaptiveAdmission,
  readAdmissionLimits,
  defaultAdmissionLimits,
} from "../src/classification/adaptive.ts";
import { addGenreHypotheses, genreRole } from "../src/classification/genre.ts";
import {
  createInventory,
  adjudicate,
  adjudicationSchema,
  validateBatch,
} from "../src/classification/adjudication.ts";
import { scholarlySupport } from "../src/classification/scholarly.ts";
import { validateDecisions } from "../src/classification/responses.ts";
import {
  calendarScopeFallback,
  calendarAssessments,
  mapSubjectRanges,
  observedCalendarExpressions,
} from "../src/classification/chronology.ts";
import {
  fuseRankings,
  type SemanticMatches,
} from "../src/semantic/retrieval.ts";
import {
  Cancellation,
  RequestBudget,
  LocalModelClient,
} from "../src/llm/client.ts";
import { newProfile } from "../src/llm/profiles.ts";
import type { Passage } from "../src/classification/evidence.ts";
import type {
  ClassificationDiagnostics,
  CandidateRanking,
} from "../src/classification/trace.ts";
import { metadata } from "./fixtures/multidimensional.ts";

const engine = new VocabularyEngine(
  readFileSync(
    new URL("../vocabulary/scholarly-vocabulary.json", import.meta.url),
    "utf8",
  ),
);
const meta = {
  ...metadata,
  title: "Comparative institutions and social change",
  abstract: "",
  itemType: "book",
};
const body = (id: string, text: string): Passage => ({
  id,
  text,
  kind: "body",
  section: id,
  location: id,
});
const prose =
  "The investigation examines political institutions, social differences and the distribution of rights within their historical setting, comparing evidence and explaining changes across communities.";
function ranked(
  ids: string[],
  priority = false,
  offset = 0,
): CandidateRanking[] {
  return engine.vocabulary.facets.map((f) => ({
    facet: f.id,
    candidates: ids
      .filter((id) => engine.get(id)!.facet === f.id)
      .map((id, i) => ({
        id,
        rank: i + 1 + offset,
        score: 50 - i,
        priority,
        signals: [],
      })),
  }));
}
function validate(
  id: string,
  ps: Passage[],
  relationship = "not_applicable",
  explanation = "",
) {
  return validateDecisions(
    {
      decisions: [
        {
          id,
          status: "supported",
          rationale:
            "Substantive scholarly purpose established by the cited evidence.",
          evidence: ps.map((p) => p.id),
          scholarly: { relationship, explanation },
        },
      ],
      missing: [],
      queries: [],
    },
    engine,
    new Set([id]),
    ps,
  );
}

test("adaptive evidence admits beyond a facet baseline while retaining lexical and independent semantic admissions", () => {
  const ids = engine.vocabulary.terms
    .filter((t) => t.facet === "geography")
    .slice(0, 8)
    .map((t) => t.id);
  const ps = [
    body(
      "scope",
      `This book examines ${engine.get(ids[7]!)!.label} as a substantive part of its comparative historical investigation. ${prose}`,
    ),
    body(
      "semantic",
      `This study examines the changing place of political institutions across historical communities. ${prose}`,
    ),
  ];
  const sem: SemanticMatches = new Map(
    ids
      .slice(5, 7)
      .map((id) => [
        id,
        { id, score: 0.9, evidence: [{ ref: "semantic", score: 0.9 }] },
      ]),
  );
  // Named semantic hypotheses need literal identity evidence as before.
  ps[1]!.text += ` ${ids
    .slice(5, 7)
    .map((id) => engine.get(id)!.label)
    .join(" and ")} are treated substantively.`;
  const lex = ranked(ids),
    inventory = createInventory(
      engine,
      fuseRankings(engine, lex, sem, ps),
      ps,
      false,
      [],
    );
  const protectedIds = inventory.filter((c) => c.admitted).map((c) => c.id);
  const result = adaptiveAdmission(
    engine,
    inventory,
    meta,
    ps,
    { concepts: [], queries: [] },
    { maxCandidates: 32, maxAdditional: 1, perDimension: 1 },
  );
  assert.equal(result.additional, 1);
  assert.ok(
    protectedIds.every((id) => inventory.find((c) => c.id === id)!.admitted),
  );
  assert.ok(inventory.find((c) => c.id === ids[7])!.adaptive?.admitted);
  assert.equal(
    inventory.find((c) => c.id === ids[7])!.admissionRoute,
    "adaptive",
  );
  assert.equal(inventory.filter((c) => c.semanticExpansion).length, 2);
  assert.ok(
    inventory
      .find((c) => c.id === ids[7])!
      .requiredEvidenceRefs?.includes("scope"),
  );
});

test("distinct substantive sections can expand a monograph; isolated mentions, publication place and occurrence-only repetition cannot", () => {
  const id = "geo.italy",
    label = engine.get(id)!.label;
  const ps = [0, 1, 2].map((i) =>
    body(
      `P${i}`,
      `${label} forms part of the comparative discussion in section ${i}. ${prose}`,
    ),
  );
  const make = () =>
    createInventory(engine, ranked([id], false, 20), ps, false, []);
  const strong = make();
  adaptiveAdmission(engine, strong, meta, ps, { concepts: [], queries: [] });
  assert.ok(strong[0]!.admitted);
  const repeated = ps.map((p) => ({ ...p, text: `${label}. ${prose}` }));
  const weak = make();
  adaptiveAdmission(
    engine,
    weak,
    { ...meta, publicationPlace: label },
    repeated,
    { concepts: [], queries: [] },
  );
  assert.equal(weak[0]!.admitted, false);
  const incidental = make();
  adaptiveAdmission(
    engine,
    incidental,
    { ...meta, publicationPlace: label },
    [
      body("A", "An unrelated passing reference."),
      body("B", "A second unrelated reference."),
    ],
    { concepts: [], queries: [] },
  );
  assert.equal(incidental[0]!.admitted, false);
  assert.match(incidental[0]!.adaptive!.reason, /Insufficient/);
});

test("adaptive global/per-facet limits never evict protected candidates, and exclusions explain resource limits", () => {
  const ids = engine.vocabulary.terms
    .filter((t) => t.facet === "subject")
    .slice(0, 35)
    .map((t) => t.id);
  const ps = [
    body(
      "A",
      `This study examines ${ids.map((id) => engine.get(id)!.label).join(", ")} in a comparative investigation. ${prose}`,
    ),
  ];
  const inv = createInventory(engine, ranked(ids, true), ps, false, []);
  const out = adaptiveAdmission(
    engine,
    inv,
    meta,
    ps,
    { concepts: [], queries: [] },
    { maxCandidates: 32, maxAdditional: 2, perDimension: 1 },
  );
  assert.equal(inv.filter((c) => c.admitted).length, 35);
  assert.equal(out.protectedOverBudget, true);
  assert.equal(out.additional, 0);
  const candidate = createInventory(
    engine,
    ranked([ids[0]!], false, 30),
    ps,
    false,
    [],
  );
  adaptiveAdmission(
    engine,
    candidate,
    meta,
    ps,
    { concepts: [], queries: [] },
    { ...defaultAdmissionLimits, maxAdditional: 0 },
  );
  assert.equal(candidate[0]!.admitted, false);
  assert.match(candidate[0]!.adaptive!.reason, /budget exhausted or disabled/);
  assert.deepEqual(
    readAdmissionLimits({ get: () => undefined }),
    defaultAdmissionLimits,
  );
});

test("source-grounded principal analysis can justify conceptual admission without exact-label matching", () => {
  const id = engine.vocabulary.terms.find((t) => t.facet === "concept")!.id;
  const ps = [body("A", prose)],
    inventory = createInventory(engine, ranked([id], false, 50), ps, false, []);
  adaptiveAdmission(engine, inventory, meta, ps, {
    concepts: [
      {
        facet: "concept",
        concept: engine.get(id)!.label,
        uncertain: false,
        evidence: ["A"],
      },
    ],
    queries: [],
  });
  assert.ok(inventory[0]!.adaptive?.admitted);
  assert.match(inventory[0]!.adaptive!.reason, /principal subject analysis/);
});

test("publication metadata retrieves focused genre hypotheses but cannot establish a genre alone", () => {
  const ps: Passage[] = [
    { id: "type", kind: "item-type", location: "Metadata", text: "book" },
    body(
      "intro",
      `This book investigates a bounded problem using original evidence and a sustained historical argument. ${prose}`,
    ),
  ];
  const inv = createInventory(engine, [], ps, false, []);
  addGenreHypotheses(engine, inv, meta, ps);
  adaptiveAdmission(engine, inv, meta, ps, { concepts: [], queries: [] });
  const focused = inv.find(
    (c) => genreRole(engine.get(c.id)!) === "focused_research",
  )!;
  assert.ok(focused?.admitted && focused.genreGuidance);
  assert.ok(focused.requiredEvidenceRefs?.includes("intro"));
  assert.equal(validate(focused.id, ps).decisions[0]!.status, "direct");
  assert.equal(
    validate(focused.id, [
      ps[0]!,
      {
        id: "title",
        kind: "title",
        location: "Metadata",
        text: "A history of institutions",
      },
    ]).decisions[0]!.status,
    "uncertain",
  );
  const empty = createInventory(engine, [], [ps[0]!], false, []);
  addGenreHypotheses(engine, empty, meta, [ps[0]!]);
  assert.equal(empty.length, 0);
});

test("historical narrative and chapter scope do not establish survey purpose; explicit broad-overview purpose can", () => {
  const survey = engine.vocabulary.terms.find(
    (t) => genreRole(t) === "overview",
  )!.id;
  const ps = [
    body(
      "A",
      `This chapter investigates a bounded administrative case using archival sources. ${prose}`,
    ),
    body(
      "B",
      `Events unfolded across several regions during a period of war and social conflict. ${prose}`,
    ),
  ];
  assert.equal(validate(survey, ps).decisions[0]!.status, "uncertain");
  const overview: Passage = {
    id: "abstract",
    kind: "abstract",
    location: "Metadata",
    text: "This book provides a broad introductory overview of changes in historical institutions for students and general readers.",
  };
  assert.equal(validate(survey, [overview]).decisions[0]!.status, "direct");
  const inv = createInventory(engine, [], ps, false, []);
  addGenreHypotheses(engine, inv, { ...meta, itemType: "bookSection" }, ps);
  assert.ok(inv.some((c) => c.genreGuidance?.role === "bounded_case"));
});

test("scholarly schema, parser and validator share positive relationships and preserve incompatible judgments", () => {
  const id = "discipline.artificial-intelligence",
    method = "method.historical-comparison";
  const schema = adjudicationSchema([id, method], ["A"]);
  const items = schema.properties.decisions.items;
  assert.deepEqual(items.required, [
    "id",
    "score",
    "evidence",
    "rationale",
    "scholarly",
  ]);
  assert.ok(!("anyOf" in items));
  assert.ok(
    items.properties.scholarly.properties.relationship.enum.includes(
      "substantive_evaluation",
    ),
  );
  const raw = {
    decisions: [
      {
        id,
        score: 3,
        evidence: ["A"],
        rationale: "A substantive disciplinary orientation.",
        scholarly: {
          relationship: "employed",
          explanation:
            "The work is a sustained theoretical study of this field.",
        },
      },
    ],
  };
  const parsed = validateBatch(raw, [id], new Set(["A"]));
  assert.equal(parsed.valid.get(id)!.scholarly!.relationship, "employed");
  assert.equal(
    scholarlySupport("discipline", parsed.valid.get(id)!.scholarly).valid,
    false,
  );
  assert.ok(
    scholarlySupport("discipline", parsed.valid.get(id)!.scholarly).repairable,
  );
});

test("substantive methodological evaluation and theoretical engagement can support orientation; source-only and unsupported relationships cannot", () => {
  const ps = [
    body(
      "A",
      "This study evaluates competing computational models through a defined experimental protocol, assessing scholarly validity and methodological limitations rather than merely using their outputs.",
    ),
    body(
      "B",
      "Independent experimental results assess the strengths and limitations of computational research approaches, their epistemological assumptions and the reliability of model-supported interpretations.",
    ),
  ];
  for (const rel of [
    "disciplinary_orientation",
    "theoretical_engagement",
    "substantive_evaluation",
    "evaluated",
  ])
    assert.equal(
      validate(
        "discipline.artificial-intelligence",
        ps,
        rel,
        "The work systematically assesses the field's methods and their epistemological limitations.",
      ).decisions[0]!.status,
      "direct",
    );
  for (const rel of [
    "employed",
    "not_applicable",
    "discussed",
    "incidental_discussion",
    "invented",
  ])
    assert.equal(
      validate(
        "discipline.artificial-intelligence",
        ps,
        rel,
        "The work systematically assesses the field's methods and their epistemological limitations.",
      ).decisions[0]!.status,
      "uncertain",
    );
  assert.equal(
    validate(
      "discipline.literature",
      ps,
      "substantive_evaluation",
      "The author analyzes literary journals.",
    ).decisions[0]!.status,
    "uncertain",
  );
  assert.equal(
    scholarlySupport("method", {
      relationship: "substantive_evaluation",
      explanation:
        "The chapter systematically assesses a research approach and explains its limits.",
    }).valid,
    true,
  );
  assert.equal(
    scholarlySupport("method", {
      relationship: "mention",
      explanation: "The approach is only mentioned in passing.",
    }).valid,
    false,
  );
});

interface RequestPayload {
  expectedIds: string[];
  checkDimensions: string[];
  dimensions: {
    candidates: { previousJudgment?: unknown; repairKind?: string }[];
  }[];
  evidence: { ref: string }[];
}
async function adjudication(
  ids: string[],
  ps: Passage[],
  answer: (p: RequestPayload, n: number) => unknown[],
  ranges?: unknown[],
  priority = true,
) {
  const settings = {
    ...newProfile("mock"),
    modelIdentifier: "mock",
    contextTokens: 32768,
    generationTokens: 3000,
    maxRequests: 16,
    maxSeconds: 120,
  };
  const budget = new RequestBudget(settings),
    cancel = new Cancellation(),
    inventory = createInventory(
      engine,
      ranked(ids, priority, priority ? 0 : 20),
      ps,
      false,
      [],
    ),
    seen: RequestPayload[] = [];
  const diagnostics: ClassificationDiagnostics = {
    version: 1 as const,
    source: {},
    retrieval: [],
    requests: [],
    validation: [],
    postprocessing: [],
  };
  const client = new LocalModelClient(settings, async (_m, _u, raw) => {
    const p = JSON.parse(
      (raw as { messages: { content: string }[] }).messages[1]!.content,
    );
    seen.push(p);
    const output = {
      decisions: answer(p, seen.length),
      checks: p.checkDimensions.map((id: string) => ({
        id,
        status: "not_applicable",
        rationale: "No substantive treatment.",
      })),
    };
    return {
      status: 200,
      body: {
        choices: [
          {
            finish_reason: "stop",
            message: { content: JSON.stringify(output) },
          },
        ],
      },
    };
  });
  const result = await adjudicate({
    engine,
    metadata: meta,
    passages: ps,
    inventory,
    temporal: [],
    frames: [],
    subjectRanges: ranges,
    budget,
    cancel,
    usableChars: 12000,
    diagnostics,
    onProgress: () => {},
    infer: (m, s) =>
      client.complete(m, budget, cancel, s, undefined, {
        retryMalformed: false,
      }),
  });
  return { ...result, seen, diagnostics };
}

test("bounded relationship repair corrects an incompatible contract with preserved evidence, not silent coercion", async () => {
  const id = "discipline.artificial-intelligence",
    ps = [
      body(
        "A",
        "This study evaluates computational models through a defined research protocol and tests their epistemological and methodological limitations.",
      ),
      body(
        "B",
        "Independent experimental results assess the strengths and limitations of computational research approaches, their epistemological assumptions and the reliability of model-supported interpretations.",
      ),
    ];
  const r = await adjudication([id], ps, (p) =>
    p.expectedIds.map((id: string) => ({
      id,
      score: 3,
      evidence: ["A", "B"],
      rationale:
        "Substantive evaluation of scholarly computational approaches.",
      scholarly: p.dimensions
        .flatMap((d) => d.candidates)
        .some((c) => c.previousJudgment)
        ? {
            relationship: "substantive_evaluation",
            explanation:
              "The article systematically evaluates the field's research methods and limitations.",
          }
        : { relationship: "not_applicable", explanation: "" },
    })),
  );
  const c = r.record.inventory.find((c) => c.id === id)!;
  assert.equal(c.offered, 2);
  assert.equal(
    c.history[0]!.judgment.scholarly!.relationship,
    "not_applicable",
  );
  assert.equal(c.history[0]!.validationStatus, "withheld");
  assert.equal(c.validationStatus, "accepted");
  const repair = r.seen.find((p) =>
    p.dimensions
      .flatMap((d) => d.candidates)
      .some((c) => c.repairKind === "relationship_contract"),
  );
  assert.ok(repair!.evidence.some((p) => p.ref === "A"));
  assert.equal(repair!.expectedIds.length, 1);
  assert.ok(r.seen.filter((p) => p.expectedIds.includes(id)).length <= 2);
});

test("explicit source-only warrants are not recast as relationship-contract repairs", async () => {
  const id = "discipline.literature",
    ps = [
      body(
        "A",
        "This chapter examines historical institutions using literary journals as source materials. The journals provide examples of public rhetoric and no disciplinary research orientation is established.",
      ),
    ];
  const r = await adjudication([id], ps, (p) =>
    p.expectedIds.map((id: string) => ({
      id,
      score: 3,
      evidence: ["A"],
      rationale: "Historical materials are analyzed.",
      scholarly: {
        relationship: "source_material_only",
        explanation: "The author analyzes literary journals.",
      },
    })),
  );
  const c = r.record.inventory.find((c) => c.id === id)!;
  assert.equal(c.validationStatus, "withheld");
  assert.equal(c.offered, 1);
});

const dated = [
  body(
    "A",
    `In 1923, local collectives developed administrative practices that shaped community participation and political institutions. ${prose}`,
  ),
  body(
    "B",
    `In the 1920s, those collectives became a principal object of administrative intervention and political debate. ${prose}`,
  ),
];
const claim = {
  range: "1920s",
  role: "principal",
  basis: "literal",
  certainty: "uncertain",
  scopeCertainty: "confident",
  rationale:
    "The principal investigation concerns dated institutional change in this decade.",
  evidence: ["A", "B"],
};

test("coarse principal claims survive uncertain endpoints and are represented in the source-constrained schema", () => {
  assert.equal(mapSubjectRanges([claim], engine, dated).decisions.length, 0);
  assert.ok(observedCalendarExpressions(dated).includes("1920s"));
  const fallback = calendarScopeFallback(engine, dated, [claim]);
  assert.ok(fallback.decisions.some((d) => d.termId === "chrono.1920s"));
  assert.match(
    fallback.provenance[0]!.uncertainty,
    /exact principal boundaries/i,
  );
  assert.ok(
    calendarAssessments(engine, fallback.decisions).some(
      (d) => d.termId === "chrono.20th-century",
    ),
  );
});

test("central validated periodization plus independently dated citations supports only a common coarse calendar bin", () => {
  const ps = [
    dated[0]!,
    body(
      "C",
      `In 1956, those administrative institutions were reorganized in response to sustained social pressure and changing material conditions. ${prose}`,
    ),
  ];
  const fallback = calendarScopeFallback(
    engine,
    ps,
    [],
    [{ id: "period.soviet-period", score: 3, evidence: ["A", "C"] }],
  );
  assert.deepEqual(
    fallback.decisions.map((d) => d.termId),
    ["chrono.20th-century"],
  );
  assert.equal(fallback.provenance[0]!.basis, "validated_period");
  assert.ok(!fallback.decisions.some((d) => /1920s|1950s/.test(d.termId)));
});

test("named periods, publication/citation dates, background, ambiguous claims and insufficient evidence cannot manufacture chronology", () => {
  const period = [
    { id: "period.soviet-period", score: 3, evidence: ["A", "B"] },
  ];
  for (const ps of [
    [
      body("A", `The Soviet Period is named as a historical setting. ${prose}`),
      body(
        "B",
        `Interwar politics form the background to this discussion. ${prose}`,
      ),
    ],
    [
      body("A", `Published in 1923 by a scholarly press. ${prose}`),
      body("B", `Copyright 1956. ${prose}`),
    ],
    [
      body(
        "A",
        `A cited publication (Author, 1923) is used in the discussion. ${prose}`,
      ),
      body("B", `An archival identifier 1956/22 appears here. ${prose}`),
    ],
  ])
    assert.equal(
      calendarScopeFallback(engine, ps, [], period).decisions.length,
      0,
    );
  assert.equal(
    calendarScopeFallback(engine, dated, [{ ...claim, role: "background" }])
      .decisions.length,
    0,
  );
  assert.equal(
    calendarScopeFallback(engine, dated, [
      { ...claim, scopeCertainty: "uncertain" },
    ]).decisions.length,
    0,
  );
  assert.equal(
    calendarScopeFallback(engine, dated, [{ ...claim, range: "1930s" }])
      .decisions.length,
    0,
  );
  assert.equal(
    calendarScopeFallback(engine, dated.slice(0, 1), [claim]).decisions.length,
    0,
  );
  assert.equal(
    calendarScopeFallback(engine, dated, [], [{ ...period[0]!, score: 2 }])
      .decisions.length,
    0,
  );
});

test("calendar fallback promotes excluded inventory records deterministically and logs provenance without extra model adjudication", async () => {
  const r = await adjudication(
    ["chrono.1920s"],
    dated,
    (p) =>
      p.expectedIds.map((id: string) => ({
        id,
        score: 0,
        evidence: [],
        rationale: "Not applicable.",
      })),
    [claim],
    false,
  );
  const c = r.record.inventory.find((c) => c.id === "chrono.1920s")!;
  assert.ok(c.admitted);
  assert.equal(c.adjudicationStatus, "deterministic");
  assert.equal(c.offered, 0);
  assert.ok(r.decisions.some((d) => d.termId === c.id));
  assert.ok(
    r.diagnostics.validation.some(
      (d) =>
        !!d &&
        typeof d === "object" &&
        "stage" in d &&
        d.stage === "calendar chronology fallback",
    ),
  );
  assert.equal(r.record.coverage.decisionCoverageComplete, true);
});
