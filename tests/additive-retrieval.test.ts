import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { VocabularyEngine } from "../src/vocabulary/engine.ts";
import { createInventory } from "../src/classification/adjudication.ts";
import {
  lexicalAllocation,
  defaultSemanticExpansion,
} from "../src/classification/admission.ts";
import { admissionSummary } from "../src/classification/admission-diagnostics.ts";
import {
  fuseRankings,
  rankSemantic,
  type SemanticMatches,
} from "../src/semantic/retrieval.ts";
import { normalizeVector } from "../src/semantic/client.ts";
import {
  semanticDefaults,
  readSemanticSettings,
  validateSemanticSettings,
  SEMANTIC_KEY,
} from "../src/semantic/settings.ts";
import { vocabularyKey } from "../src/semantic/cache.ts";
import {
  disabledSemantic,
  type SemanticRetrieval,
} from "../src/semantic/service.ts";
import type { CandidateRanking } from "../src/classification/trace.ts";
import { type Passage } from "../src/classification/evidence.ts";
import { classifyPublication } from "../src/classification/pipeline.ts";
import { Cancellation, LocalModelClient } from "../src/llm/client.ts";
import { newProfile } from "../src/llm/profiles.ts";
import {
  candidateReply,
  type AdjudicationPayload,
} from "./fixtures/adjudication.ts";
import { metadata } from "./fixtures/multidimensional.ts";

const engine = new VocabularyEngine(
  readFileSync(
    new URL("../vocabulary/scholarly-vocabulary.json", import.meta.url),
    "utf8",
  ),
);
const statement =
  "We argue that the boundaries of political membership shaped access to rights, creating distinctions between participation, recognition and exclusion in public life.";
const body = (id: string, text = statement, section = id): Passage => ({
  id,
  text,
  section,
  location: id,
  kind: "body",
});
function rankings(count = 35): CandidateRanking[] {
  return engine.vocabulary.facets.map((f) => ({
    facet: f.id,
    candidates: engine.vocabulary.terms
      .filter((t) => t.facet === f.id)
      .slice(0, count)
      .map((t, i) => ({
        id: t.id,
        rank: i + 1,
        score: 100 - i,
        priority: i === count - 1,
        signals: [],
      })),
  }));
}
function match(id: string, score: number, refs = ["argument"]) {
  return { id, score, evidence: refs.map((ref) => ({ ref, score })) };
}

test("hybrid admission preserves the complete balanced/thorough lexical baseline despite adverse fused ranks in every facet", () => {
  const lex = rankings(),
    ps = [body("argument")],
    semantic: SemanticMatches = new Map();
  for (const facet of lex)
    for (const [i, c] of facet.candidates.entries())
      semantic.set(
        c.id,
        match(c.id, i >= 14 ? 0.98 - (i - 14) * 0.001 : 0.4 - i * 0.001),
      );
  for (const thorough of [false, true]) {
    const lexical = createInventory(engine, lex, ps, thorough, []);
    const hybrid = createInventory(
      engine,
      fuseRankings(engine, lex, semantic, ps, { thorough }),
      ps,
      thorough,
      [],
    );
    for (const c of lexical.filter((c) => c.admitted)) {
      const preserved = hybrid.find((h) => h.id === c.id)!;
      assert.ok(
        preserved.admitted && preserved.lexicalBaselineAdmission,
        `${c.id} lost baseline eligibility`,
      );
      assert.equal(preserved.lexicalRank, c.rank);
      assert.equal(preserved.lexicalScore, c.retrievalScore);
    }
    assert.ok(
      hybrid.some(
        (c) =>
          c.lexicalBaselineAdmission &&
          c.rank > lexicalAllocation(c.dimension, thorough),
      ),
      "Fixture must exercise fused-rank displacement",
    );
    assert.ok(
      hybrid.filter((c) => c.admitted).length > 65,
      "The expanded inventory must not be compressed to the former size",
    );
    const summary = admissionSummary(engine, hybrid, [], false);
    assert.ok(summary.every((d) => d.lexicalBaseline === d.lexicalPreserved));
    assert.ok(
      hybrid.every((c) => c.dimension !== "chronology" || !c.semanticExpansion),
    );
  }
});

test("semantic allocations skip lexical baseline duplicates and promote low lexical ranks as well as semantic-only discoveries", () => {
  const terms = engine.vocabulary.terms.filter((t) => t.facet === "concept"),
    lex = rankings(30),
    ps = [body("argument")];
  const baseline = lex
    .find((f) => f.facet === "concept")!
    .candidates.slice(0, 10);
  const promoted = terms[20]!,
    only = terms
      .filter(
        (t) =>
          !lex
            .find((f) => f.facet === "concept")!
            .candidates.some((c) => c.id === t.id),
      )
      .slice(0, 4);
  const ordered = [
    ...baseline.map((c) => c.id),
    promoted.id,
    ...only.map((t) => t.id),
  ];
  const semantic: SemanticMatches = new Map(
    ordered.map((id, i) => [id, match(id, 0.99 - i * 0.01)]),
  );
  const inventory = createInventory(
    engine,
    fuseRankings(engine, lex, semantic, ps),
    ps,
    false,
    [],
  );
  const extra = inventory.filter(
    (c) => c.dimension === "concept" && c.semanticExpansion,
  );
  assert.equal(extra.length, 3);
  assert.ok(extra.some((c) => c.id === promoted.id && !c.semanticDiscovered));
  assert.equal(extra.filter((c) => c.semanticDiscovered).length, 2);
  assert.ok(
    baseline
      .slice(0, 3)
      .every(
        (c) => inventory.find((t) => t.id === c.id)!.admissionRoute === "both",
      ),
  );
  const excluded = inventory.find((c) => c.id === only[2]!.id)!;
  assert.equal(excluded.admitted, false);
  assert.match(excluded.admissionReason, /allocation exhausted/);
  assert.equal(new Set(inventory.map((c) => c.id)).size, inventory.length);
  const zero = createInventory(
    engine,
    fuseRankings(engine, lex, semantic, ps, {
      expansion: { subject: 0, concept: 0, method: 0, other: 0 },
    }),
    ps,
    false,
    [],
  );
  assert.equal(zero.filter((c) => c.semanticExpansion).length, 0);
  assert.deepEqual(
    zero
      .filter((c) => c.admitted)
      .map((c) => c.id)
      .sort(),
    createInventory(engine, lex, ps, false, [])
      .filter((c) => c.admitted)
      .map((c) => c.id)
      .sort(),
  );
});

test("single fragments, decontextualized phrases and duplicated excerpts cannot secure semantic expansion", () => {
  const id = engine.vocabulary.terms.find((t) => t.facet === "discipline")!.id;
  for (const ps of [
    [body("fragment", "A metaphorical investment.")],
    [
      body(
        "long",
        "The source uses a metaphor of investment to describe the attention devoted to a recurring image in printed historical materials and literary discussions.",
      ),
    ],
    [
      body(
        "same-a",
        "The sources repeat a metaphor of investment across printed descriptions, historical examples and accounts of literary production in this social setting.",
      ),
      body(
        "same-b",
        "The sources repeat a metaphor of investment across printed descriptions, historical examples and accounts of literary production in this social setting.",
      ),
    ],
  ]) {
    const m: SemanticMatches = new Map([
      [
        id,
        match(
          id,
          0.99,
          ps.map((p) => p.id),
        ),
      ],
    ]);
    const inventory = createInventory(
      engine,
      fuseRankings(engine, [], m, ps),
      ps,
      false,
      [],
    );
    const c = inventory.find((c) => c.id === id)!;
    assert.equal(c.admitted, false);
    assert.equal(c.admissionRoute, "excluded");
    assert.ok(c.semanticQuality && !c.semanticQuality.eligible);
    assert.match(c.admissionReason, /fragment|one substantive/i);
  }
});

test("a fragment peak is not rescued by much weaker generic paragraph associations", () => {
  const id = engine.vocabulary.terms.find((t) => t.facet === "discipline")!.id;
  const ps = [
    body("fragment", "A figurative investment."),
    body(
      "A",
      "The sources repeat a metaphor across printed descriptions, historical examples and accounts of literary production in a changing social and political setting.",
    ),
    body(
      "B",
      "These historical materials discuss the production of journals, the treatment of narrative examples and the place of printed texts in contemporary public life.",
    ),
  ];
  const m: SemanticMatches = new Map([
    [
      id,
      {
        id,
        score: 0.99,
        evidence: [
          { ref: "fragment", score: 0.99 },
          { ref: "A", score: 0.35 },
          { ref: "B", score: 0.34 },
        ],
      },
    ],
  ]);
  const c = createInventory(
    engine,
    fuseRankings(engine, [], m, ps),
    ps,
    false,
    [],
  )[0]!;
  assert.equal(c.admitted, false);
  assert.match(
    c.semanticExclusionReason!,
    /not retained in substantive context/,
  );
});

test("a single explicit argument needs no exact approved label; corroborated contextual passages are preferred over fragment maxima", () => {
  const ids = engine.vocabulary.terms
    .filter((t) => t.facet === "concept")
    .slice(0, 2)
    .map((t) => t.id);
  const ps = [
    body("fragment", "An ambiguous figurative investment.", "section"),
    body("context", statement, "section"),
  ];
  const vectors = [
    [1, 0],
    [0.4, 0.8],
  ].map((v) => normalizeVector(v));
  const semantic = rankSemantic(
    ids,
    [
      [1, 0],
      [0, 1],
    ],
    ps,
    vectors,
  );
  const fused = fuseRankings(engine, [], semantic, ps),
    candidates = fused.find((f) => f.facet === "concept")!.candidates;
  const fragmentWinner = candidates.find((c) => c.id === ids[0])!,
    argumentWinner = candidates.find((c) => c.id === ids[1])!;
  assert.equal(fragmentWinner.semanticRank, 1);
  assert.ok(
    argumentWinner.semanticQualityRank! < fragmentWinner.semanticQualityRank!,
  );
  assert.ok(fragmentWinner.semanticQuality!.contextRefs.includes("context"));
  assert.ok(fragmentWinner.semanticQuality!.requiredRefs.includes("context"));
  assert.equal(fragmentWinner.semanticEvidence![0]!.ref, "context");
  const inventory = createInventory(engine, fused, ps, false, []);
  assert.ok(inventory.every((c) => c.admitted));
  assert.ok(
    inventory.every((c) => c.requiredEvidenceRefs?.includes("context")),
  );
  assert.ok(
    !ps.some((p) => p.text.includes(engine.get(ids[1]!)!.label)),
    "Fixture must not rely on exact semantic label matching",
  );
});

test("two distinct substantive passages can support semantic expansion without formulaic authorial framing", () => {
  const id = engine.vocabulary.terms.find((t) => t.facet === "method")!.id;
  const ps = [
    body(
      "A",
      "The investigation relates the shape of political institutions to patterns of social participation, comparing the distribution of rights and the treatment of excluded communities.",
    ),
    body(
      "B",
      "Historical accounts of membership trace how public recognition depended on institutional practices, social divisions and the contested interpretation of collective rights.",
    ),
  ];
  const m: SemanticMatches = new Map([[id, match(id, 0.75, ["A", "B"])]]);
  const c = createInventory(
    engine,
    fuseRankings(engine, [], m, ps),
    ps,
    false,
    [],
  )[0]!;
  assert.ok(c.semanticExpansion && c.semanticQuality?.eligible);
  assert.deepEqual(c.semanticQuality?.requiredRefs, ["A", "B"]);
  assert.ok(
    !c.judgment && !c.assessment,
    "Retrieval must never assign a scholarly classification",
  );
});

test("semantic expansion preserves chronology and named-identity exclusions while keeping ordinary lexical candidates", () => {
  const protectedIds = [
    "chrono.1940s",
    "geo.germany",
    "actor.wehrmacht",
    engine.vocabulary.terms.find((t) => t.facet === "person")!.id,
  ];
  const lex: CandidateRanking[] = engine.vocabulary.facets.map((f) => ({
    facet: f.id,
    candidates: protectedIds
      .filter((id) => engine.get(id)!.facet === f.id)
      .map((id) => ({ id, rank: 20, score: 10, priority: false, signals: [] })),
  }));
  const m: SemanticMatches = new Map(
      protectedIds.map((id) => [id, match(id, 1)]),
    ),
    ps = [body("argument")];
  const temporal = [
    {
      termId: "chrono.1940s",
      status: "direct" as const,
      rationale: "Independently verified substantive historical years.",
      evidence: ["argument — synthetic evidence"],
    },
  ];
  const inventory = createInventory(
    engine,
    fuseRankings(engine, lex, m, ps, { deterministicIds: ["chrono.1940s"] }),
    ps,
    false,
    temporal,
  );
  assert.ok(inventory.find((c) => c.id === "chrono.1940s")!.admitted);
  for (const c of inventory.filter((c) => c.id !== "chrono.1940s")) {
    assert.equal(c.admitted, false);
    assert.match(c.semanticExclusionReason!, /literal named-identity/);
  }
  assert.ok(inventory.every((c) => !c.semanticExpansion));
});

test("expansion settings migrate non-destructively and do not invalidate vocabulary embedding inputs", () => {
  const prior = { ...semanticDefaults };
  delete prior.expansion;
  const stored = JSON.stringify(prior),
    prefs = { get: (k: string) => (k === SEMANTIC_KEY ? stored : undefined) };
  const migrated = readSemanticSettings(prefs);
  assert.deepEqual(migrated.expansion, {
    subject: 3,
    concept: 3,
    method: 3,
    other: 2,
  });
  assert.equal(prefs.get(SEMANTIC_KEY), stored);
  const edited = {
    ...migrated,
    expansion: { subject: 0, concept: 5, method: 1, other: 4 },
  };
  assert.deepEqual(
    validateSemanticSettings(edited).expansion,
    edited.expansion,
  );
  assert.equal(
    vocabularyKey(engine.vocabulary, prior),
    vocabularyKey(engine.vocabulary, edited),
  );
  for (const bad of [-1, 1.2, 13, NaN])
    assert.throws(() =>
      validateSemanticSettings({
        ...edited,
        expansion: { ...defaultSemanticExpansion, subject: bad },
      }),
    );
});

const doc = {
  source: "pdf" as const,
  extractionMs: 0,
  incomplete: false,
  warnings: [],
  sections: [
    { id: "A", kind: "body" as const, location: "Conclusion", text: statement },
  ],
};
const meta = {
  ...metadata,
  title: "A synthetic investigation",
  abstract: "",
  publication: { ...metadata.publication, title: "A synthetic investigation" },
};
async function run(
  semantic?: SemanticRetrieval,
  positives: string[] = [],
  maxRequests = 64,
) {
  const seen: AdjudicationPayload[] = [];
  const settings = {
    ...newProfile("mock"),
    modelIdentifier: "mock",
    contextTokens: 32768,
    generationTokens: 4000,
    maxRequests,
    maxSeconds: 120,
  };
  const client = new LocalModelClient(settings, async (_m, _u, raw) => {
    const p = JSON.parse(
      (raw as { messages: { content: string }[] }).messages[1]!.content,
    );
    const response = p.expectedIds
      ? (seen.push(p), candidateReply(engine, p, positives, "A-1"))
      : { concepts: [], queries: [], subjectRanges: [] };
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
  return {
    proposal: await classifyPublication(
      engine,
      meta,
      doc,
      client,
      new Cancellation(),
      () => {},
      Date.now(),
      { semantic, diagnostics: true },
    ),
    seen,
  };
}
function retrieval(
  ids: string[],
  status: "success" | "fallback" = "success",
): SemanticRetrieval {
  return {
    prepare: async () => ({
      matches: new Map(
        ids.map((id, i) => [id, match(id, 0.95 - i * 0.01, ["A-1"])]),
      ),
      diagnostics: {
        ...disabledSemantic(),
        enabled: true,
        status,
        ...(status === "fallback"
          ? {
              failureStage: "document embeddings",
              error: "Synthetic embedding server outage",
            }
          : {}),
      },
    }),
  };
}

test("pipeline preserves baseline, adjudicates additional IDs once, passes semantic evidence, and attributes final direct gains", async () => {
  const baseline = await run(),
    baselineIds = new Set(
      baseline.proposal
        .adjudication!.inventory.filter((c) => c.admitted)
        .map((c) => c.id),
    );
  const ids = engine.vocabulary.terms
    .filter((t) => t.facet === "concept" && !baselineIds.has(t.id))
    .slice(0, 3)
    .map((t) => t.id);
  const hybrid = await run(retrieval(ids), [ids[0]!]);
  const records = hybrid.proposal.adjudication!.inventory;
  for (const id of baselineIds)
    assert.ok(records.find((c) => c.id === id)!.admitted, `${id} displaced`);
  for (const id of ids) {
    const c = records.find((c) => c.id === id)!;
    assert.ok(c.semanticExpansion && c.admitted);
    assert.equal(
      hybrid.seen.filter((p) => p.expectedIds.includes(id)).length,
      1,
    );
    assert.ok(
      hybrid.seen
        .find((p) => p.expectedIds.includes(id))!
        .evidence.some((e) => e.ref === "A-1"),
    );
  }
  assert.ok(hybrid.proposal.result.assignedTermIds.includes(ids[0]!));
  assert.ok(!hybrid.proposal.result.assignedTermIds.includes(ids[1]!));
  const summary = hybrid.proposal.admission!.find((d) => d.id === "concept")!;
  assert.equal(summary.additionalSemantic, 3);
  assert.ok(summary.semanticExpansionClassifications.includes(ids[0]!));
  assert.ok(!summary.semanticExpansionClassifications.includes(ids[1]!));
  assert.ok(
    hybrid.proposal.admission!.every(
      (d) => d.lexicalBaseline === d.lexicalPreserved,
    ),
  );
  assert.deepEqual(
    hybrid.proposal.diagnostics!.admission,
    hybrid.proposal.admission,
  );
});

test("budget-limited expanded inventories remain admitted and are reported separately from lexical fallback behavior", async () => {
  const baseline = await run(),
    baselineIds = new Set(
      baseline.proposal
        .adjudication!.inventory.filter((c) => c.admitted)
        .map((c) => c.id),
    );
  const ids = engine.vocabulary.terms
    .filter((t) => t.facet === "concept" && !baselineIds.has(t.id))
    .slice(0, 3)
    .map((t) => t.id);
  const limited = await run(retrieval(ids), [], 1);
  const c = limited.proposal.adjudication!.coverage;
  assert.equal(c.decisionCoverageComplete, false);
  assert.ok(
    limited.proposal.admission!.some((d) => d.unadjudicatedBudget.length > 0),
  );
  const extra = limited.proposal.adjudication!.inventory.filter(
    (c) => c.semanticExpansion,
  );
  assert.equal(extra.length, 3);
  assert.ok(extra.every((c) => c.admitted && !c.judgment));
  assert.ok(
    ids.every((id) =>
      limited.proposal
        .admission!.flatMap((d) => d.unadjudicatedBudget)
        .includes(id),
    ),
  );
  const fallback = await run(retrieval(ids, "fallback"));
  assert.deepEqual(
    fallback.proposal.adjudication!.inventory.map((c) => [c.id, c.admitted]),
    baseline.proposal.adjudication!.inventory.map((c) => [c.id, c.admitted]),
  );
  assert.deepEqual(
    fallback.proposal.result.assignedTermIds,
    baseline.proposal.result.assignedTermIds,
  );
  assert.ok(
    fallback.proposal.admission!.every(
      (d) =>
        d.additionalSemantic === 0 && d.lexicalBaseline === d.lexicalPreserved,
    ),
  );
  assert.match(fallback.proposal.warnings.join(" "), /lexical retrieval only/);
});
