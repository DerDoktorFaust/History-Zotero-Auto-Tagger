import { candidateReply, yearScope } from "./fixtures/adjudication.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { VocabularyEngine } from "../src/vocabulary/engine.ts";
import {
  validateDimensions,
  dimensionCoverage,
  reduceRedundant,
} from "../src/classification/dimensions.ts";
import { mapSubjectRanges } from "../src/classification/chronology.ts";
import { makePassages } from "../src/classification/evidence.ts";
import {
  classifyPublication,
  retrieveCandidates,
} from "../src/classification/pipeline.ts";
import {
  LocalModelClient,
  Cancellation,
  type Transport,
} from "../src/llm/client.ts";
import { ClassificationReview } from "../src/review/state.ts";
import { formatProposal } from "../src/classification/diagnostics.ts";
import { metadata, document, anchors } from "./fixtures/multidimensional.ts";

const engine = new VocabularyEngine(
  readFileSync(
    new URL("../vocabulary/scholarly-vocabulary.json", import.meta.url),
    "utf8",
  ),
);
const facets = engine.vocabulary.facets.map((f) => f.id);
const passages = makePassages(metadata, document);
const ids = new Set(engine.vocabulary.terms.map((t) => t.id));
const settings = {
  apiBaseURL: "http://127.0.0.1:1234/v1",
  modelIdentifier: "mock",
  contextTokens: 16384,
  generationTokens: 2400,
  timeoutSeconds: 30,
  maxRequests: 5,
  maxSeconds: 120,
  thorough: false,
};
const response = (body: unknown) => ({
  status: 200,
  body: {
    choices: [
      { finish_reason: "stop", message: { content: JSON.stringify(body) } },
    ],
  },
});
const selection = (id: string) => ({
  id,
  status: "supported",
  role: "central",
  rationale: "Substantive research coverage.",
  evidence: ["M-abstract-1"],
});
function complete(selected: string[] = [], required = facets) {
  return {
    dimensions: required.map((id) => {
      const selections = selected
        .filter((t) => engine.get(t)?.facet === id)
        .map(selection);
      return {
        id,
        status: selections.length ? "classified" : "not_applicable",
        selections,
        rationale: selections.length
          ? "Central to the study's argument."
          : "No substantive research treatment in this dimension.",
        evidence: [],
        queries: [] as string[],
      };
    }),
    subjectRanges: [] as { range: string; role: string; evidence: string[] }[],
    missing: [],
  };
}

test("every vocabulary dimension is explicit; legitimate inapplicability does not force tags", () => {
  const checked = validateDimensions(
    complete(["subject.disability"]),
    engine,
    ids,
    passages,
  );
  assert.equal(checked.dimensions.length, 11);
  assert.deepEqual(dimensionCoverage(checked.dimensions), {
    required: 11,
    evaluated: 11,
    validated: 11,
    unresolved: 0,
    responseComplete: true,
    resolved: 11,
    complete: true,
  });
  assert.equal(
    checked.dimensions.filter((d) => d.status === "not_applicable").length,
    10,
  );
  assert.deepEqual(
    checked.decisions.map((d) => d.termId),
    ["subject.disability"],
  );
});

test("omissions, duplicate dimensions, statuses, fabricated IDs and wrong-facet tags invalidate coverage", () => {
  const raw = complete();
  raw.dimensions = raw.dimensions.filter((d) => d.id !== "chronology");
  raw.dimensions.push(raw.dimensions[0]!);
  raw.dimensions.find((d) => d.id === "subject")!.selections = [
    selection("made.up"),
  ];
  raw.dimensions.find((d) => d.id === "period")!.selections = [
    selection("geo.germany"),
  ];
  raw.dimensions.find((d) => d.id === "event")!.status = "maybe";
  const checked = validateDimensions(raw, engine, ids, passages);
  assert.ok(!dimensionCoverage(checked.dimensions).complete);
  assert.equal(
    checked.dimensions.find((d) => d.id === "chronology")?.evaluated,
    false,
  );
  assert.ok(checked.invalidIds.includes("made.up"));
  assert.ok(checked.warnings.some((w) => w.includes("Wrong dimension")));
  assert.ok(checked.warnings.some((w) => w.includes("Duplicate dimension")));
  assert.equal(checked.decisions.length, 0);
});

test("duplicate tags and incidental concepts cannot produce direct assignments; evidence is checked", () => {
  const raw = complete(["subject.disability", "concept.citizenship"]);
  raw.dimensions
    .find((d) => d.id === "subject")!
    .selections.push(selection("subject.disability"));
  raw.dimensions.find((d) => d.id === "concept")!.selections[0]!.role =
    "incidental";
  const checked = validateDimensions(raw, engine, ids, passages);
  assert.equal(
    checked.decisions.filter((d) => d.termId === "subject.disability").length,
    1,
  );
  assert.equal(
    checked.decisions.find((d) => d.termId === "concept.citizenship")?.status,
    "uncertain",
  );
  assert.ok(!dimensionCoverage(checked.dimensions).complete);
});

test("calendar mapping is independent, evidence-bound and preserves hierarchical inheritance", () => {
  const mapped = mapSubjectRanges(
    [{ range: "1942–1945", role: "principal", evidence: ["M-title-1"] }],
    engine,
    passages,
  );
  assert.deepEqual(
    mapped.decisions.map((d) => d.termId),
    ["chrono.1940s"],
  );
  const result = engine.evaluate({
    publication: metadata.publication,
    decisions: mapped.decisions,
  });
  assert.ok(result.assignedTermIds.includes("chrono.20th-century"));
  assert.ok(!result.assignedTermIds.includes("period.nazi-period"));
  const ancient = makePassages(
    { ...metadata, title: "Roman politics, 44–27 BCE", abstract: "" },
    { ...document, sections: [] },
  );
  assert.deepEqual(
    mapSubjectRanges(
      [{ range: "44–27 BCE", role: "principal", evidence: ["M-title-1"] }],
      engine,
      ancient,
    ).decisions.map((d) => d.termId),
    ["chrono.1st-century-bce"],
  );
});

test("publication dates, period extents, incidental ranges and fabricated scope never drive deterministic chronology", () => {
  const evidence = makePassages(
    {
      ...metadata,
      title: "Disability in the Nazi Period during the Second World War",
      abstract:
        "This study examines disability. A background comparison mentions 1942–1945.",
      publicationDate: "1942–1945",
    },
    { ...document, sections: [] },
  );
  for (const refs of [["M-title-1"], ["M-abstract-1"], ["publicationDate"]]) {
    assert.deepEqual(
      mapSubjectRanges(
        [{ range: "1942–1945", role: "principal", evidence: refs }],
        engine,
        evidence,
      ).decisions,
      [],
    );
  }
  assert.deepEqual(
    mapSubjectRanges(
      [{ range: "1942–1945", role: "incidental", evidence: ["M-title-1"] }],
      engine,
      passages,
    ).decisions,
    [],
  );
  const candidates = retrieveCandidates(
    engine,
    {
      ...metadata,
      title: "Disability",
      abstract: "",
      publicationDate: "1942–1945",
    },
    [],
    { concepts: [], queries: [] },
  );
  assert.ok(!candidates.includes("chrono.1940s"));
});

test("direct ancestors are reduced while all approved implications and explicit conflicts survive", () => {
  const direct = (termId: string) => ({
    termId,
    status: "direct" as const,
    rationale: "Supported",
    evidence: ["evidence"],
  });
  const reduced = reduceRedundant(engine, [
    direct("chrono.1940s"),
    direct("chrono.20th-century"),
  ]);
  assert.deepEqual(
    reduced.map((d) => d.termId),
    ["chrono.1940s"],
  );
  assert.equal(
    engine.evaluate({ publication: metadata.publication, decisions: reduced })
      .assignedTermIds.length,
    2,
  );
  assert.equal(
    reduceRedundant(engine, [
      direct("chrono.1940s"),
      { ...direct("chrono.20th-century"), status: "uncertain" },
    ]).length,
    2,
  );
});

test("batched classification retains regression anchors, review compatibility and summary-first reports", async () => {
  const wanted = anchors.filter((id) => !id.startsWith("chrono.")),
    presented = new Set<string>();
  const transport: Transport = async (_m, _u, body) => {
    const p = JSON.parse(
      (body as { messages: { content: string }[] }).messages[1]!.content,
    );
    if (p.temporalEvidenceRefs)
      return response({ scopes: [yearScope(1942, 1945, "M-title-1")] });
    if (!p.expectedIds)
      return response({
        concepts: wanted.map((id) => ({
          facet: engine.get(id)!.facet,
          concept: engine.get(id)!.label,
          uncertain: false,
        })),
        queries: [],
        subjectRanges: [
          { range: "1942–1945", role: "principal", evidence: ["M-title-1"] },
        ],
      });
    for (const id of p.expectedIds) presented.add(id);
    return response(candidateReply(engine, p, wanted));
  };
  const proposal = await classifyPublication(
    engine,
    metadata,
    document,
    new LocalModelClient({ ...settings, maxRequests: 32 }, transport),
    new Cancellation(),
  );
  assert.ok(proposal.adjudication?.coverage.complete);
  assert.ok(proposal.dimensional?.complete);
  for (const id of anchors)
    assert.ok(proposal.result.assignedTermIds.includes(id), id);
  for (const id of wanted) assert.ok(presented.has(id), id);
  assert.equal(proposal.dimensional?.candidates.length, 11);
  const review = new ClassificationReview(engine, proposal.result, [
    "Existing user tag",
  ]);
  review.acceptAll(metadata.publication);
  assert.ok(review.reviewed().acceptedTermIds.includes("subject.disability"));
  assert.equal(review.reviewed().classification.dimensions?.length, 11);
  const report = formatProposal(proposal, engine);
  assert.match(report, /^PROPOSED VALID TAGS/);
  assert.ok(
    report.indexOf("TAGS BY DIMENSION") <
      report.indexOf("DETAILS AND DIAGNOSTICS"),
  );
  assert.ok(
    report.indexOf("CANDIDATE ADJUDICATION") <
      report.indexOf("DETAILS AND DIAGNOSTICS"),
  );
});

test("focused candidate recovery preserves originals and exhaustion remains visibly incomplete", async () => {
  let omitted = false;
  const targets: string[][] = [];
  const transport: Transport = async (_m, _u, body) => {
    const p = JSON.parse(
      (body as { messages: { content: string }[] }).messages[1]!.content,
    );
    if (p.temporalEvidenceRefs)
      return response({ scopes: [yearScope(1942, 1945, "M-title-1")] });
    if (!p.expectedIds)
      return response({
        concepts: [
          { facet: "subject", concept: "Propaganda", uncertain: false },
        ],
        queries: [],
      });
    targets.push(p.expectedIds);
    const raw = candidateReply(engine, p, [
      "subject.disability",
      "subject.propaganda",
    ]);
    if (!omitted && p.expectedIds.includes("subject.propaganda")) {
      raw.decisions = raw.decisions.filter(
        (d) => d.id !== "subject.propaganda",
      );
      omitted = true;
    }
    return response(raw);
  };
  const proposal = await classifyPublication(
    engine,
    metadata,
    document,
    new LocalModelClient({ ...settings, maxRequests: 32 }, transport),
    new Cancellation(),
  );
  assert.ok(
    targets.some((ids) => ids.length === 1 && ids[0] === "subject.propaganda"),
  );
  assert.ok(proposal.result.assignedTermIds.includes("subject.disability"));
  assert.ok(proposal.result.assignedTermIds.includes("subject.propaganda"));
  assert.ok(proposal.adjudication?.coverage.complete);
  omitted = false;
  const exhausted = await classifyPublication(
    engine,
    metadata,
    document,
    new LocalModelClient({ ...settings, maxRequests: 2 }, transport),
    new Cancellation(),
  );
  assert.equal(exhausted.adjudication?.coverage.complete, false);
  assert.ok(
    exhausted.warnings.some((w) =>
      w.includes("Incomplete dimensional coverage"),
    ),
  );
});

test("a period/event citation without calendar evidence cannot support a calendar selection", () => {
  const dated = makePassages(
    {
      ...metadata,
      title: "Disability in the Nazi Period during the Second World War",
      abstract: "",
      publicationDate: "1942–1945",
    },
    { ...document, sections: [] },
  );
  const raw = complete(["chrono.1940s"]);
  raw.dimensions.find((d) => d.id === "chronology")!.selections[0]!.evidence = [
    "M-title-1",
  ];
  const checked = validateDimensions(raw, engine, ids, dated);
  assert.equal(checked.decisions[0]?.status, "uncertain");
  assert.equal(
    checked.dimensions.find((d) => d.id === "chronology")?.valid,
    false,
  );
});

test("same-dimension recovery excludes hallucinated IDs without discarding valid originals", async () => {
  let omitted = false;
  const transport: Transport = async (_m, _u, body) => {
    const p = JSON.parse(
      (body as { messages: { content: string }[] }).messages[1]!.content,
    );
    if (p.temporalEvidenceRefs)
      return response({ scopes: [yearScope(1942, 1945, "M-title-1")] });
    if (!p.expectedIds) return response({ concepts: [], queries: [] });
    const raw = candidateReply(engine, p, [
      "subject.disability",
      "subject.propaganda",
    ]);
    if (!omitted && p.expectedIds.includes("subject.propaganda")) {
      raw.decisions = raw.decisions.filter(
        (d) => d.id !== "subject.propaganda",
      );
      raw.decisions.push({
        id: "fabricated.tag",
        score: 3,
        rationale: "Fabricated ID.",
        evidence: [],
      });
      omitted = true;
    }
    return response(raw);
  };
  const p = await classifyPublication(
    engine,
    metadata,
    document,
    new LocalModelClient({ ...settings, maxRequests: 32 }, transport),
    new Cancellation(),
  );
  assert.ok(p.result.assignedTermIds.includes("subject.disability"));
  assert.ok(p.result.assignedTermIds.includes("subject.propaganda"));
  assert.ok(p.invalidIds.includes("fabricated.tag"));
  assert.ok(p.adjudication?.coverage.complete);
});

test("small output budgets retain dimension-aware opportunities and stop honestly at the request limit", async () => {
  const targets: string[][] = [];
  const transport: Transport = async (_m, _u, body) => {
    const p = JSON.parse(
      (body as { messages: { content: string }[] }).messages[1]!.content,
    );
    if (p.temporalEvidenceRefs)
      return response({ scopes: [yearScope(1942, 1945, "M-title-1")] });
    if (!p.expectedIds) return response({ concepts: [], queries: [] });
    targets.push(p.dimensions.map((d: { id: string }) => d.id));
    return response(candidateReply(engine, p));
  };
  const p = await classifyPublication(
    engine,
    metadata,
    document,
    new LocalModelClient(
      { ...settings, generationTokens: 1400, maxRequests: 32 },
      transport,
    ),
    new Cancellation(),
  );
  assert.ok(targets.some((g) => g.length > 1));
  assert.equal(new Set(targets.flat()).size, 10);
  assert.ok(!targets.flat().includes("chronology"));
  assert.ok(p.dimensional?.complete);
  assert.ok(p.adjudication?.coverage.complete);
  const limited = await classifyPublication(
    engine,
    metadata,
    document,
    new LocalModelClient(
      { ...settings, generationTokens: 1400, maxRequests: 3 },
      transport,
    ),
    new Cancellation(),
  );
  assert.equal(limited.inference.requests, 3);
  assert.ok(!limited.adjudication?.coverage.complete);
});

test("redundancy reduction respects blocked paths and preserves independently supported ancestors", () => {
  const direct = (termId: string) => ({
    termId,
    status: "direct" as const,
    rationale: "Independent substantive coverage.",
    evidence: ["evidence"],
  });
  const reduced = reduceRedundant(engine, [
    direct("geo.bavaria"),
    { ...direct("geo.germany"), status: "uncertain" },
    direct("geo.central-europe"),
  ]);
  assert.ok(
    reduced.some(
      (d) => d.termId === "geo.central-europe" && d.status === "direct",
    ),
  );
  const result = engine.evaluate({
    publication: metadata.publication,
    decisions: reduced,
  });
  assert.ok(result.assignedTermIds.includes("geo.central-europe"));
  assert.ok(!result.assignedTermIds.includes("geo.germany"));
  const independentlySupported = engine.evaluate({
    publication: metadata.publication,
    decisions: reduceRedundant(engine, [
      direct("geo.bavaria"),
      direct("geo.germany"),
    ]),
  });
  const germany = independentlySupported.terms.find(
    (term) => term.termId === "geo.germany",
  )!;
  assert.equal(germany.status, "direct");
  assert.deepEqual(germany.assessments, [direct("geo.germany")]);
  assert.deepEqual(germany.inferencePaths, [["geo.bavaria", "geo.germany"]]);
});
