import assert from "node:assert/strict";
import { test } from "node:test";
import { classifyPublication } from "../src/classification/pipeline.ts";
import { citedGeographyIdentity } from "../src/classification/identity.ts";
import { mapTitleGeography } from "../src/classification/title-geography.ts";
import { readCompactDiagnostics } from "../src/classification/compact-diagnostics.ts";
import {
  type Passage,
  type PublicationMetadata,
} from "../src/classification/evidence.ts";
import { Cancellation, LocalModelClient } from "../src/llm/client.ts";
import { VocabularyEngine } from "../src/vocabulary/engine.ts";
import {
  candidateReply,
  type AdjudicationPayload,
} from "./fixtures/adjudication.ts";
import { engine, metadata, proposal } from "./fixtures/batch.ts";

const titleEvidence = (text: string): Passage => ({
  id: "M-title-1",
  kind: "title",
  location: "Bibliographic title",
  text,
});
const ids = (title: string, vocabulary = engine) =>
  mapTitleGeography(vocabulary, [titleEvidence(title)]).map((d) => d.termId);
const westGermany =
  "West Germany and the Iron Curtain: Environment, Economy, and Culture in the Borderlands";
const defenceEstate =
  "An Environmental History of the UK Defence Estate, 1945 to the Present";
const thirdReich =
  "How Green Were the Nazis? Nature, Environment, and Nation in the Third Reich";
const warUponTheLand =
  "War upon the Land: Military Strategy and the Transformation of Southern Landscapes during the American Civil War";

test("explicit English and German geographic subjects yield direct title evidence", () => {
  for (const [title, expected] of [
    [defenceEstate, ["united-kingdom"]],
    [thirdReich, ["germany"]],
    [westGermany, ["federal-republic-of-germany-state"]],
    ["Everyday Life in Nazi Germany", ["germany"]],
    ["Slavery in the American South", ["united-states"]],
    ["Industrialization in Bavaria", ["bavaria"]],
    ["A History of France and Germany", ["france", "germany"]],
    ["Environmental Policy in the Soviet Union", ["soviet-union"]],
    ["Geschichte Frankreichs und Deutschlands", ["france", "germany"]],
    ["Industrialisierung in Bayern", ["bavaria"]],
    ["Alltag in der Sowjetunion", ["soviet-union"]],
    ["Alltag im Dritten Reich", ["germany"]],
    ["Alltag im nationalsozialistischen Deutschland", ["germany"]],
    [
      "Umweltpolitik in der DDR und der BRD",
      ["german-democratic-republic-state", "federal-republic-of-germany-state"],
    ],
    [
      "Wohnungsbau in der Deutschen Demokratischen Republik",
      ["german-democratic-republic-state"],
    ],
    [
      "Wohnungsbau in der Bundesrepublik Deutschland",
      ["federal-republic-of-germany-state"],
    ],
    [
      "Stadtplanung in Ostdeutschland während des Kalten Krieges",
      ["german-democratic-republic-state"],
    ],
    [
      "Housing in East Germany, 1950–1980",
      ["german-democratic-republic-state"],
    ],
    ["Umweltpolitik im Deutschen Reich, 1880–1910", ["german-empire"]],
    ["Slaverei im Amerikanischen Süden", ["united-states"]],
    ["Politics in British India", ["british-india"]],
    ["Politics in the German Colonial Empire", ["german-colonial-empire"]],
    ["British rule in India", ["india"]],
    ["History of the UK Defence Estate in Cyprus", ["cyprus"]],
    ["France in the Eighteenth Century", ["france"]],
  ] as const) {
    const actual = mapTitleGeography(engine, [titleEvidence(title)]);
    assert.deepEqual(
      actual.map((d) => d.termId),
      expected.map((id) => `geo.${id}`),
      title,
    );
    assert.ok(
      actual.every(
        (d) => d.status === "direct" && d.evidence[0]?.includes(title),
      ),
      title,
    );
  }
});

test("title evidence defers incidental places, names of works and ambiguous historic or regional readings", () => {
  for (const title of [
    warUponTheLand,
    "A Study of the Films of Anatole France",
    "A Portrait of Irving Berlin",
    "Painting in “A History of France”",
    "Zum Roman: „Alltag im Dritten Reich“",
    "A Review of Industrialization in Bavaria",
    "Research Methods: A Lecture Delivered in France",
    "Industrial Policy at the University of France",
    "The Berlin Conference",
    "Berlin University and Environmental Policy",
    "British and German Industrialization",
    "United States military operations in Hawaiʻi",
    "Oil extraction in East Germany",
    "Flooding in West Germany, 2021",
    "Umweltpolitik im Deutschen Reich",
    "Umweltpolitik im Deutschen Reich, 1933–1945",
    "Policies in the Soviet Union, 2004–2020",
    "Everyday life in Nazi Germany, 1950–1960",
    "Industry in Hanover",
    "Environmental governance in Georgia",
    "Life in Britain",
    "Reconstruction in the ddr",
    "A Debate on Germany",
  ])
    assert.deepEqual(ids(title), [], title);
  assert.deepEqual(
    mapTitleGeography(engine, [
      { ...titleEvidence(westGermany), kind: "body" },
    ]),
    [],
  );
});

test("custom vocabulary uses its own identities, safe contextual expressions, and explicit hierarchy", () => {
  const vocabulary = structuredClone(engine.vocabulary);
  const city = {
    ...engine.get("geo.bavaria")!,
    id: "local.town",
    label: "Example Town",
    aliases: [],
    broader: ["local.district"],
    implies: ["local.district"],
    geographical_scope: [],
    related: [],
  };
  const district = {
    ...engine.get("geo.germany")!,
    id: "local.district",
    label: "Example District",
    aliases: [],
    broader: [],
    implies: [],
    geographical_scope: [],
    related: [],
  };
  const annotated = {
    expression: "The Old District",
    candidate_term_ids: ["local.district"],
    scope_note: "The historical district.",
    title_geography: { term_id: "local.district" },
  };
  const data = {
    ...vocabulary,
    facets: vocabulary.facets.filter((f) => f.id === "geography"),
    term_count: 2,
    terms: [city, district],
    contextual_search_expressions: [annotated],
  };
  const custom = new VocabularyEngine(JSON.stringify(data), { custom: true });
  const title = "Industry in Example Town";
  const result = custom.evaluate({
    publication: metadata.publication,
    decisions: mapTitleGeography(custom, [titleEvidence(title)]),
  });
  assert.deepEqual(result.assignedTermIds, ["local.district", "local.town"]);
  assert.deepEqual(result.terms[0]!.inferencePaths, [
    ["local.town", "local.district"],
  ]);
  assert.deepEqual(ids("History in the Old District", custom), [
    "local.district",
  ]);
  assert.deepEqual(ids("History in Bavaria", custom), []);

  const { title_geography, ...browseOnly } = annotated;
  const legacy = new VocabularyEngine(
    JSON.stringify({ ...data, contextual_search_expressions: [browseOnly] }),
    { custom: true },
  );
  assert.deepEqual(ids("History in the Old District", legacy), []);
  assert.throws(
    () =>
      new VocabularyEngine(
        JSON.stringify({
          ...data,
          contextual_search_expressions: [
            {
              ...annotated,
              title_geography: { ...title_geography, term_id: "local.town" },
            },
          ],
        }),
        { custom: true },
      ),
    /invalid title geography term/u,
  );
});

const document = {
  source: "metadata-only" as const,
  sections: [],
  extractionMs: 0,
  warnings: [],
  incomplete: true,
};
const settings = {
  ...proposal().settings,
  contextTokens: 32768,
  generationTokens: 4000,
  maxRequests: 24,
};

test("verified title geography survives failed inference with original provenance and inheritance", async () => {
  const m: PublicationMetadata = {
    ...metadata,
    title: westGermany,
    publication: { ...metadata.publication, title: westGermany },
  };
  const client = new LocalModelClient(settings, async () => {
    throw new Error("Synthetic transport failure");
  });
  const p = await classifyPublication(
    engine,
    m,
    document,
    client,
    new Cancellation(),
    undefined,
    undefined,
    { diagnostics: true },
  );
  assert.ok(p.inference.requests > 0);
  assert.deepEqual(
    p.result.assignedTermIds.filter((id) => id.startsWith("geo.")),
    [
      "geo.central-europe",
      "geo.europe",
      "geo.federal-republic-of-germany-state",
      "geo.germany",
    ],
  );
  const report = readCompactDiagnostics(p.compactDiagnostics)!;
  const root = report.candidates.find(
    (c) => c.id === "geo.federal-republic-of-germany-state",
  )!;
  assert.equal(root.assignmentSource, "deterministic");
  assert.equal(root.offered, 0);
  assert.match(
    String(root.deterministic),
    /Deterministic title-derived geography/u,
  );
  assert.deepEqual(root.evidenceRefs, ["M-title-1"]);
  assert.deepEqual(
    report.assignments.find((a) => a.id === "geo.germany")?.inferencePaths,
    [["geo.federal-republic-of-germany-state", "geo.germany"]],
  );
  assert.ok(
    p.diagnostics?.validation.some(
      (step) =>
        (step as { stage?: string }).stage === "deterministic title geography",
    ),
  );
});

test("additional content gains geographic coverage without offering the verified title root again", async () => {
  const title = "Industrialization in Bavaria";
  const m = {
    ...metadata,
    title,
    publication: { ...metadata.publication, title },
    abstract:
      "This comparative study investigates industrialization in Bavaria and France. It examines textile production in France as a separate principal case study, with original evidence about French factory workers.",
  };
  const offered = new Set<string>();
  const client = new LocalModelClient(settings, async (_method, _url, raw) => {
    const payload = JSON.parse(
      (raw as { messages: { content: string }[] }).messages[1]!.content,
    ) as AdjudicationPayload & { temporalEvidenceRefs?: string[] };
    payload.expectedIds?.forEach((id) => offered.add(id));
    const output = payload.temporalEvidenceRefs
      ? { scopes: [] }
      : payload.expectedIds
        ? candidateReply(engine, payload, ["geo.france"])
        : {
            concepts: [
              {
                facet: "geography",
                concept: "France",
                uncertain: false,
                evidence: ["M-abstract-1"],
              },
            ],
            queries: [],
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
  const p = await classifyPublication(
    engine,
    m,
    document,
    client,
    new Cancellation(),
  );
  const report = p.compactDiagnostics!;
  assert.ok(offered.has("geo.france"));
  assert.ok(!offered.has("geo.bavaria"));
  assert.equal(
    report.assignments.find((a) => a.id === "geo.bavaria")?.source,
    "deterministic",
  );
  assert.equal(
    report.assignments.find((a) => a.id === "geo.france")?.source,
    "direct",
  );
  const europePaths = report.assignments.find((a) => a.id === "geo.europe")
    ?.inferencePaths as string[][];
  assert.deepEqual(
    europePaths.filter((path) =>
      ["geo.bavaria", "geo.france"].includes(path[0]!),
    ),
    [
      ["geo.bavaria", "geo.germany", "geo.central-europe", "geo.europe"],
      ["geo.france", "geo.western-europe", "geo.europe"],
    ],
  );
});

test("cited geographic identities recognize regional variants and preserve historical entities", () => {
  const cases = [
    [
      "geo.ruhr-region",
      "Citizenship and denunciation in the Wartime Ruhr",
      true,
    ],
    [
      "geo.ruhr-region",
      "This study examines settlement along the Ruhr River.",
      false,
    ],
    [
      "geo.ruhr-region",
      "Published in the Ruhr Region by a regional press.",
      false,
    ],
    [
      "geo.tanganyika",
      "This article examines land tenure under the British Mandate of Tanganyika.",
      true,
    ],
    [
      "geo.tanganyika",
      "This article studies fisheries in Lake Tanganyika.",
      false,
    ],
    [
      "geo.tanzania",
      "This article examines land tenure in interwar Tanganyika.",
      false,
    ],
    [
      "geo.belgian-congo",
      "This study investigates medicine in the Belgian Congo.",
      true,
    ],
    [
      "geo.congo-free-state",
      "This study investigates authority in the Congo Free State.",
      true,
    ],
    [
      "geo.democratic-republic-of-the-congo",
      "This study investigates medicine in the colonial Congo.",
      false,
    ],
  ] as const;
  for (const [id, text, expected] of cases)
    for (const kind of ["title", "abstract", "body"] as const)
      assert.equal(
        citedGeographyIdentity(engine, id, [{ ...titleEvidence(text), kind }]),
        expected,
        `${kind}: ${text}`,
      );
  assert.deepEqual(ids("Land Tenure in Tanganyika Territory"), [
    "geo.tanganyika",
  ]);
  assert.deepEqual(ids("Fisheries in Lake Tanganyika"), []);
  assert.deepEqual(ids("Land Tenure in Belgian Congo"), ["geo.belgian-congo"]);
  const result = engine.evaluate({
    publication: metadata.publication,
    decisions: mapTitleGeography(engine, [
      titleEvidence("Land Tenure in Belgian Congo"),
    ]),
  });
  assert.ok(result.assignedTermIds.includes("geo.central-africa"));
  assert.ok(
    !result.assignedTermIds.includes("geo.democratic-republic-of-the-congo"),
  );
});
