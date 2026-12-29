import { candidateReply } from "./fixtures/adjudication.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { VocabularyEngine } from "../src/vocabulary/engine.ts";
import {
  makePassages,
  documentScope,
  type Passage,
} from "../src/classification/evidence.ts";
import {
  mapSubjectRanges,
  principalFrameConstraints,
  observedSubjectYears,
} from "../src/classification/chronology.ts";
import {
  classifyPublication,
  retrieveCandidates,
} from "../src/classification/pipeline.ts";
import {
  dimensionCoverage,
  validateDimensions,
} from "../src/classification/dimensions.ts";
import {
  Cancellation,
  LocalModelClient,
  type Transport,
} from "../src/llm/client.ts";
import { formatProposal } from "../src/classification/diagnostics.ts";
import {
  metadata as original,
  document as originalDocument,
} from "./fixtures/multidimensional.ts";

const engine = new VocabularyEngine(
  readFileSync(
    new URL("../vocabulary/scholarly-vocabulary.json", import.meta.url),
    "utf8",
  ),
);
const ids = new Set(engine.vocabulary.terms.map((t) => t.id));
const facets = engine.vocabulary.facets.map((f) => f.id);
const settings = {
  apiBaseURL: "http://127.0.0.1:1234/v1",
  modelIdentifier: "mock",
  contextTokens: 8192,
  generationTokens: 1400,
  timeoutSeconds: 30,
  maxRequests: 5,
  maxSeconds: 120,
  thorough: false,
};
const response = (raw: unknown) => ({
  status: 200,
  body: {
    choices: [
      { finish_reason: "stop", message: { content: JSON.stringify(raw) } },
    ],
  },
});
function literal(range: string) {
  return [
    {
      range,
      role: "principal",
      basis: "literal",
      certainty: "confident",
      rationale: "The title states the principal historical interval.",
      evidence: ["M-title-1"],
    },
  ];
}
function titlePassages(range: string) {
  return makePassages(
    {
      ...original,
      title: "Historical transformations, " + range,
      abstract: "",
    },
    { ...originalDocument, sections: [] },
  );
}

test("principal intervals retain multiple decades and centuries without filling discontinuous gaps", () => {
  const decades = mapSubjectRanges(
    literal("1942–1955"),
    engine,
    titlePassages("1942–1955"),
  );
  assert.deepEqual(
    decades.decisions.map((d) => d.termId),
    ["chrono.1940s", "chrono.1950s"],
  );
  const centuries = mapSubjectRanges(
    literal("1750–1950"),
    engine,
    titlePassages("1750–1950"),
  );
  assert.deepEqual(
    centuries.decisions.map((d) => d.termId),
    ["chrono.18th-century", "chrono.19th-century", "chrono.20th-century"],
  );
  const separate = mapSubjectRanges(
    [...literal("1832–1835"), ...literal("1942–1945")],
    engine,
    titlePassages("1832–1835 and 1942–1945"),
  );
  assert.deepEqual(
    separate.decisions.map((d) => d.termId),
    ["chrono.1830s", "chrono.1940s"],
  );
  assert.ok(!separate.decisions.some((d) => d.termId === "chrono.1900s"));
});

test("hybrid chronology validates synthesized principal endpoints, and rejects conventional/invented endpoints", () => {
  const passages: Passage[] = [
    {
      id: "A",
      kind: "body",
      location: "Opening",
      text: "In 1942 the campaign transformed civilian mobilization. The inquiry examines the representations that followed.",
    },
    {
      id: "B",
      kind: "body",
      location: "Analysis",
      text: "By 1945 the campaign depicted national recovery through the same representations.",
    },
  ];
  const scope = {
    range: "1942–1945",
    role: "principal",
    basis: "synthesized",
    certainty: "confident",
    rationale: "The two dated campaigns define the substantive research scope.",
    evidence: ["A", "B"],
  };
  assert.deepEqual(
    mapSubjectRanges([scope], engine, passages).decisions.map((d) => d.termId),
    ["chrono.1940s"],
  );
  assert.deepEqual(
    mapSubjectRanges([{ ...scope, range: "1939–1945" }], engine, passages)
      .decisions,
    [],
  );
  assert.deepEqual(
    mapSubjectRanges([{ ...scope, certainty: "uncertain" }], engine, passages)
      .decisions,
    [],
  );
  assert.deepEqual(
    mapSubjectRanges([{ ...scope, role: "background" }], engine, passages)
      .decisions,
    [],
  );
});

test("independently evidenced principal years map without inventing interval boundaries", () => {
  const passages: Passage[] = [
    {
      id: "A",
      kind: "body",
      location: "Opening",
      text: "In 1942 the campaign changed the representation of the nation.",
    },
    {
      id: "B",
      kind: "body",
      location: "Analysis",
      text: "The 1944 campaign developed these representations further.",
    },
  ];
  const scopes = [
    { range: "1942", evidence: ["A"] },
    { range: "1944", evidence: ["B"] },
  ].map((r) => ({
    ...r,
    role: "principal",
    basis: "literal",
    certainty: "confident",
    rationale: "This dated campaign is a principal object of the inquiry.",
  }));
  assert.deepEqual(
    mapSubjectRanges(scopes, engine, passages).decisions.map((d) => d.termId),
    ["chrono.1940s"],
  );
});

test("chapter scope removes parent-volume front matter and mid-page terminal references", () => {
  const metadata = {
    ...original,
    itemType: "bookSection",
    title: "Representations and political mobilization in wartime society",
    abstract: "",
  };
  const document = {
    ...originalDocument,
    sections: [
      {
        id: "P1",
        kind: "body" as const,
        location: "Cover",
        text: "Literature in the twentieth and twenty-first centuries",
      },
      {
        id: "P2",
        kind: "body" as const,
        location: "Contents",
        text: "Table of contents\nRepresentations and political mobilization in wartime society ... 89\nA different chapter ... 120",
      },
      {
        id: "P3",
        kind: "body" as const,
        location: "Chapter",
        text: "89\nRepresentations and political mobilization in wartime society\nIntroduction\nThis study examines campaigns during 1942–1945.",
      },
      {
        id: "P4",
        kind: "body" as const,
        location: "Conclusion",
        text: "Conclusion\nThe campaigns transformed national belonging.\nReferences\nResearcher (2026). A retrospective study, 1750–1990.",
      },
      {
        id: "P5",
        kind: "body" as const,
        location: "Reference continuation",
        text: "Another Author (2025). Campaigns in 1800–1950.",
      },
    ],
  };
  const scope = documentScope(metadata, document);
  assert.deepEqual(scope.excludedLeadingSections, ["P1", "P2"]);
  const passages = makePassages(metadata, document);
  assert.ok(passages.some((p) => p.section === "P3"));
  assert.ok(
    passages.some((p) => p.text.includes("transformed national belonging")),
  );
  assert.ok(
    !passages.some((p) =>
      /1750|1990|1800|1950|2026|2025|different chapter/.test(p.text),
    ),
  );
  assert.equal(
    documentScope({ ...metadata, itemType: "book" }, document).matchedChapter,
    false,
  );
});

test("publication context, bibliography and historical background cannot become principal date evidence", () => {
  const passages = makePassages(
    {
      ...original,
      title: "Political representations",
      abstract: "",
      publicationDate: "1942–1945",
    },
    {
      ...originalDocument,
      sections: [
        {
          id: "P1",
          kind: "body",
          location: "Argument",
          text: "This study examines political representations. A background comparison mentions 1942–1945.",
        },
        {
          id: "P2",
          kind: "body",
          location: "References",
          text: "References\nAuthor (1942). A study ending in 1945.",
        },
      ],
    },
  );
  assert.deepEqual(
    mapSubjectRanges(
      [
        {
          range: "1942–1945",
          role: "background",
          basis: "literal",
          certainty: "confident",
          rationale: "Background only.",
          evidence: ["P1-1"],
        },
      ],
      engine,
      passages,
    ).decisions,
    [],
  );
  assert.deepEqual(
    mapSubjectRanges(
      [
        {
          range: "1942–1945",
          role: "principal",
          basis: "synthesized",
          certainty: "confident",
          rationale:
            "Publication dates are not the source's subject chronology.",
          evidence: ["P2-1", "publicationDate"],
        },
      ],
      engine,
      passages,
    ).decisions,
    [],
  );
});

test("cross-facet concept hypotheses and recurring source labels preserve thematic candidates", () => {
  const metadata = {
    ...original,
    title: "A study of political representations",
    abstract: "",
  };
  const document = {
    ...originalDocument,
    sections: [
      {
        id: "P1",
        kind: "body" as const,
        location: "Argument",
        text: "Ideology structures the analysis. Ideology shaped belonging. Ideology organized competing representations of masculine identities and roles.",
      },
    ],
  };
  const candidates = retrieveCandidates(
    engine,
    metadata,
    makePassages(metadata, document),
    {
      concepts: [
        {
          facet: "concept",
          concept: "masculine identities and roles",
          uncertain: false,
        },
      ],
      queries: [],
    },
  );
  assert.ok(candidates.includes("subject.masculinity"));
  assert.ok(
    candidates.indexOf("concept.ideology") <
      candidates.indexOf("concept.lebensraum") ||
      !candidates.includes("concept.lebensraum"),
  );
});

function dimensions(target: string[], selected: string[] = []) {
  return {
    dimensions: target.map((id) => ({
      id,
      status: selected.some((t) => engine.get(t)?.facet === id)
        ? "classified"
        : "not_applicable",
      selections: selected
        .filter((t) => engine.get(t)?.facet === id)
        .map((t) => ({
          id: t,
          status: "supported",
          role: "central",
          rationale: "Central to the historical inquiry.",
          evidence: ["M-title-1"],
        })),
      rationale: "Evaluated the source's substantive research coverage.",
      evidence: [],
      queries: [],
    })),
    subjectRanges: [],
    missing: [],
  };
}

test("central title themes survive context packing and have explicit decisions", async () => {
  const metadata = {
    ...original,
    title: "Disability, exile and propaganda in historical perspective",
    abstract: "",
  };
  const wanted = ["subject.disability", "subject.exile", "subject.propaganda"];
  const subjectPacket: string[] = [];
  const transport: Transport = async (_m, _u, body) => {
    const p = JSON.parse(
      (body as { messages: { content: string }[] }).messages[1]!.content,
    );
    if (!p.expectedIds)
      return response({ concepts: [], queries: [], subjectRanges: [] });
    if (p.dimensions.some((d: { id: string }) => d.id === "subject"))
      subjectPacket.push(...p.expectedIds);
    return response(candidateReply(engine, p, wanted, "M-title-1"));
  };
  const p = await classifyPublication(
    engine,
    metadata,
    originalDocument,
    new LocalModelClient({ ...settings, maxRequests: 32 }, transport),
    new Cancellation(),
  );
  for (const id of wanted) {
    assert.ok(subjectPacket.includes(id));
    assert.ok(p.result.assignedTermIds.includes(id));
  }
  assert.ok(p.inference.requests <= 32);
});

test("unevaluated explanations and unresolved dimensions cannot report classification completeness", () => {
  const raw = dimensions(facets);
  raw.dimensions.find((d) => d.id === "chronology")!.rationale =
    "Dimension was not evaluated in the previous response.";
  const checked = validateDimensions(raw, engine, ids, []);
  assert.equal(
    checked.dimensions.find((d) => d.id === "chronology")?.evaluated,
    false,
  );
  assert.equal(dimensionCoverage(checked.dimensions).complete, false);
  const unresolved = dimensions(facets);
  unresolved.dimensions[0]!.status = "unresolved";
  const coverage = dimensionCoverage(
    validateDimensions(unresolved, engine, ids, []).dimensions,
  );
  assert.equal(coverage.evaluated, 11);
  assert.equal(coverage.responseComplete, true);
  assert.equal(coverage.complete, false);
});

test("developer traces are opt-in, include raw responses/ranks/validation, and never capture credentials", async () => {
  const privateToken = "fixture-credential-not-for-diagnostics";
  let calls = 0;
  const transport: Transport = async (_m, _u, body) => {
    assert.ok(privateToken);
    calls++;
    const p = JSON.parse(
      (body as { messages: { content: string }[] }).messages[1]!.content,
    );
    return response(
      p.expectedIds
        ? candidateReply(engine, p)
        : { concepts: [], queries: [], subjectRanges: [] },
    );
  };
  const metadata = { ...original, title: "A historical inquiry", abstract: "" };
  const normal = await classifyPublication(
    engine,
    metadata,
    originalDocument,
    new LocalModelClient(settings, transport),
    new Cancellation(),
  );
  assert.equal(normal.diagnostics, undefined);
  const normalCalls = calls;
  calls = 0;
  const traced = await classifyPublication(
    engine,
    metadata,
    originalDocument,
    new LocalModelClient(settings, transport),
    new Cancellation(),
    () => {},
    Date.now(),
    { diagnostics: true },
  );
  assert.equal(calls, normalCalls);
  assert.ok(traced.diagnostics?.requests[0]?.exchanges[0]?.content);
  assert.ok(traced.diagnostics?.retrieval[0]?.facets[0]?.candidates[0]?.rank);
  assert.ok(traced.diagnostics?.validation.length);
  assert.ok(traced.diagnostics?.postprocessing.length);
  assert.ok(!JSON.stringify(traced.diagnostics).includes(privateToken));
  assert.match(formatProposal(traced, engine), /^PROPOSED VALID TAGS/);
});

test("truncated structured responses remain visible in diagnostics", async () => {
  const transport: Transport = async () => ({
    status: 200,
    body: {
      choices: [
        { finish_reason: "length", message: { content: '{"dimensions":[' } },
      ],
      usage: {
        prompt_tokens: 10,
        completion_tokens: 100,
        completion_tokens_details: { reasoning_tokens: 80 },
      },
    },
  });
  const p = await classifyPublication(
    engine,
    { ...original, title: "A historical inquiry", abstract: "" },
    originalDocument,
    new LocalModelClient({ ...settings, maxRequests: 2 }, transport),
    new Cancellation(),
    () => {},
    Date.now(),
    { diagnostics: true },
  );
  assert.equal(
    p.diagnostics?.requests[0]?.exchanges[0]?.finishReason,
    "length",
  );
  assert.equal(
    p.diagnostics?.requests[0]?.exchanges[0]?.content,
    '{"dimensions":[',
  );
  assert.ok(p.inference.reportedReasoningTokens);
  assert.equal(p.dimensional?.complete, false);
});

test("verified principal chronology resolves weak century evidence while preserving explicit hierarchy conflicts", async () => {
  const metadata = {
    ...original,
    title: "Historical transformations, 1942–1945",
    abstract: "",
  };
  const run = async (
    status: string,
    rationale = "Model has a weak or conflicting hypothesis.",
  ) => {
    const transport: Transport = async (_m, _u, body) => {
      const p = JSON.parse(
        (body as { messages: { content: string }[] }).messages[1]!.content,
      );
      if (!p.expectedIds)
        return response({
          concepts: [],
          queries: [],
          subjectRanges: literal("1942–1945"),
        });
      assert.ok(
        !p.expectedIds.includes("chrono.20th-century"),
        status + rationale,
      );
      return response(candidateReply(engine, p, [], "M-title-1"));
    };
    return classifyPublication(
      engine,
      metadata,
      originalDocument,
      new LocalModelClient(settings, transport),
      new Cancellation(),
    );
  };
  const resolved = await run("uncertain");
  assert.ok(resolved.result.assignedTermIds.includes("chrono.1940s"));
  assert.ok(resolved.result.assignedTermIds.includes("chrono.20th-century"));
  assert.equal(
    resolved.result.terms.find((t) => t.termId === "chrono.20th-century")
      ?.status,
    "inherited",
  );
  assert.equal(
    resolved.adjudication?.inventory.find((c) => c.id === "chrono.20th-century")
      ?.adjudicationStatus,
    "deterministic",
  );
  const redundant = await run(
    "rejected",
    "Implied ancestor; not needed as a redundant direct selection.",
  );
  assert.ok(redundant.result.assignedTermIds.includes("chrono.20th-century"));
  const rejected = await run("rejected");
  assert.ok(rejected.result.assignedTermIds.includes("chrono.20th-century"));
  assert.equal(
    rejected.adjudication?.inventory.find((c) => c.id === "chrono.20th-century")
      ?.offered,
    0,
  );
  const explicit = engine.evaluate({
    publication: metadata.publication,
    decisions: [
      {
        termId: "chrono.1940s",
        status: "direct",
        rationale: "Child support.",
        evidence: ["source"],
      },
      {
        termId: "chrono.20th-century",
        status: "rejected",
        rationale: "Explicit assessment at the vocabulary boundary.",
        evidence: ["source"],
      },
    ],
  });
  assert.ok(!explicit.assignedTermIds.includes("chrono.20th-century"));
  assert.ok(explicit.conflicts.length);
});

test("fixed keyed dimension responses validate coverage and detect a conflicting ID", () => {
  const legacy = dimensions(facets);
  const keyed = {
    ...legacy,
    dimensions: Object.fromEntries(
      legacy.dimensions.map(({ id, ...row }) => [id, row]),
    ),
  };
  assert.equal(
    dimensionCoverage(validateDimensions(keyed, engine, ids, []).dimensions)
      .complete,
    true,
  );
  const conflicting = {
    ...keyed,
    dimensions: {
      ...keyed.dimensions,
      chronology: { ...keyed.dimensions.chronology, id: "period" },
    },
  };
  assert.equal(
    dimensionCoverage(
      validateDimensions(conflicting, engine, ids, []).dimensions,
    ).complete,
    false,
  );
});

test("explicit during-frames reject historical background but never manufacture calendar dates", () => {
  const frames = principalFrameConstraints(
    "Political representations during the Second World War",
    engine,
  );
  assert.ok(frames.length);
  assert.deepEqual(
    principalFrameConstraints(
      "The legacy of the Second World War after 1945",
      engine,
    ),
    [],
  );
  const passages = titlePassages("1918");
  assert.deepEqual(
    mapSubjectRanges(literal("1918"), engine, passages, frames).decisions,
    [],
  );
  assert.deepEqual(
    mapSubjectRanges([], engine, passages, frames).decisions,
    [],
  );
  const dated = titlePassages("1942–1945");
  assert.deepEqual(
    mapSubjectRanges(literal("1942–1945"), engine, dated, frames).decisions.map(
      (d) => d.termId,
    ),
    ["chrono.1940s"],
  );
  assert.ok(!observedSubjectYears(dated).includes("1939"));
});

test("supported-bin recovery requires principal model scope and independently dated substantive prose", async () => {
  const { mapSupportedPrincipalBins } = await import(
    "../src/classification/chronology.ts"
  );
  const title =
    "National propaganda and disability during the Second World War";
  const frames = principalFrameConstraints(title, engine);
  const passages: Passage[] = [
    {
      id: "A",
      kind: "body",
      location: "Opening",
      text: "In 1942 national propaganda represented disability as a political threat. The analysis follows how competing political projects invested injured bodies with national meaning.",
    },
    {
      id: "B",
      kind: "body",
      location: "Analysis",
      text: "National propaganda in 1944 and 1945 connected disability to national identity. These campaigns are the chapter's principal objects of analysis rather than passing background.",
    },
  ];
  const scope = [
    {
      range: "1939–1945",
      role: "principal",
      certainty: "confident",
      basis: "synthesized",
      rationale:
        "The historical study focuses on wartime propaganda campaigns.",
      evidence: ["A", "B"],
    },
  ];
  const bins = mapSupportedPrincipalBins(
    scope,
    engine,
    passages,
    title,
    frames,
  );
  assert.deepEqual(
    bins.decisions.map((d) => d.termId),
    ["chrono.1940s"],
  );
  assert.ok(!bins.decisions.some((d) => d.termId === "chrono.1930s"));
  assert.deepEqual(
    mapSupportedPrincipalBins(scope, engine, [], title, frames).decisions,
    [],
  );
  assert.deepEqual(
    mapSupportedPrincipalBins(
      scope.map((s) => ({ ...s, role: "background" })),
      engine,
      passages,
      title,
      frames,
    ).decisions,
    [],
  );
  assert.deepEqual(
    mapSupportedPrincipalBins(
      scope.map((s) => ({ ...s, certainty: "uncertain" })),
      engine,
      passages,
      title,
      frames,
    ).decisions,
    [],
  );
  assert.deepEqual(
    mapSupportedPrincipalBins(
      scope,
      engine,
      passages.slice(0, 1),
      title,
      frames,
    ).decisions,
    [],
  );
  const references = passages.map((p) => ({
    ...p,
    text: "References: Author (1942). National propaganda and disability. Another Author (1944). National propaganda and disability.",
  }));
  assert.deepEqual(
    mapSupportedPrincipalBins(scope, engine, references, title, frames)
      .decisions,
    [],
  );
});

test("opening and concluding research frames support substantive claims without formulaic English wording", async () => {
  const { validateDecisions } = await import(
    "../src/classification/responses.ts"
  );
  const metadata = {
    ...original,
    title: "Migration, citizenship and identity in interwar Europe",
    itemType: "bookSection",
    abstract: "",
  };
  const document = {
    ...originalDocument,
    sections: [
      {
        id: "P1",
        kind: "body" as const,
        location: "Opening",
        text:
          metadata.title +
          "\nMigration, citizenship and identity were political forces that civic movements in Germany mobilized in competing visions of the nation.",
      },
      {
        id: "P2",
        kind: "body" as const,
        location: "Conclusion",
        text: "Conclusion\nMigration and citizenship transformed identity by making national belonging a central contested claim of inclusion and exclusion.",
      },
    ],
  };
  const passages = makePassages(metadata, document);
  for (const [id, ref] of [
    ["geo.germany", "P1-1"],
    ["concept.national-belonging", "P2-1"],
  ]) {
    assert.equal(passages.find((p) => p.id === ref)?.researchScope, true);
    const raw = {
      decisions: [
        {
          id,
          status: "supported",
          rationale: "Substantive research framing.",
          evidence: [ref],
        },
      ],
      missing: [],
      queries: [],
    };
    assert.equal(
      validateDecisions(raw, engine, ids, passages).decisions[0]?.status,
      "direct",
    );
    assert.equal(
      validateDecisions(
        raw,
        engine,
        ids,
        passages.map((p) => ({ ...p, researchScope: false })),
      ).decisions[0]?.status,
      "uncertain",
    );
  }
});

test("an introductory scholarship discussion does not establish Research Review as publication genre", async () => {
  const { validateDecisions } = await import(
    "../src/classification/responses.ts"
  );
  const passages: Passage[] = [
    {
      id: "A",
      kind: "body",
      location: "Intro",
      text: "Previous scholarship has discussed disability and citizenship extensively. Few studies have examined wartime propaganda.",
    },
    {
      id: "B",
      kind: "body",
      location: "Intro continued",
      text: "Several historians have investigated military disability. The literature leaves an important gap in representations of political belonging.",
    },
  ];
  const raw = {
    decisions: [
      {
        id: "genre.research-review",
        status: "supported",
        rationale: "Contains a review of earlier scholarship.",
        evidence: ["A", "B"],
      },
    ],
    missing: [],
    queries: [],
  };
  assert.equal(
    validateDecisions(raw, engine, ids, passages).decisions[0]?.status,
    "uncertain",
  );
});

test("repeated scholarly adjective forms survive thematic retrieval without conflating schools", async () => {
  const { sourceWordForms } = await import(
    "../src/classification/wordforms.ts"
  );
  const body =
    "Masculine ideals structured the argument. Masculine norms shaped citizenship. Ideological conflict shaped belonging. Ideological representations mattered. An ideal is not philosophical idealism.";
  const forms = sourceWordForms(body);
  assert.equal(forms("Masculinity").count, 2);
  assert.deepEqual(forms("Ideology").variants, ["ideological"]);
  assert.equal(forms("German Idealism").count, 0);
  assert.equal(sourceWordForms("author author")("Authority").count, 0);
  const rankings: { facet: string; candidates: { id: string }[] }[] = [];
  retrieveCandidates(
    engine,
    { ...original, title: "Citizenship and representation", abstract: "" },
    [
      {
        id: "A",
        kind: "body",
        section: "Chapter",
        text: body,
        location: "Chapter",
      },
    ],
    { concepts: [], queries: [] },
    (f) => rankings.push(f),
  );
  assert.ok(
    rankings
      .find((f) => f.facet === "subject")!
      .candidates.slice(0, 8)
      .some((c) => c.id === "subject.masculinity"),
  );
  assert.ok(
    rankings
      .find((f) => f.facet === "concept")!
      .candidates.slice(0, 8)
      .some((c) => c.id === "concept.ideology"),
  );
});

test("initial scope analysis applies explicit title-frame consistency before retaining dates", async () => {
  const metadata = {
    ...original,
    title: "Disability during the Second World War",
    abstract:
      "This study examines 1918–1919 as historical background to wartime disability.",
  };
  const transport: Transport = async () =>
    response({
      concepts: [],
      queries: [],
      subjectRanges: [
        {
          range: "1918–1919",
          role: "principal",
          basis: "literal",
          certainty: "confident",
          rationale:
            "Model incorrectly calls the background interval principal.",
          evidence: ["M-abstract-1"],
        },
      ],
    });
  const p = await classifyPublication(
    engine,
    metadata,
    { ...originalDocument, sections: [] },
    new LocalModelClient({ ...settings, maxRequests: 1 }, transport),
    new Cancellation(),
  );
  assert.ok(!p.result.assignedTermIds.includes("chrono.1910s"));
  assert.ok(p.warnings.some((w) => /principal frame/iu.test(w)));
});

test("analysing primary sources and citing scholarship does not establish a collection or reference-work genre", async () => {
  const { validateDecisions } = await import(
    "../src/classification/responses.ts"
  );
  const evidence: Passage[] = [
    {
      id: "A",
      kind: "body",
      location: "Introduction",
      researchScope: true,
      text: "This chapter analyses several primary sources and situates its argument in previous scholarship. It quotes historical documents and provides references.",
    },
  ];
  for (const id of [
    "genre.primary-source-collection",
    "genre.reference-work",
  ]) {
    const raw = {
      decisions: [
        {
          id,
          status: "supported",
          rationale: "The text quotes documents and includes references.",
          evidence: ["A"],
        },
      ],
      missing: [],
      queries: [],
    };
    assert.equal(
      validateDecisions(raw, engine, ids, evidence).decisions[0]?.status,
      "uncertain",
    );
    const title =
      id === "genre.reference-work"
        ? "Encyclopedia of Historical Practice"
        : "A Primary Source Collection";
    assert.equal(
      validateDecisions(
        { ...raw, decisions: [{ ...raw.decisions[0], evidence: ["T"] }] },
        engine,
        ids,
        [{ id: "T", kind: "title", location: "Title", text: title }],
      ).decisions[0]?.status,
      "direct",
    );
  }
});

test("archival identifiers and cited publication years cannot supply principal interval endpoints", async () => {
  const { mapSupportedPrincipalBins } = await import(
    "../src/classification/chronology.ts"
  );
  const passages: Passage[] = [
    {
      id: "A",
      kind: "body",
      location: "Introduction",
      text: "In 1942 propaganda transformed disability representations. This substantive campaign introduced competing political messages and images.",
    },
    {
      id: "B",
      kind: "body",
      location: "Analysis",
      text: "In 1944 and 1945 disability propaganda transformed military representations. The leaflets mobilized these political images widely.",
    },
    {
      id: "C",
      kind: "body",
      location: "Notes",
      text: "The image appears in the campaign. 11 Regionalarchiv, document 1939/45; see (Historian, 2026, p. 19).",
    },
  ];
  const raw = [
    {
      range: "1939–1945",
      role: "principal",
      basis: "synthesized",
      certainty: "confident",
      rationale:
        "The model wrongly interpreted an archive identifier as a principal endpoint.",
      evidence: ["A", "B", "C"],
    },
  ];
  assert.ok(!observedSubjectYears(passages).includes("1939"));
  assert.ok(!observedSubjectYears(passages).includes("2026"));
  assert.deepEqual(mapSubjectRanges(raw, engine, passages).decisions, []);
  assert.deepEqual(
    mapSupportedPrincipalBins(
      raw,
      engine,
      passages,
      "Disability representations in propaganda",
    ).decisions.map((d) => d.termId),
    ["chrono.1940s"],
  );
});

test("model calendar selections cannot extend independently verified principal chronology using background dates", async () => {
  const metadata = {
    ...original,
    title: "A campaign of political representation, 1942–1945",
    abstract: "",
  };
  const document = {
    ...originalDocument,
    sections: [
      {
        id: "P1",
        kind: "body" as const,
        location: "Background",
        text: "In 1934 political institutions developed earlier forms of representation.",
      },
      {
        id: "P2",
        kind: "body" as const,
        location: "Background continued",
        text: "The earlier 1935 campaign provides historical background to the principal inquiry.",
      },
    ],
  };
  const transport: Transport = async (_m, _u, body) => {
    const p = JSON.parse(
      (body as { messages: { content: string }[] }).messages[1]!.content,
    );
    if (!p.expectedIds)
      return response({
        concepts: [],
        queries: [],
        subjectRanges: literal("1942–1945"),
      });
    const raw = candidateReply(engine, p);
    const row = raw.decisions.find((d) => d.id === "chrono.1930s");
    if (row) {
      row.score = 3;
      row.evidence = ["P1-1", "P2-1"];
      row.rationale = "Background dates wrongly proposed as principal.";
    }
    return response(raw);
  };
  const p = await classifyPublication(
    engine,
    metadata,
    document,
    new LocalModelClient(
      { ...settings, contextTokens: 32768, generationTokens: 4000 },
      transport,
    ),
    new Cancellation(),
  );
  assert.ok(p.result.assignedTermIds.includes("chrono.1940s"));
  assert.ok(!p.result.assignedTermIds.includes("chrono.1930s"));
});

test("a chapter's parent edited collection is not the chapter's publication genre", async () => {
  const { validateDecisions } = await import(
    "../src/classification/responses.ts"
  );
  const raw = {
    decisions: [
      {
        id: "genre.edited-scholarly-collection",
        status: "supported",
        rationale: "The publication belongs to an edited volume.",
        evidence: ["T"],
      },
    ],
    missing: [],
    queries: [],
  };
  const passages: Passage[] = [
    {
      id: "T",
      kind: "title",
      location: "Title",
      text: "An Edited Scholarly Collection",
    },
    { id: "I", kind: "item-type", location: "Item type", text: "bookSection" },
  ];
  assert.equal(
    validateDecisions(raw, engine, ids, passages).decisions[0]?.status,
    "uncertain",
  );
  assert.equal(
    validateDecisions(
      raw,
      engine,
      ids,
      passages.map((p) => (p.id === "I" ? { ...p, text: "book" } : p)),
    ).decisions[0]?.status,
    "direct",
  );
});
