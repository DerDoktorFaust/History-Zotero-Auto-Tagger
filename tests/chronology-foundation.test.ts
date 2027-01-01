import assert from "node:assert/strict";
import { test } from "node:test";
import {
  calendarAssessments,
  calendarScopeFallback,
  chronologyEvidence,
  mapSubjectRanges,
  mapSupportedPrincipalBins,
  observedSubjectYears,
} from "../src/classification/chronology.ts";
import type { Passage } from "../src/classification/evidence.ts";
import { parseTemporalClaim } from "../src/classification/temporal-scope.ts";
import { classificationCompletion } from "../src/classification/completion.ts";
import { classifyPublication } from "../src/classification/pipeline.ts";
import { inferChronology } from "../src/classification/chronology-inference.ts";
import { compactProposal } from "../src/history/records.ts";
import { ClassificationReview } from "../src/review/state.ts";
import {
  Cancellation,
  LocalModelClient,
  RequestBudget,
} from "../src/llm/client.ts";
import { candidateReply } from "./fixtures/adjudication.ts";
import { engine, metadata, proposal, publication } from "./fixtures/batch.ts";

const passage = (
  id: string,
  text: string,
  kind: Passage["kind"] = "body",
): Passage => ({ id, kind, text, location: id });

const claim = (range: string, evidence: string[], extra = {}) => ({
  range,
  evidence,
  role: "principal",
  certainty: "confident",
  scopeCertainty: "confident",
  continuity: "continuous",
  basis: "literal",
  rationale: "The scope is explicitly investigated in the stated section.",
  ...extra,
});

const assigned = (
  rows: ReturnType<typeof mapSubjectRanges>["decisions"],
): string[] =>
  engine
    .evaluate({
      publication,
      decisions: calendarAssessments(engine, rows),
    })
    .assignedTermIds.map((id) => id.replace(/^chrono\./u, ""))
    .sort();

const cases = [
  {
    name: "a descriptive label can accompany an exact temporal expression",
    passages: [
      passage(
        "scope",
        "This book examines waterfront unions from 1932 to 1946.",
      ),
    ],
    claims: [claim("Waterfront unions, 1932–1946", ["scope"])],
    expected: ["1930s", "1940s", "20th-century"],
  },
  {
    name: "derived precision overrides a contradictory legacy declaration when evidence verifies the span",
    passages: [
      passage(
        "scope",
        "This book examines irrigation cooperatives from 1875 to 1887.",
      ),
    ],
    claims: [claim("1875–1887", ["scope"], { precision: "century" })],
    expected: ["1870s", "1880s", "19th-century"],
  },
  {
    name: "one clearly dated authorial scope statement can support a calendar assignment",
    passages: [
      passage(
        "scope",
        "Although the book centers on the period from 1912 to 1928, it also introduces earlier background.",
      ),
    ],
    claims: [claim("1912–1928", ["scope"])],
    expected: ["1910s", "1920s", "20th-century"],
  },
  {
    name: "a single statement of principal research focus can establish consecutive centuries",
    passages: [
      passage(
        "scope",
        "While the main focus of this book concerns coastal trade in the nineteenth and twentieth centuries, the opening sketches earlier settlement.",
      ),
    ],
    claims: [claim("nineteenth to twentieth centuries", ["scope"])],
    expected: ["19th-century", "20th-century"],
  },
  {
    name: "verified same-century coverage survives uncertainty about exact boundaries",
    passages: [
      passage("scope", "This book examines tenement reform from 1933 to 1948."),
    ],
    claims: [claim("1933–1948", ["scope"], { certainty: "uncertain" })],
    expected: ["20th-century"],
  },
  {
    name: "an independently scoped chapter can contribute decades to a broad survey",
    passages: [
      passage(
        "title",
        "Public water from the seventeenth through twentieth centuries",
        "title",
      ),
      passage(
        "chapter",
        "Chapter 4 focuses on water rationing from 1911 to 1926.",
      ),
    ],
    claims: [
      claim("17th through 20th centuries", ["title"]),
      claim("1911–1926", ["chapter"], { role: "secondary" }),
    ],
    expected: [
      "17th-century",
      "18th-century",
      "1910s",
      "1920s",
      "19th-century",
      "20th-century",
    ],
  },
  {
    name: "no bridge is created between independently dated research intervals",
    passages: [
      passage("first", "This chapter examines canal tolls from 1820 to 1829."),
      passage("second", "This chapter examines canal tolls from 1910 to 1919."),
    ],
    claims: [claim("1820–1829", ["first"]), claim("1910–1919", ["second"])],
    expected: ["1820s", "1910s", "19th-century", "20th-century"],
  },
  {
    name: "German authorial scope expressions and combined century labels work",
    passages: [
      passage(
        "scope",
        "Dieses Buch befasst sich mit Deichen im 17. und 18. Jahrhundert.",
      ),
    ],
    claims: [claim("17. und 18. Jahrhundert", ["scope"])],
    expected: ["17th-century", "18th-century"],
  },
  {
    name: "the era transition does not introduce a year zero",
    passages: [passage("title", "Border coins, 5 BCE–9 CE", "title")],
    claims: [claim("5 BCE–9 CE", ["title"])],
    expected: ["1st-century", "1st-century-bce"],
  },
  {
    name: "an edition date and a separate comparison do not extend the study",
    passages: [
      passage(
        "scope",
        "The book centers on canal tolls from 1821 to 1828. A comparison from 2015 is incidental.",
      ),
      passage("publication", "Published in 2024."),
    ],
    claims: [
      claim("1821–1828", ["scope"]),
      claim("2015", ["scope"], { role: "incidental", continuity: "point" }),
      claim("2024", ["publication"], { continuity: "point" }),
    ],
    expected: ["1820s", "19th-century"],
  },
  {
    name: "a neighbouring publication's dates cannot borrow the current author's scope cue",
    passages: [
      passage(
        "scope",
        "This book examines municipal water policy. Previous scholarship covers the period from 2002 to 2016.",
      ),
    ],
    claims: [claim("2002–2016", ["scope"])],
    expected: [],
  },
  {
    name: "typed mixed units can map an independently dated decade-to-year interval",
    passages: [
      passage(
        "scope",
        "This monograph covers water rationing from the 1960s to 1974.",
      ),
    ],
    claims: [
      {
        version: 2,
        subject: "Water rationing",
        start: { unit: "decade", value: 1960, era: "CE", qualifier: "whole" },
        end: { unit: "year", value: 1974, era: "CE", qualifier: "whole" },
        role: "principal",
        certainty: "confident",
        scopeCertainty: "confident",
        continuity: "continuous",
        basis: "literal",
        boundary: "inclusive",
        namedPeriodIds: [],
        rationale: "The author states the time span investigated.",
        evidence: ["scope"],
      },
    ],
    expected: ["1960s", "1970s", "20th-century"],
  },
  {
    name: "Unicode decimal numerals retain their defined values",
    passages: [
      passage(
        "scope",
        "This book examines municipal transport from ١٩٣٢ to ١٩٤٦.",
      ),
    ],
    claims: [claim("1932–1946", ["scope"])],
    expected: ["1930s", "1940s", "20th-century"],
  },
  {
    name: "unverified private-use glyphs cannot establish exact years or a calendar bin",
    passages: [
      passage(
        "scope",
        "This book examines housing from \uE111\uE117\uE114\uE111 to \uE111\uE117\uE115\uE116.",
      ),
    ],
    claims: [claim("1932–1946", ["scope"])],
    expected: [],
  },
  {
    name: "independent coarse evidence survives unresolved private-use glyphs",
    passages: [
      passage("title", "Housing campaigns in the twentieth century", "title"),
      passage(
        "scope",
        "The book centers on housing from \uE111\uE117\uE114\uE111 to \uE111\uE117\uE115\uE116.",
      ),
    ],
    claims: [
      claim("1932–1946", ["title", "scope"], { certainty: "uncertain" }),
    ],
    expected: ["20th-century"],
  },
];
for (const item of cases) {
  test(item.name, () => {
    assert.deepEqual(
      assigned(mapSubjectRanges(item.claims, engine, item.passages).decisions),
      item.expected.toSorted(),
    );
  });
}

for (const end of [1948, 1949, 1950]) {
  test(`inclusive ${end - 1900 + 1}-year limit is the same in both mapping paths`, () => {
    const r = claim(`1900–${end}`, ["first", "second"]);
    const ps = [
      passage(
        "first",
        "This book examines river fisheries and licensing rules from 1900 to " +
          end +
          ". More specifically, the river fishery changed its seasonal licensing rule in 1903.",
      ),
      passage(
        "second",
        "After the 1906 reform, rules for the river fishery changed again. Fisheries regulators altered the timing of inspections and examined how the reform affected the seasonal fishery.",
      ),
    ];
    const primary = assigned(mapSubjectRanges([r], engine, ps).decisions);
    const recovered = assigned(
      mapSupportedPrincipalBins([r], engine, ps, "River fishery").decisions,
    );
    assert.equal(
      primary.some((id) => /^\d{4}s$/u.test(id)),
      end < 1950,
    );
    assert.equal(
      recovered.some((id) => /^\d{4}s$/u.test(id)),
      end < 1950,
    );
    assert.ok(recovered.includes("20th-century"));
  });
}

test("known Unicode dates are visible to retrieval without manufacturing private-use years", () => {
  assert.deepEqual(
    observedSubjectYears([
      passage(
        "a",
        "Transport in １９３２ and ١٩٤٦, continued in \uE111\uE117\uE115\uE116.",
      ),
    ]),
    ["1932", "1946"],
  );
});

const year = (value: number, era = "CE") => ({
  unit: "year",
  value,
  era,
  qualifier: "whole",
});
const structured = (
  start: ReturnType<typeof year>,
  end: ReturnType<typeof year>,
) => ({
  version: 2,
  subject: "Experimental housing policy",
  start,
  end,
  evidence: ["scope"],
  role: "principal",
  certainty: "confident",
  scopeCertainty: "confident",
  continuity: "continuous",
  basis: "literal",
  boundary: "inclusive",
  namedPeriodIds: [],
  rationale: "The author states the interval investigated in this chapter.",
});

test("the versioned temporal contract uses endpoint fields and keeps the subject label descriptive", () => {
  const r = structured(year(1952), year(1964));
  const scope = passage(
    "scope",
    "This book examines experimental housing policy from 1952 to 1964.",
  );
  assert.equal(parseTemporalClaim(r)?.precision, "year");
  assert.deepEqual(assigned(mapSubjectRanges([r], engine, [scope]).decisions), [
    "1950s",
    "1960s",
    "20th-century",
  ]);
  for (const invalid of [
    { ...r, version: 3, range: "1952–1964" },
    { ...r, start: year(0), range: "1952–1964" },
    { ...r, start: year(1964), end: year(1952) },
    { ...r, evidence: ["unoffered"] },
  ]) {
    assert.deepEqual(
      mapSubjectRanges([invalid], engine, [scope]).decisions,
      [],
    );
  }
});

test("a named period requires independent dated research evidence", () => {
  const proof = {
    id: "period.second-world-war-era",
    score: 3,
    evidence: ["first", "second"],
  };
  const supporting = [
    passage(
      "first",
      "This chapter analyzes wartime rationing in 1941 through regional food policy and administrative decisions.",
    ),
    passage(
      "second",
      "The second case study examines distribution and market controls in 1944 across several manufacturing areas.",
    ),
  ];
  assert.deepEqual(
    assigned(calendarScopeFallback(engine, supporting, [], [proof]).decisions),
    ["20th-century"],
  );
  const incidental = [
    passage(
      "first",
      "Published in 1941, this source is cited in a bibliography of comparative administrative studies.",
    ),
    passage(
      "second",
      "Published in 1944, this source is listed in another bibliography of comparative administrative studies.",
    ),
  ];
  assert.deepEqual(
    calendarScopeFallback(engine, incidental, [], [proof]).decisions,
    [],
  );
});

for (const structuredMode of ["schema", "plain"] as const) {
  test(`dedicated chronology keeps valid tags and reports partial chronology in ${structuredMode} mode`, async () => {
    const settings = {
      ...proposal().settings,
      structuredMode,
      maxRequests: 20,
    };
    const calls: boolean[] = [];
    const client = new LocalModelClient(
      settings,
      async (_method, _url, raw) => {
        const request = raw as {
          messages: { content: string }[];
          response_format?: {
            json_schema: { schema: { properties: Record<string, unknown> } };
          };
        };
        const packet = JSON.parse(request.messages[1]!.content);
        const properties =
          request.response_format?.json_schema.schema.properties;
        if (structuredMode === "schema") assert.ok(properties);
        else assert.equal(properties, undefined);
        calls.push(!!packet.expectedIds);
        const answer = packet.expectedIds
          ? candidateReply(engine, packet)
          : packet.temporalEvidenceRefs
            ? {
                scopes: [
                  {
                    start: year(1933),
                    end: { ...year(1948), qualifier: "approximate" },
                    evidence: ["M-abstract-1"],
                  },
                ],
              }
            : { concepts: [], queries: [] };
        return {
          status: 200,
          body: {
            choices: [
              {
                finish_reason: "stop",
                message: { content: JSON.stringify(answer) },
              },
            ],
          },
        };
      },
    );
    const result = await classifyPublication(
      engine,
      {
        ...metadata,
        title: "Municipal housing policy",
        abstract:
          "This book examines housing policy from 1933 to approximately 1948.",
      },
      {
        source: "metadata-only",
        sections: [],
        extractionMs: 0,
        warnings: [],
        incomplete: true,
      },
      client,
      new Cancellation(),
    );
    assert.equal(calls.filter((isReview) => !isReview).length, 2);
    assert.ok(result.result.assignedTermIds.includes("genre.book"));
    assert.deepEqual(
      result.result.assignedTermIds.filter((id) => id.startsWith("chrono.")),
      ["chrono.20th-century"],
    );
    assert.equal(result.chronology?.status, "partial");
    assert.equal(
      result.result.dimensions?.find((d) => d.id === "chronology")?.valid,
      true,
    );
    assert.ok(
      result.result.dimensions
        ?.find((d) => d.id === "chronology")
        ?.issues.some((issue) => issue.includes("Narrower coverage")),
    );
    assert.equal(
      classificationCompletion(result),
      "Completed with unresolved issues",
    );
    assert.equal(
      (result.compactDiagnostics?.chronology?.summary as { status?: string })
        ?.status,
      "partial",
    );
  });
}

test("chronology maps calendar bins without sending them for topical review", async () => {
  const settings = {
    ...proposal().settings,
    maxRequests: 18,
  };
  const requests: string[] = [];
  const client = new LocalModelClient(settings, async (_method, _url, raw) => {
    const body = raw as {
      messages: { content: string }[];
      response_format: {
        json_schema: { schema: { properties: Record<string, unknown> } };
      };
      max_tokens: number;
    };
    const packet = JSON.parse(body.messages[1]!.content);
    const fields = body.response_format.json_schema.schema.properties;
    let result;
    if ("scopes" in fields) {
      requests.push("chronology");
      assert.ok(
        packet.evidence.some(
          (entry: { ref: string }) => entry.ref === "M-abstract-1",
        ),
      );
      assert.ok(!("concepts" in fields));
      assert.ok(body.max_tokens <= 1850);
      result = {
        scopes: [
          { start: year(1952), end: year(1964), evidence: ["M-abstract-1"] },
        ],
      };
    } else if ("concepts" in fields) {
      requests.push("analysis");
      assert.ok(!("subjectRanges" in fields));
      assert.ok(!packet.facets.includes("chronology"));
      result = {
        concepts: [],
        queries: [],
        subjectRanges: [structured(year(2002), year(2005))],
      };
    } else {
      requests.push("review");
      assert.ok(!("subjectRanges" in fields));
      assert.ok(
        packet.expectedIds.every((id: string) => !id.startsWith("chrono.")),
      );
      assert.ok(!packet.checkDimensions.includes("chronology"));
      result = candidateReply(engine, packet);
    }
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
  });
  const p = await classifyPublication(
    engine,
    {
      ...metadata,
      title: "Experimental housing",
      abstract: "This book examines housing policy from 1952 to 1964.",
    },
    {
      source: "metadata-only",
      sections: [],
      extractionMs: 0,
      warnings: [],
      incomplete: true,
    },
    client,
    new Cancellation(),
    undefined,
    undefined,
    { diagnostics: true },
  );
  assert.deepEqual(requests.slice(0, 2), ["chronology", "analysis"]);
  assert.equal(requests.filter((stage) => stage === "chronology").length, 1);
  assert.equal(p.chronologyInference?.outcome, "complete");
  assert.equal(p.chronologyInference?.requests, 1);
  assert.equal(p.chronology?.status, "classified");
  assert.deepEqual(
    p.result.assignedTermIds.filter((id) => id.startsWith("chrono.")),
    ["chrono.1950s", "chrono.1960s", "chrono.20th-century"],
  );
  assert.ok(p.result.assignedTermIds.includes("genre.book"));
  assert.equal(p.diagnostics?.requests[0]?.stage, "chronology");
  const saved = JSON.parse(JSON.stringify(compactProposal(p)));
  assert.deepEqual(saved.chronology, p.chronology);
  assert.deepEqual(saved.chronologyInference, p.chronologyInference);
  assert.deepEqual(saved.result.assignedTermIds, p.result.assignedTermIds);
  const review = new ClassificationReview(engine, saved.result, []);
  assert.deepEqual(
    review
      .rows()
      .filter((row) => row.facet === "chronology")
      .map((row) => row.termId)
      .toSorted(),
    ["chrono.1950s", "chrono.1960s", "chrono.20th-century"],
  );
});

test("the dedicated request recovers once and never accepts an unoffered source reference", async () => {
  const settings = {
    ...proposal().settings,
    maxRequests: 8,
  };
  let chronologyRequests = 0;
  const client = new LocalModelClient(settings, async (_method, _url, raw) => {
    const body = raw as {
      messages: { content: string }[];
      response_format: {
        json_schema: { schema: { properties: Record<string, unknown> } };
      };
    };
    const fields = body.response_format.json_schema.schema.properties;
    const packet = JSON.parse(body.messages[1]!.content);
    if ("scopes" in fields && ++chronologyRequests === 1)
      return {
        status: 200,
        body: {
          choices: [
            { finish_reason: "length", message: { content: '{"scopes"' } },
          ],
        },
      };
    const reply =
      "scopes" in fields
        ? {
            scopes: [
              { start: year(1952), end: year(1964), evidence: ["scope"] },
            ],
          }
        : "concepts" in fields
          ? { concepts: [], queries: [] }
          : candidateReply(engine, packet);
    return {
      status: 200,
      body: {
        choices: [
          {
            finish_reason: "stop",
            message: { content: JSON.stringify(reply) },
          },
        ],
      },
    };
  });
  const p = await classifyPublication(
    engine,
    {
      ...metadata,
      title: "Housing",
      abstract: "This book examines housing policy from 1952 to 1964.",
    },
    {
      source: "metadata-only",
      sections: [],
      extractionMs: 0,
      warnings: [],
      incomplete: true,
    },
    client,
    new Cancellation(),
  );
  assert.equal(chronologyRequests, 2);
  assert.equal(p.chronologyInference?.recoveries, 1);
  assert.equal(p.chronologyInference?.truncatedResponses, 1);
  assert.equal(p.chronologyInference?.invalidResponses, 1);
  assert.equal(p.chronologyInference?.outcome, "failed");
  assert.equal(p.chronology?.status, "not_fully_evaluated");
  assert.equal(
    p.result.assignedTermIds.some((id) => id.startsWith("chrono.")),
    false,
  );
  assert.ok(p.result.assignedTermIds.includes("genre.book"));
});

test("the dedicated packet prioritizes scoped evidence and retains dated prose across sections", () => {
  const source: Passage[] = [
    passage("title", "Municipal infrastructure", "title"),
    {
      ...passage(
        "contents",
        "Contents. Chapter 1: surveys. Chapter 3: war damage, 1939–1948.",
        "contents",
      ),
      section: "p1",
    },
    {
      ...passage(
        "intro",
        "This book examines municipal infrastructure from 1922 to 1950.",
      ),
      section: "p2",
    },
    ...Array.from({ length: 15 }, (_, i) => ({
      ...passage(
        "body" + i,
        `The inquiry discusses infrastructure investment in ${1924 + i} and includes a separate municipal case.`,
      ),
      section: "body" + i,
    })),
    {
      ...passage(
        "end",
        "This study traces the rehabilitation of damaged facilities between 1945 and 1950.",
      ),
      section: "p25",
    },
    {
      ...passage(
        "notes",
        "Bibliography. Published in 2026. Modern anecdotal evidence.",
      ),
      section: "Bibliography",
    },
  ];
  const selected = new Set(
    chronologyEvidence(source, 1050).map((item) => item.id),
  );
  for (const id of ["title", "contents", "intro", "end"])
    assert.ok(selected.has(id), id);
  assert.ok(!selected.has("notes"));
});

test("minimal scope recovers observed calendar bins without certifying a continuous interval or a repeated transition year", async () => {
  const passages = [
    passage(
      "scope",
      "This book investigates border tourism from 1946 to 1998.",
      "abstract",
    ),
    passage(
      "a",
      "In 1971 border tourism gave local museums a new audience. The exhibits for organized tours were designed to attract families traveling by bus.",
    ),
    passage(
      "b",
      "Border tourism changed in 1978 when local officials opened a new museum. Guided tours became a means of teaching visitors about village life.",
    ),
    passage(
      "c",
      "In 1990 border tourism changed as the checkpoints closed. Local operators looked for ways to adapt the attractions and keep visitors coming.",
    ),
    passage(
      "d",
      "Border tourism was already changing in 1990. Families who had never traveled in the region used the same tour companies as before.",
    ),
  ];
  const result = await inferChronology(
    engine,
    "Border tourism",
    passages,
    [],
    new RequestBudget(proposal().settings),
    async () => ({
      scopes: [
        {
          start: year(1945),
          end: year(1999),
          evidence: passages.map((p) => p.id).slice(0, 4),
        },
      ],
    }),
  );
  // Unverified endpoints leave only the observed century for this span.
  assert.deepEqual(result.directCalendarIds, []);
  assert.deepEqual(assigned(result.decisions), ["20th-century"]);
  assert.deepEqual(
    result.supportedBinProvenance.map((p) => p.observations.toSorted()),
    [["1971", "1978", "1990"]],
  );

  const short = await inferChronology(
    engine,
    "Border tourism",
    passages.slice(1),
    [],
    new RequestBudget(proposal().settings),
    async () => ({
      scopes: [
        { start: year(1970), end: year(1999), evidence: ["a", "b", "c", "d"] },
      ],
    }),
  );
  assert.deepEqual(short.directCalendarIds, []);
  assert.deepEqual(assigned(short.decisions), ["1970s", "20th-century"]);
  assert.deepEqual(
    short.supportedBinProvenance.map((p) => p.observations.toSorted()),
    [["1971", "1978"]],
  );
  assert.equal(short.metrics.outcome, "partial");
  assert.equal(short.scopes[0]?.partial, true);
});

test("minimal contract still rejects historical examples in a methodological preprint", async () => {
  const passages = [
    passage(
      "abstract",
      "This methodological paper tests a citation algorithm. For illustration it cites two publications written in the nineteenth century.",
      "abstract",
    ),
    passage(
      "example",
      "The example cites a work published in 1891, chosen to illustrate the syntax of a reference. The paper evaluates a method for detecting duplicate reference strings.",
    ),
  ];
  const result = await inferChronology(
    engine,
    "A citation algorithm",
    passages,
    [],
    new RequestBudget(proposal().settings),
    async (_messages, _schema, offered) => ({
      scopes: [
        {
          start: { ...year(19), unit: "century" },
          end: { ...year(19), unit: "century" },
          evidence: offered.map((p) => p.id),
        },
      ],
    }),
  );
  assert.deepEqual(result.decisions, []);
  assert.equal(result.metrics.outcome, "unresolved");
  assert.equal(result.scopes[0]?.status, "withheld");
});

const approximateYear = (value: number, era = "CE") => ({
  ...year(value, era),
  qualifier: "approximate",
});

test("Silkenat regression: an exact authorial study interval resolves a model's approximate qualifier", () => {
  const result = mapSubjectRanges(
    [structured(approximateYear(1665), year(1865))],
    engine,
    [
      passage(
        "scope",
        "This book begins from a premise: between 1665 and 1865 coerced labor reshaped the southern landscape.",
      ),
    ],
  );
  assert.deepEqual(assigned(result.decisions), [
    "17th-century",
    "18th-century",
    "19th-century",
  ]);
  assert.equal(result.scopes[0]?.precision, "year");
  assert.equal(result.scopes[0]?.partial, undefined);
  assert.match(
    result.scopes[0]?.reason ?? "",
    /verifies the proposed endpoint years/u,
  );
});

for (const { name, text, start, end, expected } of [
  {
    name: "verified approximate scope reaches three centuries without assigning decades",
    text: "This book traces coastal trade from ca. 1665 to approximately 1865.",
    start: approximateYear(1665),
    end: approximateYear(1865),
    expected: ["17th-century", "18th-century", "19th-century"],
  },
  {
    name: "uncertainty at either end withholds centuries reached only by fringe years",
    text: "This book traces coastal trade between about 1695 and 1805.",
    start: approximateYear(1695),
    end: year(1805),
    expected: ["18th-century"],
  },
  {
    name: "a qualifier on the second endpoint is preserved",
    text: "This book traces coastal trade from 1665 to about 1805.",
    start: year(1665),
    end: approximateYear(1805),
    expected: ["17th-century", "18th-century"],
  },
  {
    name: "the uncertainty margin uses BCE/CE ordinals across the era transition",
    text: "This book traces coastal trade from about 145 BCE to 8 CE.",
    start: approximateYear(145, "BCE"),
    end: year(8),
    expected: ["1st-century-bce", "2nd-century-bce"],
  },
]) {
  test(name, () => {
    const result = mapSubjectRanges([structured(start, end)], engine, [
      passage("scope", text),
    ]);
    assert.deepEqual(assigned(result.decisions), expected);
    assert.equal(result.scopes[0]?.precision, "approximate");
    assert.equal(result.scopes[0]?.partial, true);
  });
}

test("approximate claims cannot bridge incidental dates, a short uncertain transition, or disjoint investigations", () => {
  const scope = structured(approximateYear(1665), year(1865));
  const controls = [
    {
      claim: scope,
      text: "This book explores coastal trade. As background, a cited study covers approximately 1665 to 1865.",
    },
    {
      claim: scope,
      text: "This book examines labor in 1665 and transport in 1865.",
    },
    {
      claim: { ...scope, continuity: "discontinuous" },
      text: "This book explores coastal trade from approximately 1665 to 1865.",
    },
    {
      claim: structured(approximateYear(1695), year(1705)),
      text: "This book traces coastal trade from approximately 1695 to 1705.",
    },
  ];
  for (const { claim, text } of controls) {
    const result = mapSubjectRanges([claim], engine, [passage("scope", text)]);
    assert.deepEqual(result.decisions, [], text);
    assert.equal(result.scopes[0]?.status, "withheld");
  }
});

test("approximate and discontinuous scope can corroborate independently observed bins", () => {
  const passages = [
    passage(
      "abstract",
      "This article investigates settler associations and land tenure in the interwar mandate.",
      "abstract",
    ),
    passage(
      "a",
      "In 1926 the settler associations organized a series of negotiations over land tenure with regional authorities.",
    ),
    passage(
      "b",
      "In 1928 settler associations used disagreements over land tenure to organize a competing association.",
    ),
    passage(
      "c",
      "In 1932 the settler associations made access to agricultural credit a central issue in land tenure negotiations.",
    ),
    passage(
      "d",
      "In 1933 new rules on land tenure changed the way the settler associations could obtain access to agricultural land.",
    ),
    passage(
      "background",
      "As background, in 1916 the settler associations petitioned the administration over land tenure.",
    ),
    passage(
      "citation",
      "Published in 1917, this survey of settler associations and land tenure is listed in the bibliography.",
    ),
  ];
  const claims = [
    claim("about 1915–1934", ["abstract"], {
      certainty: "uncertain",
      continuity: "discontinuous",
      precision: "approximate",
    }),
  ];
  const result = mapSupportedPrincipalBins(
    claims,
    engine,
    passages,
    "Settler Associations and Land Tenure",
    [],
    { requireDistinctYears: true },
  );
  assert.deepEqual(assigned(result.decisions), [
    "1920s",
    "1930s",
    "20th-century",
  ]);
  assert.deepEqual(mapSubjectRanges(claims, engine, passages).decisions, []);
  assert.deepEqual(
    assigned(
      mapSupportedPrincipalBins(
        claims,
        engine,
        passages.map((p) =>
          ["c", "d"].includes(p.id) ? { ...p, section: "same page" } : p,
        ),
        "Settler Associations and Land Tenure",
        [],
        { requireDistinctYears: true },
      ).decisions,
    ),
    ["1920s", "20th-century"],
  );
});

test("biographical and survey evidence support observed bins without filling unsampled intervals", () => {
  const biography = [
    passage("title", "Bennett: A Biography", "title"),
    passage(
      "one",
      "In 1914 Bennett campaigned among dock workers for the establishment of a union with a grievance process.",
    ),
    passage(
      "two",
      "In 1918 Bennett negotiated the union contract on behalf of the workers during the reorganization.",
    ),
    passage(
      "three",
      "In 1931 Bennett represented the shipping workers during negotiations with the regional authorities.",
    ),
    passage(
      "four",
      "In 1937 Bennett organized former shipping workers to secure their pensions from the local board.",
    ),
  ];
  const survey = [
    passage("contents", "Contents 1. Port Coalitions, 1200–1620", "contents"),
    ...[
      "In 1315 port coalitions reformed the duties applied to trade throughout the northern trading ports.",
      "In 1324 the port coalitions negotiated duties on salt shipments and agreed upon new rights for merchants.",
      "In 1512 port coalitions chartered competing merchant associations and developed new forms of local government.",
      "In 1541 the port coalitions resolved the dispute over merchant jurisdiction by entering a common treaty.",
    ].map((text, i) => passage(`body${i}`, text)),
  ];
  const ids = (range: string, passages: Passage[], title: string) =>
    assigned(
      mapSupportedPrincipalBins(
        [
          claim(range, [passages[0]!.id], {
            continuity: "unknown",
          }),
        ],
        engine,
        passages,
        title,
        [],
        { requireDistinctYears: true },
      ).decisions,
    );
  assert.deepEqual(ids("1902–1947", biography, "Bennett: A Biography"), [
    "1910s",
    "1930s",
    "20th-century",
  ]);
  assert.deepEqual(ids("1200–1620", survey, "A History of Port Coalitions"), [
    "14th-century",
    "16th-century",
  ]);
});

test("explicitly inapplicable chronology is distinct from an unresolved empty response", async () => {
  const passages = [
    passage("title", "An Algorithm for Mesh Smoothing", "title"),
    passage(
      "abstract",
      "This paper presents an algorithm and compares its convergence on synthetic benchmark meshes.",
      "abstract",
    ),
  ];
  for (const [applicability, outcome] of [
    ["not_applicable", "none"],
    ["unresolved", "unresolved"],
  ] as const) {
    const result = await inferChronology(
      engine,
      passages[0]!.text,
      passages,
      [],
      new RequestBudget(proposal().settings),
      async () => ({ applicability, scopes: [] }),
    );
    assert.equal(result.metrics.outcome, outcome);
    assert.deepEqual(result.decisions, []);
  }
});
