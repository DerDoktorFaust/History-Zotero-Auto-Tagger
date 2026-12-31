import assert from "node:assert/strict";
import { test } from "node:test";
import { createInventory } from "../src/classification/adjudication.ts";
import { protectEssentialCandidates } from "../src/classification/essential.ts";
import { lexicalAllocation } from "../src/classification/admission.ts";
import {
  classifyPublication,
  retrieveCandidates,
} from "../src/classification/pipeline.ts";
import type { Passage } from "../src/classification/evidence.ts";
import type { CandidateRanking } from "../src/classification/trace.ts";
import { Cancellation, LocalModelClient } from "../src/llm/client.ts";
import { fuseRankings } from "../src/semantic/retrieval.ts";
import { VocabularyEngine } from "../src/vocabulary/engine.ts";
import {
  candidateReply,
  type AdjudicationPayload,
} from "./fixtures/adjudication.ts";
import { engine, metadata, proposal } from "./fixtures/batch.ts";

const emptyAnalysis = { concepts: [], queries: [] };
const namedPassage = (
  id: string,
  kind: Passage["kind"],
  text: string,
): Passage => ({
  id,
  kind,
  text,
  location: id,
  ...(kind === "body" || kind === "contents" ? { section: id } : {}),
});
const settings = {
  ...proposal().settings,
  contextTokens: 32768,
  generationTokens: 4000,
  maxRequests: 24,
};
const document = {
  source: "metadata-only" as const,
  sections: [],
  extractionMs: 0,
  warnings: [],
  incomplete: true,
};
const focalTitle =
  "Scars on the Land: An Environmental History of Slavery in the American South";

test("the environmental history of slavery keeps its independently supported subject and approach", async () => {
  const m = {
    ...metadata,
    title: focalTitle,
    publication: { ...metadata.publication, title: focalTitle },
    abstract:
      "This study uses environmental history to examine slavery and landscape transformation. It also investigates the internal slave trade through evidence on forced relocation and expanding plantation agriculture.",
  };
  const offered = new Set<string>();
  const client = new LocalModelClient(settings, async (_method, _url, raw) => {
    const payload = JSON.parse(
      (raw as { messages: { content: string }[] }).messages[1]!.content,
    ) as AdjudicationPayload & { temporalEvidenceRefs?: string[] };
    payload.expectedIds?.forEach((id) => offered.add(id));
    const judged =
      payload.expectedIds &&
      candidateReply(engine, payload, [
        "subject.slavery",
        "subject.slave-trade",
        "method.environmental-history",
      ]);
    const output = payload.temporalEvidenceRefs
      ? { scopes: [] }
      : judged
        ? {
            ...judged,
            decisions: judged.decisions.map((d) =>
              d.id === "method.environmental-history" && d.score === 3
                ? {
                    ...d,
                    scholarly: {
                      relationship: "employed",
                      explanation:
                        "The work uses environmental history to explain how enslaved labor transformed landscapes.",
                    },
                  }
                : d,
            ),
          }
        : emptyAnalysis;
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
  const result = await classifyPublication(
    engine,
    m,
    document,
    client,
    new Cancellation(),
  );
  assert.ok(offered.has("subject.slavery"));
  assert.ok(offered.has("method.environmental-history"));
  const slavery = result.result.terms.find(
    (t) => t.termId === "subject.slavery",
  )!;
  assert.equal(slavery.status, "direct");
  assert.ok(
    slavery.assessments.some(
      (a) => a.status === "direct" && a.evidence[0]?.startsWith("M-abstract-1"),
    ),
  );
  assert.deepEqual(slavery.inferencePaths, [
    ["subject.slave-trade", "subject.slavery"],
  ]);
  assert.ok(
    result.result.assignedTermIds.includes("method.environmental-history"),
  );
  assert.ok(result.result.assignedTermIds.includes("geo.north-america"));
  assert.equal(
    result.result.assignedTermIds.filter((id) => id === "subject.slavery")
      .length,
    1,
  );
});

test("corroborated chapter subjects take existing slots before repeated background mentions", () => {
  const headings = namedPassage(
    "TOC",
    "contents",
    "1. Famine and harvest failure. 2. The lives of disabled veterans. 3. Infrastructure and transport.",
  );
  const famine = namedPassage(
    "P-famine",
    "body",
    "This chapter reconstructs the famine through local grain accounts and household budgets. It considers how crop failure, market disruptions and government relief affected families.",
  );
  const veterans = namedPassage(
    "P-veterans",
    "body",
    "The chapter examines disabled veterans and the obstacles they faced in finding housing and employment. Interviews and pension records document how their households adapted.",
  );
  const repeated = engine
    .facet("subject")
    .filter(
      (t) =>
        ![
          "subject.famine",
          "subject.disabled-veterans",
          "subject.infrastructure",
          "subject.transportation",
        ].includes(t.id),
    )
    .slice(0, 16)
    .map((t) => t.label);
  const body = namedPassage(
    "P-noise",
    "body",
    Array(6).fill(repeated.join(". ")).join(". "),
  );
  const m = { ...metadata, title: "Studies in Social Change", abstract: "" };
  const ps = [headings, famine, veterans, body];
  const ranks: CandidateRanking[] = [];
  retrieveCandidates(engine, m, ps, emptyAnalysis, (r) => ranks.push(r));
  const inventory = createInventory(engine, ranks, ps, false, []);
  const chapterIds = ["subject.famine", "subject.disabled-veterans"];
  for (const [index, id] of chapterIds.entries()) {
    const c = inventory.find((entry) => entry.id === id)!;
    assert.ok(c.admitted, id);
    assert.ok(
      c.signals.some(
        (s) => s.source === "Chapter subject corroborated in principal text",
      ),
    );
    assert.deepEqual(c.evidenceRefs.slice(0, 2), [
      headings.id,
      [famine.id, veterans.id][index],
    ]);
    assert.equal(c.assessment, undefined);
  }
  assert.ok(
    !inventory
      .find((c) => c.id === "subject.infrastructure")
      ?.signals.some((s) => s.source.includes("Chapter subject")),
  );
  assert.equal(
    inventory.filter(
      (c) => c.dimension === "subject" && c.lexicalBaselineAdmission,
    ).length,
    lexicalAllocation("subject", false),
  );
  const hybrid = createInventory(
    engine,
    fuseRankings(engine, ranks, new Map(), ps),
    ps,
    false,
    [],
  );
  for (const id of chapterIds) {
    const c = hybrid.find((entry) => entry.id === id)!;
    assert.ok(c.lexicalBaselineAdmission);
    assert.equal(c.evidenceRefs[0], headings.id);
  }
});

test("chapter admission uses the supplied subject vocabulary", () => {
  const vocabulary = engine.vocabulary;
  const custom = new VocabularyEngine(
    JSON.stringify({
      ...vocabulary,
      facets: vocabulary.facets.filter((f) => f.id === "subject"),
      term_count: 1,
      terms: [
        {
          ...engine.get("subject.environmental-policy")!,
          id: "local.wetland-governance",
          label: "Wetland Governance",
          aliases: [],
          related: [],
        },
      ],
      contextual_search_expressions: [],
    }),
    { custom: true },
  );
  const ps = [
    namedPassage(
      "contents",
      "contents",
      "Chapter 2. Wetland Governance and Public Administration",
    ),
    namedPassage(
      "chapter",
      "body",
      "Wetland governance shaped how local agencies administered riparian rights and water resources across the district.",
    ),
  ];
  const rankings: CandidateRanking[] = [];
  retrieveCandidates(
    custom,
    { ...metadata, title: "Rivers in History" },
    ps,
    emptyAnalysis,
    (r) => rankings.push(r),
  );
  const [candidate] = createInventory(custom, rankings, ps, false, []);
  assert.equal(candidate?.id, "local.wetland-governance");
  assert.deepEqual(candidate.evidenceRefs, ["contents", "chapter"]);
  assert.equal(candidate.assessment, undefined);
});

test("protected subject evidence keeps title and abstract without requiring all later occurrences", () => {
  const title = namedPassage("title", "title", "Slavery and Agriculture");
  const abstract = namedPassage(
    "abstract",
    "abstract",
    "This study investigates slavery as a historical institution.",
  );
  const framing = Array.from({ length: 5 }, (_, i) =>
    namedPassage(
      `framing-${i}`,
      "body",
      "This chapter examines slavery through testimony and plantation records.",
    ),
  );
  const ps = [title, abstract, ...framing];
  const inventory = createInventory(engine, [], ps, false, []);
  protectEssentialCandidates(engine, inventory, metadata, ps, emptyAnalysis);
  const c = inventory.find((item) => item.id === "subject.slavery")!;
  assert.deepEqual(c.requiredEvidenceRefs, [title.id, abstract.id]);
  assert.deepEqual(c.evidenceRefs.slice(0, 2), [title.id, abstract.id]);
  assert.ok(c.protectedAdmission?.evidenceRefs.includes(framing[4]!.id));
  assert.equal(c.assessment, undefined);
});

test("subject hierarchy keeps movements, policies and related broad themes distinct", () => {
  const expanded = (termId: string) =>
    engine.evaluate({
      publication: metadata.publication,
      decisions: [
        {
          termId,
          status: "direct",
          rationale: "Substantive scope",
          evidence: ["Abstract"],
        },
      ],
    }).assignedTermIds;
  assert.deepEqual(expanded("subject.environmental-policy"), [
    "subject.environmental-policy",
  ]);
  assert.deepEqual(expanded("subject.environmentalism"), [
    "subject.environmentalism",
    "subject.political-movements",
    "subject.politics",
  ]);
  assert.deepEqual(expanded("subject.food-history"), ["subject.food-history"]);
  assert.deepEqual(expanded("subject.war-aims"), [
    "subject.military-history",
    "subject.war-aims",
  ]);
  assert.deepEqual(expanded("subject.repatriation"), [
    "subject.migration",
    "subject.repatriation",
  ]);
  assert.ok(
    expanded("subject.nazi-racial-policy").includes("subject.politics"),
  );
  assert.equal(
    engine.lookup("Umweltpolitik")?.id,
    "subject.environmental-policy",
  );
  for (const term of engine.facet("subject")) {
    assert.ok(term.implies.every((parent) => term.broader.includes(parent)));
    const result = engine.evaluate({
      publication: metadata.publication,
      decisions: [
        { termId: term.id, status: "direct", rationale: "Audit", evidence: [] },
      ],
    });
    assert.deepEqual(result.invalidIds, []);
    assert.deepEqual(result.conflicts, []);
    assert.ok(
      result.assignedTermIds.every(
        (id) =>
          !["chronology", "geography", "period", "method", "event"].includes(
            engine.get(id)!.facet,
          ),
      ),
      term.id,
    );
  }
});
