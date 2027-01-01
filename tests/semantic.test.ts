import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { VocabularyEngine } from "../src/vocabulary/engine.ts";
import {
  EmbeddingClient,
  normalizeVector,
  validateEmbeddings,
} from "../src/semantic/client.ts";
import {
  memoryCache,
  vocabularyKey,
  termInput,
  validateCache,
  type VocabularyVectors,
} from "../src/semantic/cache.ts";
import { SemanticService } from "../src/semantic/service.ts";
import {
  semanticDefaults,
  embeddingProfile,
  readSemanticSettings,
  writeSemanticSettings,
} from "../src/semantic/settings.ts";
import {
  fuseRankings,
  rankSemantic,
  type SemanticMatches,
} from "../src/semantic/retrieval.ts";
import {
  Cancellation,
  LocalModelClient,
  type Transport,
} from "../src/llm/client.ts";
import {
  newProfile,
  sessionCredentials,
  writeProfiles,
  readProfiles,
} from "../src/llm/profiles.ts";
import { PREF_PREFIX } from "../src/llm/settings.ts";
import { classifyPublication } from "../src/classification/pipeline.ts";
import { createInventory } from "../src/classification/adjudication.ts";
import { makePassages, type Passage } from "../src/classification/evidence.ts";
import { metadata, document } from "./fixtures/multidimensional.ts";
import { candidateReply, yearScope } from "./fixtures/adjudication.ts";
import { zoteroTransport } from "../src/zotero/local-transport.ts";
import { nativeInferenceFixture } from "./native-inference-fixture.mjs";
import {
  nativeEmbeddingCache,
  embeddingCacheStatus,
} from "../src/zotero/semantic.ts";
import type { CandidateRanking } from "../src/classification/trace.ts";

const source = readFileSync(
  new URL("../vocabulary/scholarly-vocabulary.json", import.meta.url),
  "utf8",
);
const engine = new VocabularyEngine(source),
  config = { ...semanticDefaults, enabled: true };
const body = (id: string, text: string): Passage => ({
  id,
  text,
  kind: "body",
  section: id,
  location: id,
});
function fakeEmbeddings(width = 3) {
  const batches: string[][] = [];
  const transport: Transport = async (method, url, raw) => {
    assert.equal(method, "POST");
    assert.equal(url, config.apiBaseURL + "/embeddings");
    const r = raw as { input: string[]; model: string };
    assert.equal(r.model, config.modelIdentifier);
    batches.push(r.input);
    return {
      status: 200,
      body: {
        model: r.model,
        data: r.input
          .map((input, index) => ({
            index,
            embedding: Array.from({ length: width }, (_, i) =>
              i ===
              (input.includes("National Belonging") ||
              input.includes("Zugehörigkeit")
                ? 0
                : input.startsWith("Instruct:")
                  ? 1
                  : 2)
                ? 1
                : 0,
            ),
          }))
          .reverse(),
      },
    };
  };
  return {
    transport,
    batches,
    client: () => new EmbeddingClient(config, transport),
  };
}

test("embedding validation restores input indices, normalizes vectors and rejects incompatible output", () => {
  assert.deepEqual(
    validateEmbeddings(
      {
        data: [
          { index: 1, embedding: [0, 4] },
          { index: 0, embedding: [3, 0] },
        ],
      },
      2,
    ).vectors,
    [
      [1, 0],
      [0, 1],
    ],
  );
  for (const raw of [
    { data: [] },
    {
      data: [
        { index: 0, embedding: [1, 0] },
        { index: 0, embedding: [0, 1] },
      ],
    },
    {
      data: [
        { index: 0, embedding: [1, 0] },
        { index: 2, embedding: [0, 1] },
      ],
    },
    {
      data: [
        { index: 0, embedding: [1, 0] },
        { index: 1, embedding: [1, 0, 0] },
      ],
    },
    {
      data: [
        { index: 0, embedding: [0, 0] },
        { index: 1, embedding: [0, 1] },
      ],
    },
    {
      data: [
        { index: 0, embedding: [NaN, 1] },
        { index: 1, embedding: [0, 1] },
      ],
    },
    {
      data: [
        { index: 0, embedding: [Infinity, 1] },
        { index: 1, embedding: [0, 1] },
      ],
    },
    {
      data: [
        { index: 0, embedding: ["1", 0] },
        { index: 1, embedding: [0, 1] },
      ],
    },
  ])
    assert.throws(() => validateEmbeddings(raw, 2));
  assert.throws(() => normalizeVector([1, 0], 3), /dimensions/);
  assert.ok(
    normalizeVector([Number.MAX_VALUE, Number.MAX_VALUE]).every(
      Number.isFinite,
    ),
  );
  assert.throws(
    () => rankSemantic(["a"], [[1, 0]], [body("p", "text")], [[1, 0, 0]]),
    /Incompatible/,
  );
});

test("embedding batches are bounded, cancellation stops work and errors never echo transport secrets", async () => {
  const fake = fakeEmbeddings(),
    client = fake.client();
  const values = await client.embed(
    Array.from({ length: 65 }, (_, i) => `Input ${i}`),
    new Cancellation(),
  );
  assert.equal(values.length, 65);
  assert.deepEqual(
    fake.batches.map((b) => b.length),
    [32, 32, 1],
  );
  await assert.rejects(
    fake.client().embed(["x".repeat(16001)], new Cancellation()),
    /input limit/,
  );
  const cancel = new Cancellation();
  cancel.cancel();
  await assert.rejects(fake.client().embed(["text"], cancel), /cancelled/);
  const failing = new EmbeddingClient(config, async () => {
    throw Error("secret-test-token source-text");
  });
  await assert.rejects(
    failing.embed(["text"], new Cancellation()),
    (e) =>
      e instanceof Error && !/secret-test-token|source-text/.test(e.message),
  );
  await assert.rejects(
    failing.models(new Cancellation()),
    (e) =>
      e instanceof Error && !/secret-test-token|source-text/.test(e.message),
  );
  const http = new EmbeddingClient(config, async () => ({
    status: 401,
    body: { error: "secret-test-token" },
  }));
  await assert.rejects(http.embed(["x"], new Cancellation()), /HTTP 401/);
});

test("vocabulary cache reuses normalized vectors and invalidates content, endpoint, model, input format and dimensions", async () => {
  const fake = fakeEmbeddings(),
    cache = memoryCache(),
    passages = [body("A", "Zugehörigkeit")];
  const first = await new SemanticService(fake.client(), cache).prepare(
    engine,
    passages,
    new Cancellation(),
  );
  assert.equal(first.diagnostics.status, "success");
  assert.equal(first.diagnostics.cache, "miss");
  const requests = fake.batches.length;
  const second = await new SemanticService(fake.client(), cache).prepare(
    engine,
    passages,
    new Cancellation(),
  );
  assert.equal(second.diagnostics.cache, "hit");
  assert.equal(fake.batches.length - requests, 1);
  const entry = (await cache.read()) as VocabularyVectors;
  assert.ok(entry.vectors.every((v) => Math.abs(Math.hypot(...v) - 1) < 1e-9));
  const ids = engine.vocabulary.terms.map((t) => t.id),
    key = vocabularyKey(engine.vocabulary, config);
  for (const changed of [
    { ...config, modelIdentifier: "other-model" },
    { ...config, apiBaseURL: "http://127.0.0.1:1235/v1" },
    { ...config, instructionMode: "plain" as const },
    { ...config, queryInstruction: "Another retrieval task" },
  ])
    assert.throws(() =>
      validateCache(
        entry,
        vocabularyKey(engine.vocabulary, changed),
        ids,
        3,
        config.modelIdentifier,
      ),
    );
  const edited = JSON.parse(source);
  edited.terms[0].aliases.push("Synthetic controlled alias");
  assert.throws(() =>
    validateCache(
      entry,
      vocabularyKey(edited, config),
      ids,
      3,
      config.modelIdentifier,
    ),
  );
  assert.throws(() =>
    validateCache(
      { ...entry, version: 2 },
      key,
      ids,
      3,
      config.modelIdentifier,
    ),
  );
  assert.throws(() =>
    validateCache(entry, key, ids, 4, config.modelIdentifier),
  );
  assert.throws(() =>
    validateCache(
      { ...entry, vectors: entry.vectors.map((v, i) => (i ? v : [2, 0, 0])) },
      key,
      ids,
      3,
      config.modelIdentifier,
    ),
  );
  const changed = await new SemanticService(
    fakeEmbeddings(4).client(),
    cache,
  ).prepare(engine, passages, new Cancellation());
  assert.equal(changed.diagnostics.cache, "invalidated");
  assert.equal(changed.diagnostics.dimensions, 4);
  assert.equal(((await cache.read()) as VocabularyVectors).dimensions, 4);
  assert.ok(
    termInput(engine.get("concept.national-belonging")!, config).includes(
      "Instruct:",
    ),
  );
});

test("model and vector changes between embedding batches cannot mix incompatible embeddings", async () => {
  for (const change of ["model", "width"]) {
    let n = 0;
    const client = new EmbeddingClient(config, async (_m, _u, raw) => ({
      status: 200,
      body: {
        model:
          ++n > 1 && change === "model" ? "changed" : config.modelIdentifier,
        data: (raw as { input: string[] }).input.map((_, index) => ({
          index,
          embedding: n > 1 && change === "width" ? [1, 0, 0] : [1, 0],
        })),
      },
    }));
    await assert.rejects(
      client.embed(Array(33).fill("text"), new Cancellation()),
      /changed|dimensions/,
    );
  }
});

test("fusion preserves priority lexical candidates and independent semantic admission, with literal named-identity/calendar gates", () => {
  const ps = [
    body(
      "identity",
      "This study examines Germany, the Wehrmacht and Goethe as substantive historical objects, explaining how institutions, places and individuals shaped historical inquiry.",
    ),
  ];
  const lexical: CandidateRanking[] = engine.vocabulary.facets.map((f) => ({
    facet: f.id,
    candidates: engine.vocabulary.terms
      .filter((t) => t.facet === f.id)
      .slice(0, 7)
      .map((t, i) => ({
        id: t.id,
        rank: i + 1,
        score: 20 - i,
        priority: i === 0,
        signals: [],
      })),
  }));
  const semantic: SemanticMatches = new Map();
  for (const f of engine.vocabulary.facets) {
    const target = engine.vocabulary.terms.find(
      (t) =>
        t.facet === f.id &&
        !lexical
          .find((l) => l.facet === f.id)!
          .candidates.some((c) => c.id === t.id),
    )!;
    semantic.set(target.id, {
      id: target.id,
      score: 0.99,
      evidence: [{ ref: "identity", score: 0.99 }],
    });
  }
  for (const id of [
    "geo.germany",
    "actor.wehrmacht",
    "person.goethe",
    "chrono.2020s",
  ])
    semantic.set(id, {
      id,
      score: 1,
      evidence: [{ ref: "identity", score: 1 }],
    });
  const fused = fuseRankings(engine, lexical, semantic, ps),
    inventory = createInventory(engine, fused, ps, false, []);
  assert.equal(fused.length, 11);
  for (const f of lexical) {
    assert.ok(inventory.find((c) => c.id === f.candidates[0]!.id)!.admitted);
    if (!["geography", "institution", "person", "chronology"].includes(f.facet))
      assert.ok(
        inventory.some(
          (c) =>
            c.dimension === f.facet &&
            c.semanticDiscovered &&
            c.admitted &&
            c.admissionReason.includes("semantic"),
        ),
      );
  }
  const existing = new Set(
    lexical.flatMap((f) => f.candidates.map((c) => c.id)),
  );
  for (const c of inventory.filter((c) => c.semanticDiscovered && c.admitted))
    assert.ok(
      !["chronology", "geography", "institution", "person"].includes(
        c.dimension,
      ) || ["geo.germany", "actor.wehrmacht", "person.goethe"].includes(c.id),
    );
  assert.ok(
    !inventory.some((c) => c.id === "chrono.2020s") ||
      existing.has("chrono.2020s"),
  );
});

async function classify(
  semantic?: SemanticService,
  customDocument = document,
  customMetadata = metadata,
) {
  const seen: {
    expectedIds?: string[];
    evidence: { ref: string; text: string }[];
  }[] = [];
  const client = new LocalModelClient(
    {
      ...newProfile("mock"),
      modelIdentifier: "mock",
      contextTokens: 32768,
      generationTokens: 4000,
      maxRequests: 64,
      maxSeconds: 120,
    },
    async (_m, _u, raw) => {
      const p = JSON.parse(
        (raw as { messages: { content: string }[] }).messages[1]!.content,
      );
      seen.push(p);
      const result = p.expectedIds
        ? candidateReply(engine, p)
        : p.temporalEvidenceRefs
          ? { scopes: [yearScope(1942, 1945, "M-title-1")] }
          : { concepts: [], queries: [] };
      return {
        status: 200,
        body: {
          choices: [
            {
              finish_reason: "stop",
              message: { content: JSON.stringify(result) },
            },
          ],
        },
      };
    },
  );
  return {
    proposal: await classifyPublication(
      engine,
      customMetadata,
      customDocument,
      client,
      new Cancellation(),
      () => {},
      Date.now(),
      { semantic, diagnostics: true },
    ),
    seen,
  };
}

test("multilingual semantic evidence reaches actual adjudication and is reused without per-candidate embedding calls", async () => {
  const fake = fakeEmbeddings(),
    cache = memoryCache();
  const custom = {
    ...document,
    sections: [
      {
        id: "German",
        kind: "body" as const,
        location: "Conclusion",
        heading: "Conclusion",
        text: "Wir argumentieren, dass politische Zugehörigkeit durch die Grenzen der vorgestellten Gemeinschaft bestimmt wird.",
      },
    ],
  };
  const meta = {
    ...metadata,
    title: "Eine Untersuchung",
    abstract: "",
    publication: { ...metadata.publication, title: "Eine Untersuchung" },
  };
  const { proposal, seen } = await classify(
    new SemanticService(fake.client(), cache),
    custom,
    meta,
  );
  assert.equal(proposal.semantic?.status, "success");
  const candidate = proposal.adjudication!.inventory.find(
    (c) => c.id === "concept.national-belonging",
  )!;
  assert.ok(candidate.admitted);
  assert.ok(candidate.semanticScore! > 0.9);
  const request = seen.find((p) => p.expectedIds?.includes(candidate.id))!;
  assert.ok(request.evidence.some((p) => p.ref === "German-1"));
  const actual = proposal
    .adjudication!.batches.flatMap((b) => b.candidateEvidence)
    .find((c) => c.id === candidate.id)!;
  assert.ok(actual.required.includes("German-1"));
  assert.ok(actual.offered.includes("German-1"));
  assert.equal(proposal.adjudication!.coverage.decisionCoverageComplete, true);
  assert.equal(candidate.judgment?.score, 0); // Similarity never assigns a tag.
  const inputs = fake.batches.flat();
  assert.equal(
    inputs.filter(
      (t) =>
        t === makePassages(meta, custom).find((p) => p.id === "German-1")!.text,
    ).length,
    1,
  );
  assert.equal(proposal.diagnostics?.semantic?.dimensions, 3);
});

test("disabled and failed semantics preserve lexical output, deterministic chronology and explicit fallback diagnostics", async () => {
  const lexical = await classify();
  const failed = new SemanticService(
    new EmbeddingClient(config, async () => {
      throw Error("secret-test-token");
    }),
    memoryCache(),
  );
  const fallback = await classify(failed);
  assert.deepEqual(
    fallback.proposal.result.assignedTermIds,
    lexical.proposal.result.assignedTermIds,
  );
  assert.deepEqual(
    fallback.proposal.adjudication!.inventory.map((c) => c.id),
    lexical.proposal.adjudication!.inventory.map((c) => c.id),
  );
  assert.ok(fallback.proposal.result.assignedTermIds.includes("chrono.1940s"));
  assert.equal(lexical.proposal.semantic?.status, "disabled");
  assert.equal(fallback.proposal.semantic?.status, "fallback");
  assert.match(fallback.proposal.warnings.join(" "), /lexical retrieval only/);
  assert.doesNotMatch(
    JSON.stringify(fallback.proposal.diagnostics),
    /secret-test-token/,
  );
});

test("semantic configuration and encrypted credential identity are independent of saved inference profiles", () => {
  const values = new Map<string, unknown>(),
    prefs = {
      get: (k: string) => values.get(k),
      set: (k: string, v: unknown) => {
        values.set(k, v);
      },
    };
  const state = {
    version: 1 as const,
    activeId: "basalt",
    profiles: [
      {
        ...newProfile("basalt", "basalt"),
        modelIdentifier: "classification-model",
      },
    ],
  };
  writeProfiles(prefs, state);
  const before = values.get(PREF_PREFIX + "connections");
  assert.equal(readSemanticSettings(prefs).enabled, false);
  writeSemanticSettings(prefs, config);
  assert.equal(values.get(PREF_PREFIX + "connections"), before);
  assert.deepEqual(readProfiles(prefs), state);
  let encryptedStore = "";
  const credentials = sessionCredentials({
    read: () => encryptedStore || undefined,
    write: (v) => {
      encryptedStore = v;
    },
  });
  const baseline = state.profiles[0]!;
  credentials.set({ ...baseline, auth: "bearer" }, "classification-token");
  credentials.set(
    embeddingProfile({ ...config, auth: "bearer" }),
    "embedding-token",
  );
  assert.equal(
    credentials.get({ ...baseline, auth: "bearer" }),
    "classification-token",
  );
  assert.equal(
    credentials.get(embeddingProfile({ ...config, auth: "bearer" })),
    "embedding-token",
  );
  assert.equal(
    credentials.get(
      embeddingProfile({
        ...config,
        auth: "bearer",
        apiBaseURL: "http://127.0.0.1:5432/v1",
      }),
    ),
    undefined,
  );
  assert.doesNotMatch(
    JSON.stringify(values.get(PREF_PREFIX + "semanticConnection")),
    /embedding-token|classification-token/,
  );
});

test("native embedding transport permits only the saved embeddings/models routes and preserves network safeguards", async () => {
  const native = nativeInferenceFixture(({ url, body, headers }) => {
    assert.equal(url, config.apiBaseURL + "/embeddings");
    assert.equal(headers.authorization, "Bearer test-token");
    return {
      status: 200,
      body: {
        data: (body as { input: string[] }).input.map((_, index) => ({
          index,
          embedding: [1, 0],
        })),
      },
    };
  });
  const transport = zoteroTransport(config, "test-token", native, "embeddings");
  await new EmbeddingClient(config, transport).embed(
    ["synthetic"],
    new Cancellation(),
  );
  await assert.rejects(
    transport(
      "POST",
      config.apiBaseURL + "/chat/completions",
      {},
      1000,
      new Cancellation(),
    ),
    /destination/,
  );
  await assert.rejects(
    transport(
      "POST",
      "http://127.0.0.1:9999/v1/embeddings",
      {},
      1000,
      new Cancellation(),
    ),
    /destination/,
  );
  await assert.rejects(
    zoteroTransport(config, undefined, native)(
      "POST",
      config.apiBaseURL + "/embeddings",
      {},
      1000,
      new Cancellation(),
    ),
    /destination/,
  );
});

test("native cache persists atomically and reports missing/stale/compatible cache status", async () => {
  const files = new Map<string, unknown>(),
    writes: string[] = [];
  const cache = nativeEmbeddingCache("/test-profile", {
    exists: async (p) => files.has(p),
    readJSON: async (p) => files.get(p),
    writeJSON: async (p, v, o) => {
      assert.equal(o.tmpPath, p + ".tmp");
      writes.push(p);
      files.set(p, v);
    },
  });
  const host = {
    Prefs: { get: () => undefined },
    HistoryAutoTaggerSemantic: { cache, vocabulary: async () => engine },
  };
  assert.match(await embeddingCacheStatus(host, config), /empty/);
  const fake = fakeEmbeddings();
  await new SemanticService(fake.client(), cache).prepare(
    engine,
    [body("A", "Zugehörigkeit")],
    new Cancellation(),
  );
  assert.equal(writes.length, 1);
  assert.match(
    await embeddingCacheStatus(host, config),
    /1566 terms, 3 dimensions/,
  );
  assert.match(
    await embeddingCacheStatus(host, { ...config, modelIdentifier: "another" }),
    /stale/,
  );
});

async function adjudicateHybrid(
  ps: Passage[],
  matches: SemanticMatches,
  contextTokens = 8192,
  answer?: (ids: string[], n: number, refs: string[]) => unknown[],
) {
  const { adjudicate } = await import("../src/classification/adjudication.ts"),
    { RequestBudget } = await import("../src/llm/client.ts");
  const rankings = fuseRankings(engine, [], matches, ps),
    inventory = createInventory(engine, rankings, ps, false, []);
  const settings = {
      ...newProfile("mock"),
      modelIdentifier: "mock",
      contextTokens,
      generationTokens: 1000,
      maxRequests: 32,
      maxSeconds: 120,
    },
    budget = new RequestBudget(settings),
    cancel = new Cancellation();
  const seen: {
    expectedIds: string[];
    evidence: { ref: string }[];
    dimensions: {
      candidates: {
        additionalEvidenceRefs?: string[];
        previousJudgment?: unknown;
      }[];
    }[];
  }[] = [];
  const client = new LocalModelClient(settings, async (_m, _u, raw) => {
    const p = JSON.parse(
      (raw as { messages: { content: string }[] }).messages[1]!.content,
    );
    seen.push(p);
    const data = {
      decisions:
        answer?.(
          p.expectedIds,
          seen.filter((p) => p.expectedIds.length).length,
          p.evidence.map((e: { ref: string }) => e.ref),
        ) ??
        p.expectedIds.map((id: string) => ({
          id,
          score: 0,
          evidence: [],
          rationale: "No substantive investigation.",
        })),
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
          { finish_reason: "stop", message: { content: JSON.stringify(data) } },
        ],
      },
    };
  });
  const result = await adjudicate({
    engine,
    metadata,
    passages: ps,
    inventory,
    temporal: [],
    frames: [],
    budget,
    cancel,
    usableChars: 1000,
    onProgress: () => {},
    infer: (m, s) =>
      client.complete(m, budget, cancel, s, undefined, {
        retryMalformed: false,
      }),
  });
  return { ...result, seen };
}

test("semantic evidence survives adaptive batch reduction without losing candidate coverage", async () => {
  const ids = ["subject.propaganda", "subject.disability", "subject.exile"];
  const ps = ids.flatMap((_, i) =>
    [0, 1].map((j) =>
      body(
        `${i}-${j}`,
        `Quellenbeobachtung ${i}-${j}. ` +
          "Synthetischer Quellenbefund. ".repeat(25),
      ),
    ),
  );
  const matches: SemanticMatches = new Map(
    ids.map((id, i) => [
      id,
      {
        id,
        score: 1 - i * 0.01,
        evidence: [
          { ref: `${i}-0`, score: 1 },
          { ref: `${i}-1`, score: 0.9 },
        ],
      },
    ]),
  );
  const result = await adjudicateHybrid(ps, matches, 4096);
  assert.equal(result.record.coverage.decisionCoverageComplete, true);
  assert.ok(result.seen.filter((p) => p.expectedIds.length).length > 1);
  for (const b of result.record.batches.filter((b) => b.expectedIds.length))
    for (const c of b.candidateEvidence) {
      const semanticRef = matches.get(c.id)!.evidence[0]!.ref;
      assert.ok(c.required.includes(semanticRef));
      assert.ok(b.evidenceRefs.includes(semanticRef));
      assert.ok(c.required.every((ref) => b.evidenceRefs.includes(ref)));
    }
});

test("focused repair receives additional semantic passages without regenerating embeddings", async () => {
  const id = "concept.national-belonging",
    ps = Array.from({ length: 12 }, (_, i) =>
      body(
        `S${i}`,
        `Quellenbeobachtung ${i}. ` +
          "Politische Zugehörigkeit und die Grenzen der vorgestellten Gemeinschaft. ".repeat(
            4,
          ),
      ),
    );
  const matches: SemanticMatches = new Map([
    [
      id,
      {
        id,
        score: 1,
        evidence: ps
          .slice(0, 8)
          .map((p, i) => ({ ref: p.id, score: 1 - i * 0.02 })),
      },
    ],
  ]);
  const result = await adjudicateHybrid(ps, matches, 8192, (ids, n, refs) =>
    ids.map((id) => ({
      id,
      score: 3,
      evidence:
        n === 1
          ? ["S0"]
          : ["S0", refs.find((ref) => ref !== "S0" && ref !== "S1")!],
      rationale: "Substantive political membership argument.",
    })),
  );
  const c = result.record.inventory.find((c) => c.id === id)!;
  assert.equal(c.offered, 2);
  assert.equal(c.history.length, 2);
  const repair = result.seen.find((p) =>
    p.dimensions.flatMap((d) => d.candidates).some((c) => c.previousJudgment),
  )!;
  const extra = repair.dimensions.flatMap((d) => d.candidates)[0]!
    .additionalEvidenceRefs!;
  assert.ok(
    extra.length &&
      extra.every((ref) => repair.evidence.some((p) => p.ref === ref)),
  );
  assert.ok(
    extra.every((ref) => !result.seen[0]!.evidence.some((p) => p.ref === ref)),
  );
  assert.equal(c.validationStatus, "accepted");
});

test("a semantic named-entity positive requires a citation that establishes its literal identity", async () => {
  const id = "geo.germany",
    ps = [
      body("identity", "Germany is named in the research material."),
      body(
        "semantic",
        "This study examines contested borders through maps and their political meanings.",
      ),
    ];
  const matches: SemanticMatches = new Map([
    [id, { id, score: 1, evidence: [{ ref: "semantic", score: 1 }] }],
  ]);
  const result = await adjudicateHybrid(ps, matches, 8192, (ids) =>
    ids.map((id) => ({
      id,
      score: 3,
      evidence: ["semantic"],
      rationale: "Substantive geographical investigation.",
    })),
  );
  const c = result.record.inventory.find((c) => c.id === id)!;
  assert.equal(c.validationStatus, "withheld");
  assert.match(
    c.validationIssues.join(" "),
    /Named identity requires cited lexical grounding/,
  );
  assert.ok(result.seen[0]!.evidence.some((e) => e.ref === "identity"));
});

test("corrupt embedding responses produce explicit lexical fallbacks instead of partial semantic rankings", async () => {
  const invalid = new SemanticService(
    new EmbeddingClient(config, async () => ({
      status: 200,
      body: { data: [{ index: 0, embedding: [0, 0] }] },
    })),
    memoryCache(),
  );
  const result = await invalid.prepare(
    engine,
    [body("A", "Synthetic text")],
    new Cancellation(),
  );
  assert.equal(result.diagnostics.status, "fallback");
  assert.equal(result.matches.size, 0);
  assert.match(result.diagnostics.error!, /zero norm/);
});

test("semantic ranking gives the host a turn to cancel before computing matches", async () => {
  const cancel = new Cancellation();
  const service = new SemanticService(fakeEmbeddings().client(), memoryCache());
  await assert.rejects(
    service.prepare(
      engine,
      [
        body(
          "P1",
          "This study examines National Belonging in regional communities.",
        ),
      ],
      cancel,
      (stage) => {
        if (stage.startsWith("Ranking vocabulary"))
          setTimeout(() => cancel.cancel(), 0);
      },
    ),
    /Classification cancelled/u,
  );
});
