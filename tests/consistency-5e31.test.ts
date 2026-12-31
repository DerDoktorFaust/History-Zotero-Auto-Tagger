import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { VocabularyEngine } from "../src/vocabulary/engine.ts";
import {
  mapSubjectRanges,
  mapSupportedPrincipalBins,
  calendarScopeFallback,
  calendarAssessments,
} from "../src/classification/chronology.ts";
import {
  adjudicate,
  createInventory,
  adjudicationSchema,
  type CandidateScore,
} from "../src/classification/adjudication.ts";
import { classifyPublication } from "../src/classification/pipeline.ts";
import { reduceRedundant } from "../src/classification/dimensions.ts";
import {
  LocalModelClient,
  RequestBudget,
  Cancellation,
} from "../src/llm/client.ts";
import { newProfile } from "../src/llm/profiles.ts";
import { ClassificationReview } from "../src/review/state.ts";
import type { Passage } from "../src/classification/evidence.ts";
import type { Assessment } from "../src/vocabulary/classification.ts";
import { metadata } from "./fixtures/multidimensional.ts";
const engine = new VocabularyEngine(
  readFileSync(
    new URL("../vocabulary/scholarly-vocabulary.json", import.meta.url),
    "utf8",
  ),
);
const body = (id: string, text: string): Passage => ({
  id,
  text,
  kind: "body",
  location: id,
});
const title = "Rural institutions and political negotiations";
const ps: Passage[] = [
  {
    ...body(
      "TOC",
      "Chapter 3: Rural institutions and political negotiations, 1427–1430",
    ),
    kind: "contents",
  },
  body(
    "A",
    "In 1428 rural institutions organized political negotiations over communal authority and administrative rights. Local assemblies disputed the distribution of resources and collective obligations.",
  ),
  body(
    "B",
    "Rural institutions in 1428 transformed political negotiations over civic rights and collective obligations. These disputes reshaped representation and administrative practices across local communities.",
  ),
];
const claim = {
  range: "1427–1430",
  role: "principal",
  certainty: "uncertain",
  scopeCertainty: "confident",
  basis: "synthesized",
  rationale:
    "This interval is the independently investigated historical subject.",
  evidence: ["TOC", "A", "B"],
};
const settings = {
  ...newProfile("mock"),
  modelIdentifier: "mock",
  contextTokens: 32768,
  generationTokens: 4000,
  maxRequests: 16,
  maxSeconds: 120,
};
const response = (raw: unknown) => ({
  status: 200,
  body: {
    choices: [
      { finish_reason: "stop", message: { content: JSON.stringify(raw) } },
    ],
  },
});
function rankings(ids: string[], admitted: boolean) {
  return engine.vocabulary.facets.map((f) => ({
    facet: f.id,
    candidates: ids
      .filter((id) => engine.get(id)!.facet === f.id)
      .map((id, i) => ({
        id,
        rank: i + (admitted ? 1 : 50),
        score: 1,
        priority: admitted,
        signals: [],
      })),
  }));
}
async function run(
  ids: string[],
  passages: Passage[],
  claims: unknown[] = [],
  admitted = true,
  score = 0,
  failed = false,
) {
  if (!passages.length)
    passages = [
      {
        ...body(
          "M",
          "This methodological essay evaluates conceptual arguments without an independently relevant historical temporal subject.",
        ),
        kind: "abstract",
      },
    ];
  const inventory = createInventory(
    engine,
    rankings(ids, admitted),
    passages,
    false,
    [],
  );
  const budget = new RequestBudget(settings),
    cancel = new Cancellation();
  const client = new LocalModelClient(settings, async (_m, _u, raw) => {
    const p = JSON.parse(
      (raw as { messages: { content: string }[] }).messages[1]!.content,
    );
    return response({
      decisions: p.expectedIds.map((id: string) => ({
        id,
        score,
        evidence: score > 1 ? ["A"] : [],
        rationale:
          score === 1
            ? "Incidental as an independent subject."
            : "Explicitly absent or incompatible.",
        scholarly: { relationship: "not_applicable", explanation: "" },
      })),
      checks: p.checkDimensions.map((id: string) => ({
        id,
        status: "not_applicable",
        rationale: "No independent temporal subject.",
      })),
    });
  });
  return adjudicate({
    engine,
    metadata: { ...metadata, title },
    passages,
    inventory,
    temporal: calendarAssessments(
      engine,
      mapSupportedPrincipalBins(claims, engine, passages, title).decisions,
    ),
    initialTemporalScopes: mapSubjectRanges(claims, engine, passages).scopes,
    dedicatedChronology: {
      outcome: failed ? "failed" : claims.length ? "unresolved" : "unsupported",
    },
    frames: [],
    budget,
    cancel,
    usableChars: 15000,
    serviceFailed: failed,
    onProgress: () => {},
    infer: (m, s) =>
      client.complete(m, budget, cancel, s, undefined, {
        retryMalformed: false,
      }),
  });
}

test("verified century survives uncertain/unverified exact endpoints and repeated evidence of one year", () => {
  assert.deepEqual(mapSubjectRanges([claim], engine, ps).decisions, []);
  const mapped = mapSupportedPrincipalBins([claim], engine, ps, title);
  assert.deepEqual(
    mapped.decisions.map((d) => d.termId),
    ["chrono.15th-century"],
  );
  assert.deepEqual(mapped.provenance[0]!.observations, ["1428"]);
  assert.match(
    mapped.decisions[0]!.rationale,
    /exact interval endpoints.*unverified/u,
  );
  const confident = { ...claim, certainty: "confident" };
  assert.deepEqual(mapSubjectRanges([confident], engine, ps).decisions, []);
  assert.equal(
    mapSupportedPrincipalBins([confident], engine, ps, title).decisions.length,
    1,
  );
});

test("contents plus independent dated chapter evidence establish a bin without volume-title overlap", () => {
  const partial = [ps[0]!, ps[1]!];
  const mapped = mapSupportedPrincipalBins(
    [{ ...claim, role: "secondary", evidence: ["TOC", "A"] }],
    engine,
    partial,
    "A collection of disparate investigations",
  );
  assert.equal(mapped.decisions[0]!.termId, "chrono.15th-century");
  assert.equal(mapped.provenance[0]!.basis, "secondary_analysis");
  assert.equal(
    mapSupportedPrincipalBins([claim], engine, [ps[0]!], title).decisions
      .length,
    0,
  );
  assert.equal(
    mapSupportedPrincipalBins(
      [{ ...claim, scopeCertainty: "uncertain" }],
      engine,
      ps,
      title,
    ).decisions.length,
    0,
  );
});

test("uncertain cross-century endpoints do not manufacture an additional century", () => {
  const range = { ...claim, range: "1427–1510", evidence: ["A", "B"] };
  const mapped = mapSupportedPrincipalBins([range], engine, ps.slice(1), title);
  assert.deepEqual(
    mapped.decisions.map((d) => d.termId),
    ["chrono.15th-century"],
  );
});

test("incidental, cited, publication and source-material dates cannot verify bins or exact synthesized endpoints", () => {
  for (const cue of [
    "Background in",
    "Published in",
    "A cited publication from",
    "A letter from",
    "An incidental comparison in",
  ]) {
    const passages = [
      body(
        "A",
        `${cue} 1427 describes rural institutions and political negotiations. The narrative supplies additional material about administrative practices and collective rights.`,
      ),
      body(
        "B",
        `${cue} 1430 describes rural institutions and political negotiations. The narrative supplies additional material about administrative practices and collective rights.`,
      ),
    ];
    const raw = { ...claim, certainty: "confident", evidence: ["A", "B"] };
    assert.equal(
      mapSubjectRanges([raw], engine, passages).decisions.length,
      0,
      cue,
    );
    assert.equal(
      mapSupportedPrincipalBins([raw], engine, passages, title).decisions
        .length,
      0,
      cue,
    );
  }
});

test("a broad named period supplies no missing calendar dates", () => {
  const passages = [
    body(
      "A",
      "The Early Modern Period provides an overarching label for institutions and social relations. These geographical and political arguments contain no independently dated historical observations.",
    ),
    body(
      "B",
      "The same conventional historical period organizes discussion of administrative institutions and local practices without establishing any dated principal historical investigation.",
    ),
  ];
  assert.equal(
    calendarScopeFallback(
      engine,
      passages,
      [],
      [
        {
          id: engine.vocabulary.terms.find(
            (t) => t.facet === "period" && t.label === "Early Modern Period",
          )!.id,
          score: 3,
          evidence: ["A", "B"],
        },
      ],
    ).decisions.length,
    0,
  );
  assert.equal(
    mapSupportedPrincipalBins(
      [{ ...claim, range: "Early Modern Period" }],
      engine,
      passages,
      title,
    ).decisions.length,
    0,
  );
});

test("secure calendar candidates bypass exhausted ordinary allocations with complete accounting", async () => {
  const result = await run(["chrono.15th-century"], ps, [claim], false);
  const c = result.record.inventory.find(
    (c) => c.id === "chrono.15th-century",
  )!;
  assert.equal(c.admitted, true);
  assert.equal(c.adjudicationStatus, "deterministic");
  assert.equal(c.offered, 0);
  assert.equal(c.assessment!.status, "direct");
  assert.equal(
    result.dimensions.find((d) => d.id === "chronology")!.status,
    "classified",
  );
  assert.equal(result.record.coverage.decisionCoverageComplete, true);
  assert.ok(
    !JSON.stringify(adjudicationSchema([c.id], ["A"])).includes("anyOf"),
  );
});

test("failed or unsupported chronology stays unresolved while genuine inapplicability remains possible", async () => {
  const failed = await run([], [], [claim]);
  assert.equal(
    failed.dimensions.find((d) => d.id === "chronology")!.status,
    "unresolved",
  );
  assert.equal(
    failed.dimensions.find((d) => d.id === "chronology")!.evaluationState,
    "uncertain",
  );
  const excluded = await run(["chrono.15th-century"], [], [], false);
  assert.equal(
    excluded.dimensions.find((d) => d.id === "chronology")!.status,
    "not_applicable",
  );
  assert.equal(
    excluded.dimensions.find((d) => d.id === "chronology")!.evaluationState,
    "not_applicable",
  );
  const processing = await run(["chrono.15th-century"], [], [], true, 0, true);
  assert.equal(
    processing.dimensions.find((d) => d.id === "chronology")!.status,
    "unresolved",
  );
  const inapplicable = await run([], []);
  assert.equal(
    inapplicable.dimensions.find((d) => d.id === "chronology")!.status,
    "not_applicable",
  );
  assert.equal(
    inapplicable.dimensions.find((d) => d.id === "chronology")!.valid,
    true,
  );
});

const pairs = [
  ["subject.marriage", "subject.family"],
  ["concept.state-sovereignty", "concept.power"],
  ["discipline.social-theory", "discipline.sociology"],
  ["subject.architecture", "subject.material-culture"],
];
const direct = (termId: string): Assessment => ({
  termId,
  status: "direct",
  evidence: ["A — substantive investigation"],
  rationale: "Independently supported historical investigation.",
});
test("below-threshold direct relevance permits inherited ancestors and preserves provenance without spurious review", () => {
  for (const [child, parent] of pairs) {
    const decisions: Assessment[] = [
      direct(child!),
      {
        termId: parent!,
        status: "rejected",
        rejectionScope: "direct_only",
        evidence: [],
        rationale: "Incidental as a separate subject.",
      },
    ];
    const result = engine.evaluate({
      publication: metadata.publication,
      decisions: reduceRedundant(engine, decisions),
    });
    const row = result.terms.find((r) => r.termId === parent)!;
    assert.equal(row.status, "inherited");
    assert.ok(row.inferencePaths.some((p) => p[0] === child));
    assert.equal(row.assessments[0]!.rejectionScope, "direct_only");
    assert.equal(result.conflicts.length, 0);
    const review = new ClassificationReview(engine, result, []);
    assert.equal(
      review.rows().find((r) => r.termId === parent)!.needsReview,
      false,
    );
  }
});

test("genuine negative evidence, explicit review rejection and unsupported narrower assignments retain conflicts", () => {
  for (const status of ["rejected", "uncertain"] as const) {
    const result = engine.evaluate({
      publication: metadata.publication,
      decisions: [
        direct("subject.marriage"),
        {
          termId: "subject.family",
          status,
          evidence: ["negative"],
          rationale: "Explicit semantic incompatibility requires review.",
        },
      ],
    });
    assert.ok(result.conflicts.some((c) => c.kind === "blocked-implication"));
    assert.ok(!result.assignedTermIds.includes("subject.family"));
  }
  const unsupported = engine.evaluate({
    publication: metadata.publication,
    decisions: [{ ...direct("subject.marriage"), status: "uncertain" }],
  });
  assert.ok(!unsupported.assignedTermIds.includes("subject.family"));
  const mixed = engine.evaluate({
    publication: metadata.publication,
    decisions: [
      direct("subject.marriage"),
      {
        ...direct("subject.family"),
        status: "rejected",
        rejectionScope: "direct_only",
      },
      { ...direct("subject.family"), status: "rejected" },
    ],
  });
  assert.ok(mixed.conflicts.some((c) => c.kind === "blocked-implication"));
});

test("score 1 direct judgments are distinguished from score 0 semantic negatives in adjudication", async () => {
  const incidental = await run(["subject.family"], [], [], true, 1);
  assert.equal(incidental.decisions[0]!.rejectionScope, "direct_only");
  const negative = await run(["subject.family"], [], [], true, 0);
  assert.equal(negative.decisions[0]!.rejectionScope, undefined);
});

test("pipeline final chronology summary retains failed scope as unresolved", async () => {
  const client = new LocalModelClient(settings, async (_m, _u, raw) => {
    const p = JSON.parse(
      (raw as { messages: { content: string }[] }).messages[1]!.content,
    );
    if (!p.expectedIds)
      return response({
        concepts: [],
        queries: [],
        subjectRanges: [{ ...claim, evidence: [] }],
      });
    return response({
      decisions: p.expectedIds.map((id: string) => ({
        id,
        score: 0,
        evidence: [],
        rationale: "No supported direct assignment.",
        scholarly: { relationship: "not_applicable", explanation: "" },
      })),
      checks: p.checkDimensions.map((id: string) => ({
        id,
        status: "not_applicable",
        rationale: "No applicable independent tags.",
      })),
    });
  });
  const result = await classifyPublication(
    engine,
    {
      ...metadata,
      title: "Arguments about institutions",
      abstract: "",
      itemType: "book",
    },
    {
      source: "metadata-only",
      sections: [],
      extractionMs: 0,
      incomplete: true,
      warnings: [],
    },
    client,
    new Cancellation(),
  );
  assert.equal(
    result.result.dimensions!.find((d) => d.id === "chronology")!.status,
    "unresolved",
  );
  assert.ok(result.dimensional!.unresolved > 0);
});

test("pipeline retains inherited disciplinary provenance alongside score-1 direct assessment", async () => {
  const client = new LocalModelClient(settings, async (_m, _u, raw) => {
    const messages = (raw as { messages: { content: string }[] }).messages;
    const p = JSON.parse(messages[1]!.content);
    if (!p.expectedIds)
      return response({
        concepts: [
          {
            facet: "discipline",
            concept: "Social Theory",
            uncertain: false,
            evidence: ["M-abstract-1"],
          },
          {
            facet: "discipline",
            concept: "Sociology",
            uncertain: false,
            evidence: ["M-abstract-1"],
          },
        ],
        queries: [],
        subjectRanges: [],
      });
    assert.match(
      messages[0]!.content,
      /Score 1 rejects direct significance, not inheritance/u,
    );
    return response({
      decisions: p.expectedIds.map((id: string) => ({
        id,
        score:
          id === "discipline.social-theory"
            ? 3
            : id === "discipline.sociology"
              ? 1
              : 0,
        evidence: id === "discipline.social-theory" ? ["M-abstract-1"] : [],
        rationale:
          id === "discipline.social-theory"
            ? "A sustained theoretical evaluation."
            : "No independent significant direct assignment.",
        scholarly: {
          relationship:
            id === "discipline.social-theory"
              ? "theoretical_engagement"
              : "not_applicable",
          explanation:
            id === "discipline.social-theory"
              ? "The publication evaluates social explanatory frameworks and their assumptions."
              : "",
        },
      })),
      checks: p.checkDimensions.map((id: string) => ({
        id,
        status: "not_applicable",
        rationale: "No independent assignment.",
      })),
    });
  });
  const result = await classifyPublication(
    engine,
    {
      ...metadata,
      title: "An inquiry into social explanation",
      abstract:
        "This study investigates Social Theory through sustained evaluation of social explanatory frameworks, their epistemological assumptions and their capacity to explain institutions.",
      itemType: "journalArticle",
    },
    {
      source: "metadata-only",
      sections: [],
      extractionMs: 0,
      incomplete: true,
      warnings: [],
    },
    client,
    new Cancellation(),
  );
  const sociology = result.result.terms.find(
    (t) => t.termId === "discipline.sociology",
  )!;
  assert.equal(sociology.status, "inherited");
  assert.equal(sociology.assessments[0]!.rejectionScope, "direct_only");
  assert.ok(
    !result.result.conflicts.some((c) => c.termId === sociology.termId),
  );
  const dimension = result.result.dimensions!.find(
    (d) => d.id === "discipline",
  )!;
  assert.equal(dimension.status, "classified");
  assert.ok(dimension.selectedTermIds.includes(sociology.termId));
  assert.equal(result.adjudication!.coverage.invalid, 0);
});

const geographicReplays: {
  name: string;
  direct: string[];
  ancestors: Record<string, CandidateScore>;
  paths: string[][];
  citeDisagreement?: boolean;
}[] = [
  {
    name: "United States and Caribbean",
    direct: ["united-states", "caribbean"],
    ancestors: { "north-america": null, americas: 1 },
    paths: [
      ["united-states", "north-america", "americas"],
      ["caribbean", "americas"],
    ],
  },
  {
    name: "United States, Germany and India",
    direct: ["united-states", "germany", "india"],
    ancestors: { "north-america": 0, americas: 2, "central-europe": 1 },
    paths: [
      ["united-states", "north-america", "americas"],
      ["germany", "central-europe", "europe"],
      ["india", "south-asia", "asia"],
    ],
  },
  {
    name: "cited geographic scope disagreement",
    direct: ["united-states"],
    ancestors: { "north-america": 0 },
    paths: [["united-states", "north-america", "americas"]],
    citeDisagreement: true,
  },
  {
    name: "overseas-only study without an accepted continental assignment",
    direct: [],
    ancestors: { "united-states": 1, "north-america": 2 },
    paths: [],
  },
];

for (const replay of geographicReplays)
  test(`mocked geographic classification preserves scope and paths for ${replay.name}`, async () => {
    const ancestorScores = new Map(Object.entries(replay.ancestors));
    const concepts = [...replay.direct, ...ancestorScores.keys()].map(
      (id) => engine.get(`geo.${id}`)!.label,
    );
    const fixture = {
      ...metadata,
      title: `Comparative scope notes (${concepts.join(" / ")})`,
      abstract: replay.citeDisagreement
        ? "This study investigates political participation under United States administration exclusively in Hawaiʻi. North America is discussed only to delimit the geographic scope."
        : replay.direct.length
          ? `This comparative study examines political participation across ${concepts.join(", ")}. It argues that civic organizations shaped representation and administrative practice.`
          : "This study examines civic organizations solely in Hawaiʻi. It discusses United States administration and contrasts the islands with North America as background.",
      itemType: "journalArticle",
    };
    const offered = new Set<string>();
    const client = new LocalModelClient(settings, async (_m, _u, raw) => {
      const p = JSON.parse(
        (raw as { messages: { content: string }[] }).messages[1]!.content,
      );
      if (p.temporalEvidenceRefs) return response({ scopes: [] });
      if (!p.expectedIds)
        return response({
          concepts: concepts.map((concept) => ({
            facet: "geography",
            concept,
            uncertain: false,
            evidence: ["M-abstract-1"],
          })),
          queries: [],
        });
      return response({
        decisions: p.expectedIds.map((termId: string) => {
          offered.add(termId);
          const id = termId.replace(/^geo\./u, "");
          const direct =
            termId.startsWith("geo.") && replay.direct.includes(id);
          const disagreement =
            replay.citeDisagreement && id === "north-america";
          const score = ancestorScores.get(id);
          return {
            id: termId,
            score: direct ? 3 : score === undefined ? 0 : score,
            evidence: direct || disagreement ? ["M-abstract-1"] : [],
            rationale: disagreement
              ? "The abstract conflicts with the continental scope."
              : direct
                ? "The place is a principal object of the comparative study."
                : "Insufficient independent coverage.",
            scholarly: { relationship: "not_applicable", explanation: "" },
          };
        }),
        checks: p.checkDimensions.map((id: string) => ({
          id,
          status: "not_applicable",
          rationale: "No independent assignment.",
        })),
      });
    });
    const classified = await classifyPublication(
      engine,
      fixture,
      {
        source: "metadata-only",
        sections: [],
        extractionMs: 0,
        incomplete: true,
        warnings: [],
      },
      client,
      new Cancellation(),
    );
    const report = classified.compactDiagnostics!;
    for (const [id, score] of ancestorScores) {
      const termId = `geo.${id}`;
      assert.ok(
        offered.has(termId),
        `Ancestor ${termId} was never adjudicated`,
      );
      const candidate = classified.adjudication!.inventory.find(
        (c) => c.id === termId,
      )!;
      assert.equal(candidate.judgment?.score, score);
      assert.notEqual(candidate.assessment?.status, "direct");
    }
    assert.deepEqual(
      classified.result.assignedTermIds.filter((id) => id.startsWith("geo.")),
      [...new Set(replay.paths.flat().map((id) => `geo.${id}`))].sort(),
    );
    for (const path of replay.paths) {
      const ids = path.map((id) => `geo.${id}`);
      assert.equal(
        report.assignments.find((a) => a.id === ids[0])?.source,
        "direct",
      );
      const ancestor = report.assignments.find((a) => a.id === ids.at(-1));
      assert.equal(ancestor?.source, "hierarchy_or_implication");
      assert.ok(
        (ancestor.inferencePaths as string[][]).some(
          (p) => p.join("/") === ids.join("/"),
        ),
      );
    }
    const conflicts = classified.result.conflicts.filter((c) =>
      c.termId.startsWith("geo."),
    );
    assert.deepEqual(
      conflicts,
      replay.citeDisagreement
        ? [
            {
              termId: "geo.north-america",
              kind: "geographic-scope-disagreement",
              path: ["geo.united-states", "geo.north-america"],
            },
          ]
        : [],
    );
    assert.deepEqual(report.completion.conflicts, classified.result.conflicts);
    if (replay.direct.length) {
      const geography = classified.result.dimensions!.find(
        (d) => d.id === "geography",
      )!;
      assert.equal(
        geography.status,
        replay.citeDisagreement ? "unresolved" : "classified",
      );
    }
  });
