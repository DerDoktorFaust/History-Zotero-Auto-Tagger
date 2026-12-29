import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { VocabularyEngine } from "../src/vocabulary/engine.ts";
import { adaptiveAdmission } from "../src/classification/adaptive.ts";
import {
  adjudicate,
  adjudicationSchema,
  createInventory,
} from "../src/classification/adjudication.ts";
import {
  addGenreHypotheses,
  publicationForm,
} from "../src/classification/genre.ts";
import {
  LocalModelClient,
  RequestBudget,
  Cancellation,
} from "../src/llm/client.ts";
import { newProfile } from "../src/llm/profiles.ts";
import { metadata } from "./fixtures/multidimensional.ts";
import type {
  Passage,
  PublicationMetadata,
} from "../src/classification/evidence.ts";
import type { CandidateRanking } from "../src/classification/trace.ts";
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
  section: id,
  location: id,
});
const rank = (ids: string[], admitted = true): CandidateRanking[] =>
  engine.vocabulary.facets.map((f) => ({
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
interface Payload {
  expectedIds: string[];
  checkDimensions: string[];
  dimensions: { id: string; relevanceRule: string }[];
  publicationGenreContext?: { creators: string[]; publicationForm: string };
}
async function run(
  ids: string[],
  ps: Passage[],
  meta: PublicationMetadata = metadata,
) {
  const settings = {
    ...newProfile("mock"),
    modelIdentifier: "mock",
    contextTokens: 32768,
    generationTokens: 4000,
    maxRequests: 16,
    maxSeconds: 120,
  };
  const budget = new RequestBudget(settings),
    cancel = new Cancellation();
  const seen: { system: string; payload: Payload }[] = [];
  const inventory = createInventory(engine, rank(ids), ps, false, []);
  const client = new LocalModelClient(settings, async (_method, _url, raw) => {
    const messages = (raw as { messages: { content: string }[] }).messages;
    const p: Payload = JSON.parse(messages[1]!.content);
    seen.push({ system: messages[0]!.content, payload: p });
    return {
      status: 200,
      body: {
        choices: [
          {
            finish_reason: "stop",
            message: {
              content: JSON.stringify({
                decisions: p.expectedIds.map((id) => ({
                  id,
                  score: 2,
                  evidence: [ps[0]!.id],
                  rationale: "Independently substantial investigation.",
                  scholarly: {
                    relationship:
                      engine.get(id)!.facet === "discipline"
                        ? "disciplinary_orientation"
                        : "not_applicable",
                    explanation:
                      engine.get(id)!.facet === "discipline"
                        ? "The publication establishes substantive disciplinary orientation."
                        : "",
                  },
                })),
                checks: p.checkDimensions.map((id) => ({
                  id,
                  status: "not_applicable",
                  rationale: "No relevant coverage.",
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
    metadata: meta,
    passages: ps,
    inventory,
    temporal: [],
    frames: [],
    budget,
    cancel,
    usableChars: 15000,
    onProgress: () => {},
    infer: (m, s) =>
      client.complete(m, budget, cancel, s, undefined, {
        retryMalformed: false,
      }),
  });
  return { ...result, seen };
}

test("relevance instructions reach model for historical periods, cited historians, disciplines and independent collection contributions", async () => {
  const ids = [
    "period.nazi-period",
    "discipline.literature",
    engine.vocabulary.terms.find((t) => t.facet === "person")!.id,
  ];
  const ps = [
    {
      ...body(
        "A",
        "This chapter investigates a substantial secondary subject. Later historiographical discussion cites scholars and mentions technical metadata errors as background only.",
      ),
      kind: "abstract" as const,
    },
  ];
  const r = await run(ids, ps);
  const rules = new Map(
    r.seen.flatMap((s) =>
      s.payload.dimensions.map((d) => [d.id, d.relevanceRule] as const),
    ),
  );
  assert.match(
    rules.get("period")!,
    /later historiographical discussion.*independently investigated/u,
  );
  assert.match(rules.get("person")!, /historians cited.*biography/u);
  assert.match(
    rules.get("discipline")!,
    /technical limitations.*metadata errors/u,
  );
  assert.ok(
    r.seen.every((s) =>
      /Would a researcher deliberately searching/u.test(s.system),
    ),
  );
  assert.match(
    r.seen[0]!.system,
    /score of 2 requires independent scholarly relevance/u,
  );
  assert.match(
    r.seen[0]!.system,
    /edited collections, independently substantial contributions count/u,
  );
  assert.match(
    r.seen[0]!.system,
    /monographs, substantial chapter investigations count/u,
  );
  assert.equal(r.record.coverage.admitted, ids.length);
  assert.equal(r.record.coverage.invalid, 0);
  assert.ok(r.record.inventory.every((c) => c.judgment && c.offered === 1));
  assert.ok(!JSON.stringify(adjudicationSchema(ids, ["A"])).includes("anyOf"));
});

test("adaptive priority favors principal scope over many peripheral passages and retains protected admissions", () => {
  const ids = ["geo.germany", "geo.berlin", "geo.austria"];
  const ps = [
    body(
      "scope",
      "This book investigates Germany as the geographical frame of its principal historical argument about institutions, political change and social practices across communities.",
    ),
    ...Array.from({ length: 8 }, (_, i) =>
      body(
        `P${i}`,
        "Berlin and Austria appear in comparative narrative details about travel and later reception. The accounts describe places along an itinerary without independent investigation.",
      ),
    ),
  ];
  const inventory = createInventory(engine, rank(ids, false), ps, false, []);
  inventory.find((c) => c.id === "geo.austria")!.admitted = true;
  adaptiveAdmission(
    engine,
    inventory,
    metadata,
    ps,
    {
      concepts: [
        {
          facet: "geography",
          concept: "Germany",
          uncertain: false,
          evidence: ["scope"],
        },
      ],
      queries: [],
    },
    { maxCandidates: 32, maxAdditional: 1, perDimension: 1 },
  );
  assert.ok(inventory.find((c) => c.id === "geo.germany")!.adaptive!.admitted);
  assert.equal(inventory.find((c) => c.id === "geo.berlin")!.admitted, false);
  assert.match(
    inventory.find((c) => c.id === "geo.germany")!.adaptive!.reason,
    /principal subject analysis/u,
  );
  assert.ok(inventory.find((c) => c.id === "geo.austria")!.admitted);
});

test("contents and term-associated chapter framing outrank unrelated scope cues", () => {
  const ids = ["geo.germany", "geo.berlin"];
  const ps = [
    {
      ...body(
        "TOC",
        "Germany: an independent investigation of institutions and political change",
      ),
      kind: "contents" as const,
    },
    body(
      "P",
      "This book investigates institutional power and social change across communities. Berlin is mentioned as a brief comparison in the reception of this scholarship.",
    ),
  ];
  const inventory = createInventory(engine, rank(ids, false), ps, false, []);
  adaptiveAdmission(
    engine,
    inventory,
    metadata,
    ps,
    { concepts: [], queries: [] },
    { maxCandidates: 32, maxAdditional: 1, perDimension: 1 },
  );
  assert.ok(inventory.find((c) => c.id === "geo.germany")!.adaptive!.admitted);
  assert.equal(
    inventory.find((c) => c.id === "geo.berlin")!.adaptive!.eligible,
    false,
  );
});

const forms = [
  "genre.edited-scholarly-collection",
  "genre.specialized-monograph",
];
const edited = {
  ...metadata,
  itemType: "book",
  creators: ["editor: Synthetic Editor"],
};
const collectionEvidence: Passage[] = [
  {
    ...body(
      "A",
      "This edited collection brings together multiple contributors. This book examines political change through independently substantial chapters and comparative research arguments.",
    ),
    kind: "abstract",
  },
];
test("supported collection form withholds monograph without losing raw judgment or candidate accounting", async () => {
  const r = await run(forms, collectionEvidence, edited);
  const monograph = r.record.inventory.find((c) => c.id === forms[1])!;
  assert.equal(monograph.judgment!.score, 2);
  assert.equal(monograph.history[0]!.validationStatus, "accepted");
  assert.equal(monograph.validationStatus, "withheld");
  assert.equal(
    r.decisions.find((d) => d.termId === forms[1])!.status,
    "uncertain",
  );
  assert.equal(
    r.record.inventory.find((c) => c.id === forms[0])!.validationStatus,
    "accepted",
  );
  assert.equal(r.dimensions.find((d) => d.id === "genre")!.valid, false);
  assert.equal(r.record.coverage.admitted, 2);
  assert.equal(
    r.seen[0]!.payload.publicationGenreContext!.publicationForm,
    "edited_collection",
  );
  assert.deepEqual(
    r.seen[0]!.payload.publicationGenreContext!.creators,
    edited.creators,
  );
  const inv = createInventory(engine, [], collectionEvidence, false, []);
  addGenreHypotheses(engine, inv, edited, collectionEvidence);
  assert.ok(inv.some((c) => c.genreGuidance?.role === "edited_collection"));
  assert.ok(!inv.some((c) => c.genreGuidance?.role === "focused_research"));
});

test("unresolved genre conflict stays uncertain; compatible monograph and historiographical intervention survive", async () => {
  const ambiguous = [
    {
      ...body(
        "A",
        "This study investigates political change and the social mechanisms of institutional power through a sustained original scholarly argument.",
      ),
      kind: "abstract" as const,
    },
  ];
  assert.equal(publicationForm(edited, ambiguous), "uncertain");
  const unresolved = await run(forms, ambiguous, edited);
  assert.ok(
    unresolved.record.inventory.every((c) => c.validationStatus === "withheld"),
  );
  const compatible = await run(
    [forms[1]!, "genre.historiographical-intervention"],
    ambiguous,
    { ...metadata, itemType: "book" },
  );
  assert.ok(
    compatible.record.inventory.every((c) => c.validationStatus === "accepted"),
  );
  const author = {
    ...metadata,
    itemType: "book",
    creators: ["author: Synthetic Author"],
  };
  const monograph = [
    {
      ...body(
        "A",
        "This monograph investigates institutional change as a sustained scholarly argument about political power and social relations.",
      ),
      kind: "abstract" as const,
    },
  ];
  assert.equal(publicationForm(author, monograph), "monograph");
  const resolved = await run(forms, monograph, author);
  assert.equal(
    resolved.record.inventory.find((c) => c.id === forms[0])!.validationStatus,
    "withheld",
  );
  assert.equal(
    resolved.record.inventory.find((c) => c.id === forms[1])!.validationStatus,
    "accepted",
  );
});

test("inclusive victims parent inherits; explicit parent rejection remains a review conflict", () => {
  const child = {
    termId: "actor.victims",
    status: "direct" as const,
    rationale: "Substantive victimization study.",
    evidence: ["A"],
  };
  const inherited = engine.evaluate({
    publication: metadata.publication,
    decisions: [child],
  });
  assert.ok(inherited.assignedTermIds.includes("actor.victims-and-survivors"));
  const blocked = engine.evaluate({
    publication: metadata.publication,
    decisions: [
      child,
      { ...child, termId: "actor.victims-and-survivors", status: "rejected" },
    ],
  });
  assert.ok(
    blocked.conflicts.some(
      (c) =>
        c.kind === "blocked-implication" &&
        c.termId === "actor.victims-and-survivors",
    ),
  );
});

test("a limited global adaptive round favors stronger scope across dimensions", () => {
  const ids = ["geo.berlin", "subject.disability"];
  const ps = [
    body(
      "scope",
      "This book investigates disability as a principal historical subject, explaining institutions and social change across communities through sustained analysis of political rights.",
    ),
    ...Array.from({ length: 4 }, (_, i) =>
      body(
        `C${i}`,
        "Berlin appears as a geographical comparison within the narrative evidence about scholarly reception, travel and accounts of political events in different communities.",
      ),
    ),
  ];
  const inventory = createInventory(engine, rank(ids, false), ps, false, []);
  adaptiveAdmission(
    engine,
    inventory,
    metadata,
    ps,
    {
      concepts: [
        {
          facet: "subject",
          concept: "Disability",
          uncertain: false,
          evidence: ["scope"],
        },
      ],
      queries: [],
    },
    { maxCandidates: 32, maxAdditional: 1, perDimension: 1 },
  );
  assert.ok(
    inventory.find((c) => c.id === "subject.disability")!.adaptive!.admitted,
  );
  assert.equal(inventory.find((c) => c.id === "geo.berlin")!.admitted, false);
});
