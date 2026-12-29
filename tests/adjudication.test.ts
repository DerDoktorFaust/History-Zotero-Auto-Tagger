import type { AdjudicationPayload } from "./fixtures/adjudication.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { VocabularyEngine } from "../src/vocabulary/engine.ts";
import {
  adjudicate,
  adjudicationSchema,
  createInventory,
  validateBatch,
  recoverPartialDecisions,
  planBatches,
  type CandidateJudgment,
} from "../src/classification/adjudication.ts";
import { makePassages } from "../src/classification/evidence.ts";
import {
  LocalModelClient,
  Cancellation,
  RequestBudget,
  type Transport,
} from "../src/llm/client.ts";
import {
  calendarAssessments,
  mapSubjectRanges,
} from "../src/classification/chronology.ts";
import { metadata, document } from "./fixtures/multidimensional.ts";
const engine = new VocabularyEngine(
  readFileSync(
    new URL("../vocabulary/scholarly-vocabulary.json", import.meta.url),
    "utf8",
  ),
);
const facets = engine.vocabulary.facets.map((f) => f.id);
const passages = makePassages(metadata, document);
const settings = {
  apiBaseURL: "http://127.0.0.1:1234/v1",
  modelIdentifier: "mock",
  contextTokens: 32768,
  generationTokens: 4000,
  timeoutSeconds: 30,
  maxRequests: 24,
  maxSeconds: 120,
  thorough: false,
  adjudicationBatchSize: 12,
};
const response = (data: unknown, finish = "stop") => ({
  status: 200,
  body: {
    choices: [
      {
        finish_reason: finish,
        message: {
          content: typeof data === "string" ? data : JSON.stringify(data),
        },
      },
    ],
  },
});
const judgment = (
  id: string,
  score: CandidateJudgment["score"] = 0,
  evidence: string[] = [],
) => ({
  id,
  score,
  evidence,
  rationale:
    score === 0 ? "No substantive treatment." : "Substantive scholarly scope.",
});
function inventory(
  ids: string[],
  temporal: ReturnType<typeof calendarAssessments> = [],
) {
  return createInventory(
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
    temporal,
  );
}
function reply(
  p: { expectedIds: string[]; checkDimensions: string[] },
  score: CandidateJudgment["score"] = 0,
) {
  return {
    decisions: p.expectedIds.map((id) =>
      judgment(id, score, score && score >= 2 ? ["M-abstract-1"] : []),
    ),
    checks: p.checkDimensions.map((id) => ({
      id,
      status: "not_applicable",
      rationale: "No substantive scope in this dimension.",
    })),
  };
}
async function run(
  ids: string[],
  respond: (
    p: AdjudicationPayload,
    n: number,
    schema: Record<string, unknown>,
  ) => ReturnType<typeof response>,
  overrides: Partial<typeof settings> = {},
  temporal: ReturnType<typeof calendarAssessments> = [],
) {
  const actual = { ...settings, ...overrides },
    budget = new RequestBudget(actual),
    cancel = new Cancellation(),
    items = inventory(ids, temporal);
  let n = 0;
  const seen: AdjudicationPayload[] = [];
  const schemas: Record<string, unknown>[] = [];
  const transport: Transport = async (_m, _u, body) => {
    const p = JSON.parse(
      (body as { messages: { content: string }[] }).messages[1]!.content,
    );
    seen.push(p);
    const schema = (
      body as {
        response_format: { json_schema: { schema: Record<string, unknown> } };
      }
    ).response_format.json_schema.schema;
    schemas.push(schema);
    return respond(p, ++n, schema);
  };
  const client = new LocalModelClient(actual, transport);
  const result = await adjudicate({
    engine,
    metadata,
    passages,
    inventory: items,
    temporal,
    frames: [],
    budget,
    cancel,
    usableChars: 30000,
    onProgress: () => {},
    infer: (m, s, e, o) => {
      void e;
      return client.complete(m, budget, cancel, s, o, {
        retryMalformed: false,
      });
    },
  });
  return { ...result, seen, schemas, budget };
}

test("every admitted candidate receives an explicit judgment; all eleven dimensions get meaningful statuses", async () => {
  const ids = [
    "geo.germany",
    "subject.propaganda",
    "concept.ideology",
    "event.second-world-war",
    "actor.wehrmacht",
    "person.goethe",
    "method.disability-history",
    "genre.case-study",
    "discipline.literature",
    "period.nazi-period",
    "chrono.1940s",
  ].filter((id) => engine.get(id));
  const r = await run(ids, (p) => response(reply(p)));
  assert.equal(r.record.coverage.admitted, ids.length);
  assert.equal(r.record.coverage.validDecisions, ids.length);
  assert.equal(r.record.coverage.complete, true);
  assert.equal(r.dimensions.length, 11);
  assert.ok(r.record.inventory.every((c) => c.judgment?.score === 0));
  assert.ok(r.dimensions.every((d) => d.evaluated));
  assert.ok(r.record.inventory.every((c) => c.plannedBatch));
});

test("missing judgments trigger a focused retry without resending valid negative judgments", async () => {
  const ids = ["subject.disability", "subject.propaganda", "subject.exile"];
  let omitted = "";
  const r = await run(ids, (p, n) => {
    const raw = reply(p);
    if (n === 1) {
      omitted = p.expectedIds[1];
      raw.decisions = raw.decisions.filter((d) => d.id !== omitted);
    }
    return response(raw);
  });
  const retry = r.seen.filter((p) => p.expectedIds.includes(omitted)).slice(1);
  assert.equal(retry.length, 1);
  assert.deepEqual(retry[0].expectedIds, [omitted]);
  assert.equal(r.record.coverage.decisionCoverageComplete, true);
  assert.equal(r.record.inventory.find((c) => c.id === omitted)!.offered, 2);
  assert.equal(r.record.inventory.find((c) => c.id !== omitted)!.offered, 1);
});

test("explicit negative, incidental, uncertain, missing and invalid decisions remain distinct", async () => {
  const ids = [
    "subject.disability",
    "subject.propaganda",
    "subject.exile",
    "concept.ideology",
    "concept.power",
  ];
  const r = await run(
    ids,
    (p) => {
      const raw = reply(p);
      raw.decisions = raw.decisions.flatMap((d, i) =>
        i === 0
          ? [judgment(d.id, 0)]
          : i === 1
            ? [judgment(d.id, 1)]
            : i === 2
              ? [judgment(d.id, null)]
              : i === 3
                ? []
                : [{ ...d, score: 9 }],
      );
      return response(raw);
    },
    { maxRequests: 1 },
  );
  const c = r.record.coverage;
  assert.equal(c.rejected, 1);
  assert.equal(c.incidental, 1);
  assert.equal(c.uncertain, 1);
  assert.equal(c.missing, 1);
  assert.equal(c.invalid, 1);
  assert.equal(c.complete, false);
});

test("duplicate/conflicting, hallucinated and malformed decisions cannot satisfy expected coverage", () => {
  const rows = [
    judgment("A", 2),
    judgment("A", 0),
    { ...judgment("B", 3, ["invented"]), score: 9 },
    judgment("hallucinated", 2),
  ];
  const r = validateBatch(
    { decisions: rows },
    ["A", "B", "C"],
    new Set(["P1"]),
  );
  assert.deepEqual(r.duplicateIds, ["A"]);
  assert.deepEqual(r.invalidIds, ["A", "B"]);
  assert.deepEqual(r.missingIds, ["C"]);
  assert.deepEqual(r.unknownIds, ["hallucinated"]);
  assert.equal(r.valid.size, 0);
  assert.equal(
    validateBatch(
      { decisions: [judgment("A", 0)] },
      ["A"],
      new Set(),
    ).valid.get("A")?.score,
    0,
  );
});

test("partial truncation retains complete decisions and retries only the remainder", async () => {
  const ids = ["subject.disability", "subject.propaganda", "subject.exile"];
  const r = await run(ids, (p, n) =>
    n === 1
      ? response(
          '{"decisions":[' +
            JSON.stringify(judgment(p.expectedIds[0])) +
            ',{"id":',
          "length",
        )
      : response(reply(p)),
  );
  assert.equal(r.budget.metrics.truncatedResponses, 1);
  assert.equal(r.record.coverage.decisionCoverageComplete, true);
  const first = r.seen[0].expectedIds[0];
  assert.equal(r.record.inventory.find((c) => c.id === first)!.offered, 1);
  assert.ok(r.record.batches.some((b) => b.truncated));
  assert.equal(
    recoverPartialDecisions('{"decisions":[{"id":"A","score":'),
    undefined,
  );
});

test("positive judgments remain withheld without resending an unchanged evidence packet", async () => {
  const r = await run(["subject.propaganda"], (p, n) => {
    const raw = reply(p);
    raw.decisions = p.expectedIds.map((id: string) =>
      judgment(id, n === 2 ? 0 : 3, n === 2 ? [] : ["M-item-type-1"]),
    );
    return response(raw);
  });
  const c = r.record.inventory[0]!;
  assert.equal(c.judgment?.score, 3);
  assert.equal(c.validationStatus, "withheld");
  assert.equal(c.offered, 1);
  assert.match(c.validationIssues.join(" "), /no additional relevant passages/);
  assert.equal(c.assessment?.status, "uncertain");
  assert.equal(r.record.coverage.withheldPositive, 1);
  assert.equal(r.record.coverage.complete, false);
});

test("budget exhaustion records every admitted candidate in a planned batch and reports honest incompleteness", async () => {
  const ids = engine.vocabulary.terms
    .filter((t) => t.facet === "subject")
    .slice(0, 30)
    .map((t) => t.id);
  const r = await run(ids, (p) => response(reply(p)), {
    maxRequests: 1,
    adjudicationBatchSize: 10,
  });
  assert.equal(r.record.coverage.admitted, 30);
  assert.ok(r.record.coverage.notOffered > 0);
  assert.equal(r.record.coverage.complete, false);
  assert.ok(r.record.inventory.every((c) => c.plannedBatch));
  assert.ok(r.record.batches.some((b) => b.status === "budget_exhausted"));
  const plans = planBatches(inventory(ids), facets, 10);
  assert.equal(new Set(plans.flatMap((b) => b.plannedIds)).size, 30);
});

test("verified chronology and established ancestors need no independent LLM adjudication", async () => {
  const mapped = mapSubjectRanges(
    [{ range: "1942–1945", role: "principal", evidence: ["M-title-1"] }],
    engine,
    passages,
  );
  const temporal = calendarAssessments(engine, mapped.decisions);
  const r = await run(
    ["chrono.1940s", "chrono.20th-century", "subject.propaganda"],
    (p) => response(reply(p)),
    {},
    temporal,
  );
  assert.ok(
    r.seen.every(
      (p) => !p.expectedIds.some((id: string) => id.startsWith("chrono.")),
    ),
  );
  assert.equal(r.record.coverage.deterministic, 2);
  assert.ok(r.decisions.some((d) => d.termId === "chrono.1940s"));
});

test("dimension-specific criteria and full-schema context estimates are applied to batches", async () => {
  const r = await run(
    ["geo.germany", "genre.case-study", "method.disability-history"],
    (p) => response(reply(p)),
  );
  for (const p of r.seen)
    for (const d of p.dimensions)
      assert.equal(
        d.rule,
        engine.vocabulary.facets.find((f) => f.id === d.id)!.assignment_rule,
      );
  assert.ok(r.budget.metrics.maximumEstimatedContext <= settings.contextTokens);
});

test("a well-formed positive judgment with an unavailable citation is preserved and withheld by evidence validation", async () => {
  const r = await run(
    ["subject.propaganda"],
    (p) =>
      response({
        ...reply(p),
        decisions: p.expectedIds.map((id: string) =>
          judgment(id, 3, ["unavailable"]),
        ),
      }),
    { maxRequests: 1 },
  );
  const c = r.record.inventory[0]!;
  assert.equal(c.judgment?.score, 3);
  assert.equal(c.validationStatus, "withheld");
  assert.ok(c.validationIssues.some((i) => i.includes("Unoffered evidence")));
  assert.equal(r.record.coverage.validDecisions, 1);
  assert.equal(r.record.coverage.withheldPositive, 1);
  assert.equal(r.record.coverage.decisionCoverageComplete, true);
  assert.equal(r.record.coverage.complete, false);
});

test("independent admission limits record exclusions without limiting the final tag count", () => {
  const terms = engine.vocabulary.terms
    .filter((t) => t.facet === "subject")
    .slice(0, 30);
  const ranked = [
    {
      facet: "subject",
      candidates: terms.map((t, i) => ({
        id: t.id,
        rank: i + 1,
        score: 30 - i,
        priority: false,
        signals: [],
      })),
    },
  ];
  const items = createInventory(engine, ranked, passages, false, []);
  assert.equal(items.filter((c) => c.admitted).length, 10);
  assert.equal(items.filter((c) => !c.admitted).length, 20);
  assert.ok(
    items
      .filter((c) => !c.admitted)
      .every(
        (c) => c.admissionReason && c.adjudicationStatus === "not_admitted",
      ),
  );
});

test("fair initial batches give all eleven facets an early opportunity", () => {
  const ids = facets.flatMap((f) =>
    engine.vocabulary.terms
      .filter((t) => t.facet === f)
      .slice(0, 8)
      .map((t) => t.id),
  );
  const plan = planBatches(inventory(ids), facets, 12);
  assert.equal(new Set(plan.slice(0, 4).flatMap((b) => b.dimensions)).size, 11);
  assert.ok(plan.every((b) => b.plannedIds.length <= 12));
  assert.throws(
    () => planBatches(inventory(ids), facets, 0),
    /positive integer/,
  );
});

test("malformed partial responses recover valid rows without a whole-batch JSON retry", async () => {
  const r = await run(["subject.disability", "subject.propaganda"], (p, n) =>
    n === 1
      ? response(
          '{"decisions":[' +
            JSON.stringify(judgment(p.expectedIds[0])) +
            ',{"id":',
        )
      : response(reply(p)),
  );
  const valid = r.seen[0].expectedIds[0];
  assert.equal(r.record.inventory.find((c) => c.id === valid)!.offered, 1);
  assert.equal(r.record.coverage.decisionCoverageComplete, true);
  assert.ok(r.seen.slice(1).every((p) => !p.expectedIds.includes(valid)));
});

test("invalid positive evidence is retained without a redundant repair", async () => {
  const r = await run(["subject.propaganda"], (p, n) =>
    n === 1
      ? response({
          ...reply(p),
          decisions: p.expectedIds.map((id) =>
            judgment(id, 3, ["M-item-type-1"]),
          ),
        })
      : response({ decisions: [] }),
  );
  assert.equal(r.record.inventory[0]!.judgment?.score, 3);
  assert.equal(r.record.inventory[0]!.validationStatus, "withheld");
  assert.equal(r.record.inventory[0]!.offered, 1);
});

const incompleteDecision = (id: string) => ({
  id,
  score: 3,
  scholarly: { relationship: "not_applicable", explanation: "" },
});
function assertFlatSchema(schema: Record<string, unknown>) {
  const visit = (value: unknown) => {
    if (!value || typeof value !== "object") return;
    for (const [key, child] of Object.entries(value)) {
      assert.ok(
        ![
          "anyOf",
          "oneOf",
          "allOf",
          "if",
          "then",
          "else",
          "dependentSchemas",
        ].includes(key),
        key,
      );
      visit(child);
    }
  };
  visit(schema);
}

test("flat adjudication schema explicitly requires complete decisions and scholarly objects without conditional branches", () => {
  const schema = adjudicationSchema(
    [
      "subject.disability",
      "discipline.literature",
      "method.disability-history",
    ],
    ["P1"],
  );
  assertFlatSchema(schema);
  const items = schema.properties.decisions.items;
  assert.deepEqual(items.required, [
    "id",
    "score",
    "evidence",
    "rationale",
    "scholarly",
  ]);
  assert.equal(items.additionalProperties, false);
  assert.deepEqual(items.properties.scholarly.required, [
    "relationship",
    "explanation",
  ]);
  assert.ok(
    items.properties.scholarly.properties.relationship.enum.includes(
      "substantive_evaluation",
    ),
  );
  assert.equal(items.properties.rationale.minLength, 1);
  assert.equal(items.properties.evidence.type, "array");
});

test("missing evidence and rationale are invalid decisions even with stop finish and a positive score", () => {
  const parsed = validateBatch(
    {
      decisions: [
        incompleteDecision("A"),
        { ...judgment("B"), rationale: undefined },
        { ...judgment("C"), evidence: undefined },
        judgment("D"),
      ],
    },
    ["A", "B", "C", "D"],
    new Set(),
  );
  assert.deepEqual(parsed.invalidIds, ["A", "B", "C"]);
  assert.deepEqual([...parsed.valid.keys()], ["D"]);
  assert.match(
    parsed.structureIssues.A.join(" "),
    /Required evidence.*Required rationale/,
  );
});

test("mixed-dimension requests work with a backend that omits fields for conditional schemas", async () => {
  const r = await run(
    [
      "subject.disability",
      "discipline.literature",
      "method.disability-history",
    ],
    (p, _n, schema) => {
      // Reproduce the observed backend behavior, regardless of finish_reason.
      const broken = JSON.stringify(schema).includes('"anyOf"');
      return response({
        ...reply(p),
        decisions: p.expectedIds.map((id) =>
          broken
            ? incompleteDecision(id)
            : {
                ...judgment(id),
                scholarly: { relationship: "not_applicable", explanation: "" },
              },
        ),
      });
    },
  );
  assert.equal(r.record.coverage.decisionCoverageComplete, true);
  assert.ok(r.record.batches.every((b) => b.reason === "initial"));
  assert.equal(r.budget.metrics.truncatedResponses ?? 0, 0);
  r.schemas.forEach(assertFlatSchema);
});

test("omitted fields recover together across dimensions while preserving the valid initial positive", async () => {
  const retained = "subject.disability";
  const r = await run(
    [
      retained,
      "subject.propaganda",
      "discipline.literature",
      "method.disability-history",
    ],
    (p, n) =>
      response({
        ...reply(p),
        decisions: p.expectedIds.map((id) =>
          n === 1 && id !== retained
            ? incompleteDecision(id)
            : {
                ...judgment(
                  id,
                  id === retained ? 3 : 0,
                  id === retained ? ["M-abstract-1"] : [],
                ),
                scholarly: { relationship: "not_applicable", explanation: "" },
              },
        ),
      }),
  );
  assert.equal(r.record.coverage.decisionCoverageComplete, true);
  const keep = r.record.inventory.find((c) => c.id === retained)!;
  assert.equal(keep.validationStatus, "accepted");
  assert.equal(keep.offered, 1);
  assert.equal(keep.history.length, 1);
  const recovery = r.record.batches.filter(
    (b) => b.reason === "recovery" && b.requests.length,
  );
  assert.equal(recovery.length, 1);
  assert.equal(recovery[0].expectedIds.length, 3);
  assert.ok(
    recovery[0].dimensions.includes("method") &&
      recovery[0].dimensions.includes("discipline"),
  );
  assert.ok(r.seen.slice(1).every((p) => !p.expectedIds.includes(retained)));
  const payload = r.seen.find(
    (p) =>
      p.expectedIds.includes("discipline.literature") &&
      p.expectedIds.length === 3,
  )!;
  const candidate = payload.dimensions
    .flatMap((d) => d.candidates)
    .find((c) => c.id === "discipline.literature") as
    | { repairInstruction: string; validationIssues: string[] }
    | undefined;
  assert.match(candidate!.repairInstruction, /nonempty rationale/);
  assert.match(candidate!.validationIssues.join(" "), /Required evidence/);
  assert.equal(r.budget.metrics.truncatedResponses ?? 0, 0);
  r.schemas.forEach(assertFlatSchema);
});

test("flat-schema recovery never accepts an incompatible positive scholarly relationship", async () => {
  const id = "discipline.literature";
  const r = await run([id, "subject.disability"], (p, n) =>
    response({
      ...reply(p),
      decisions: p.expectedIds.map((id) =>
        n === 1
          ? incompleteDecision(id)
          : {
              ...judgment(id, 3, ["M-abstract-1"]),
              scholarly: {
                relationship: "employed",
                explanation:
                  "The publication employs the approach as its scholarly research method.",
              },
            },
      ),
    }),
  );
  const c = r.record.inventory.find((c) => c.id === id)!;
  assert.equal(c.offered, 2);
  assert.equal(c.judgment!.scholarly!.relationship, "employed");
  assert.equal(c.validationStatus, "withheld");
  assert.match(
    c.validationIssues.join(" "),
    /Incompatible scholarly relationship/,
  );
  assert.ok(!r.decisions.some((d) => d.termId === id && d.status === "direct"));
  assert.equal(r.record.coverage.decisionCoverageComplete, true);
  assert.equal(r.record.coverage.complete, false);
});

test("persistent missing-field responses stop grouped recovery without draining the classification budget", async () => {
  const ids = engine.vocabulary.terms
    .filter((t) => t.facet === "subject")
    .slice(0, 32)
    .map((t) => t.id);
  const r = await run(
    ids,
    (p) =>
      response({
        ...reply(p),
        decisions: p.expectedIds.map(incompleteDecision),
      }),
    { maxRequests: 30 },
  );
  const recovery = r.record.batches.filter(
    (b) => b.reason === "recovery" && b.requests.length,
  );
  assert.equal(recovery.length, 2);
  assert.ok(recovery.every((b) => b.expectedIds.length > 1));
  assert.ok(r.record.batches.some((b) => b.status === "recovery_stopped"));
  assert.ok(r.budget.remaining > 0);
  assert.equal(r.record.coverage.validDecisions, 0);
  assert.equal(r.record.coverage.complete, false);
  assert.ok(r.record.inventory.every((c) => c.offered <= 2));
  assert.equal(r.budget.metrics.truncatedResponses ?? 0, 0);
});

for (const maxRequests of [30, 15])
  test(`partly successful recovery respects its request allowance (${maxRequests} global requests)`, async () => {
    const ids = engine.vocabulary.terms
      .filter((t) => t.facet === "subject")
      .slice(0, 40)
      .map((t) => t.id);
    const offered = new Set<string>();
    let remainingAtRecovery = 0,
      requests = 0;
    const r = await run(
      ids,
      (p) => {
        requests++;
        const retry = p.expectedIds.some((id) => offered.has(id));
        if (retry && !remainingAtRecovery)
          remainingAtRecovery = maxRequests - requests + 1;
        p.expectedIds.forEach((id) => offered.add(id));
        return response({
          ...reply(p),
          decisions: p.expectedIds.map((id, i) =>
            retry && i === 0 ? judgment(id) : incompleteDecision(id),
          ),
        });
      },
      { maxRequests },
    );
    const allowance = Math.min(
      4,
      Math.max(1, Math.floor(remainingAtRecovery / 2)),
    );
    const recovery = r.record.batches.filter(
      (b) => b.reason === "recovery" && b.requests.length,
    );
    assert.equal(recovery.length, allowance);
    assert.ok(r.budget.remaining > 0);
    assert.ok(r.record.coverage.validDecisions > 0);
    assert.ok(r.record.coverage.invalid > 0);
    assert.ok(
      r.record.batches.some(
        (b) =>
          b.status === "recovery_stopped" && /allowance/.test(b.error ?? ""),
      ),
    );
  });
