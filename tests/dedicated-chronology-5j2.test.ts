import assert from "node:assert/strict";
import { test } from "node:test";
import { engine, metadata, proposal } from "./fixtures/batch.ts";
import {
  parseTemporalExpression,
  temporalOrdinal,
  TEMPORAL_SCOPE_INSTRUCTION,
} from "../src/classification/temporal-scope.ts";
import {
  mapSubjectRanges,
  mapTitleChronology,
  mapSupportedPrincipalBins,
  calendarScopeFallback,
  calendarAssessments,
} from "../src/classification/chronology.ts";
import { makePassages, type Passage } from "../src/classification/evidence.ts";
import {
  subjectRangeSchema,
  parseAnalysis,
} from "../src/classification/responses.ts";
import { protectEssentialCandidates } from "../src/classification/essential.ts";
import { adaptiveAdmission } from "../src/classification/adaptive.ts";
import {
  adjudicate,
  createInventory,
  type CandidateRecord,
} from "../src/classification/adjudication.ts";
import {
  Cancellation,
  LocalModelClient,
  RequestBudget,
} from "../src/llm/client.ts";
import { candidateReply, yearScope } from "./fixtures/adjudication.ts";
import { classifyPublication } from "../src/classification/pipeline.ts";
import { compactProposal } from "../src/history/records.ts";
const passage = (
  text: string,
  id = "scope",
  kind: Passage["kind"] = "title",
  extra: Partial<Passage> = {},
): Passage => ({ id, text, kind, location: id, ...extra });
const claim = (range: string, extra: Record<string, unknown> = {}) => ({
  range,
  role: "principal",
  basis: "literal",
  certainty: "confident",
  scopeCertainty: "confident",
  precision: parseTemporalExpression(range)?.precision ?? "year",
  continuity:
    parseTemporalExpression(range)?.start &&
    parseTemporalExpression(range)?.end &&
    temporalOrdinal(parseTemporalExpression(range)!.start!) ===
      temporalOrdinal(parseTemporalExpression(range)!.end!)
      ? "point"
      : "continuous",
  granularity: "auto",
  boundary: "inclusive",
  namedPeriodIds: [],
  rationale:
    "The publication explicitly establishes this substantive historical scope.",
  evidence: ["scope"],
  ...extra,
});
const mapped = (
  range: string,
  extra: Record<string, unknown> = {},
  ps: Passage[] = [passage(`Historical transformations, ${range}`)],
) => mapSubjectRanges([claim(range, extra)], engine, ps);
const ids = (r: ReturnType<typeof mapped>) => r.decisions.map((d) => d.termId);
const assigned = (r: ReturnType<typeof mapped>) =>
  engine.evaluate({
    publication: metadata.publication,
    decisions: calendarAssessments(engine, r.decisions),
  }).assignedTermIds;

test("narrow sustained scope maps two decades plus inherited century reproducibly", () => {
  const first = mapped("1933–1945");
  assert.deepEqual(ids(first), ["chrono.1930s", "chrono.1940s"]);
  assert.ok(assigned(first).includes("chrono.20th-century"));
  assert.deepEqual(first, mapped("1933–1945"));
});
test("released century boundary crossings preserve both decades/centuries and disclose convention discrepancies", () => {
  assert.deepEqual(ids(mapped("1898–1902")), ["chrono.1890s", "chrono.1900s"]);
  const result = mapped("1900 CE");
  assert.ok(result.scopes[0]!.boundaryNotice?.includes("operational"));
  assert.ok(assigned(result).includes("chrono.20th-century"));
  assert.deepEqual(ids(mapped("1898–1902", { granularity: "century" })), [
    "chrono.19th-century",
    "chrono.20th-century",
  ]);
});
test("multi-century survey excludes indiscriminate decade expansion", () => {
  const r = mapped("1450–1950");
  assert.deepEqual(ids(r), [
    "chrono.15th-century",
    "chrono.16th-century",
    "chrono.17th-century",
    "chrono.18th-century",
    "chrono.19th-century",
    "chrono.20th-century",
  ]);
  assert.equal(r.scopes[0]!.granularity, "century");
  assert.ok(r.scopes[0]!.excludedIds.includes("chrono.1930s"));
});
test("ancient BCE intervals map approved centuries in historical order", () => {
  assert.deepEqual(ids(mapped("250–50 BCE")), [
    "chrono.3rd-century-bce",
    "chrono.2nd-century-bce",
    "chrono.1st-century-bce",
  ]);
});
test("explicit first through third CE centuries do not omit the middle or add a boundary-only fourth century", () => {
  const r = mapped("first through third centuries CE");
  assert.deepEqual(ids(r), [
    "chrono.1st-century",
    "chrono.2nd-century",
    "chrono.3rd-century",
  ]);
  assert.ok(r.scopes[0]!.boundaryNotice);
});
test("BCE/CE transition respects both eras and no historical year zero", () => {
  assert.deepEqual(ids(mapped("44 BCE–14 CE")), [
    "chrono.1st-century-bce",
    "chrono.1st-century",
  ]);
  assert.deepEqual(ids(mapped("1 BCE–1 CE")), [
    "chrono.1st-century-bce",
    "chrono.1st-century",
  ]);
  assert.equal(
    temporalOrdinal({ year: 1, era: "CE" }) -
      temporalOrdinal({ year: 1, era: "BCE" }),
    1,
  );
  assert.equal(parseTemporalExpression("0–14 CE"), undefined);
});
test("approximate scope retains uncertain endpoints and only safely bounded coarse bins", () => {
  const r = mapped("circa 1933–1945", { certainty: "uncertain" });
  assert.deepEqual(ids(r), ["chrono.20th-century"]);
  assert.match(r.scopes[0]!.reason, /no exact endpoints/);
  assert.deepEqual(ids(mapped("circa 1995", { certainty: "uncertain" })), []);
});
test("noncontiguous periods never fill dates between independent intervals", () => {
  const ps = [passage("Citizenship in 1832–1835 and 1942–1945")];
  const r = mapSubjectRanges(
    [claim("1832–1835"), claim("1942–1945")],
    engine,
    ps,
  );
  assert.deepEqual(ids(r), ["chrono.1830s", "chrono.1940s"]);
  assert.deepEqual(
    ids(mapped("1832–1945", { continuity: "discontinuous" })),
    [],
  );
  const separate = [
    passage("In 1832, citizenship changed substantially.", "a", "body"),
    passage("In 1945, citizenship changed substantially.", "b", "body"),
  ];
  assert.deepEqual(
    ids(
      mapSubjectRanges(
        [claim("1832–1945", { basis: "synthesized", evidence: ["a", "b"] })],
        engine,
        separate,
      ),
    ),
    [],
  );
});
test("uncertain/open scopes do not invent continuous coverage or a present-day endpoint", () => {
  for (const [range, extra] of [
    ["since 1933", {}],
    ["1933–1945", { scopeCertainty: "uncertain" }],
    ["1933–1945", { continuity: "unknown" }],
  ] as const) {
    const r = mapped(range, extra);
    assert.deepEqual(ids(r), []);
    assert.equal(r.scopes[0]!.status, "withheld");
  }
  assert.deepEqual(ids(mapped("before 5000 BCE")), ["chrono.before-5000-bce"]);
});
test("single-event date establishes an approved bin without expanding the named event", () => {
  assert.deepEqual(ids(mapped("1066 CE")), ["chrono.11th-century"]);
  assert.deepEqual(ids(mapped("44 BCE")), ["chrono.1st-century-bce"]);
});
test("broad survey permits a separately substantial decade without all other decades", () => {
  const ps = [
    passage("Historical transformations, 1450–1950"),
    passage(
      "This study examines the 1930s as an independently substantial chapter investigation.",
      "decade",
      "abstract",
    ),
  ];
  const r = mapSubjectRanges(
    [
      claim("1450–1950"),
      claim("1930s", { role: "secondary", evidence: ["decade"] }),
    ],
    engine,
    ps,
  );
  assert.ok(ids(r).includes("chrono.1930s"));
  assert.ok(!ids(r).includes("chrono.1940s"));
});
test("incidental/background dates outside principal scope never add classifications", () => {
  const ps = [
    passage("Local institutions, 1933–1945"),
    passage(
      "A background comparison mentions 1066, 1450, 1789 and 2025; none are historical scope.",
      "background",
      "body",
    ),
  ];
  const r = mapSubjectRanges(
    [
      claim("1933–1945"),
      claim("1066 CE", { role: "incidental", evidence: ["background"] }),
    ],
    engine,
    ps,
  );
  assert.deepEqual(ids(r), ["chrono.1930s", "chrono.1940s"]);
  assert.equal(r.scopes[1]!.status, "excluded");
});
test("modern publication about ancient history never maps its edition date", () => {
  const m = {
    ...metadata,
    title: "Citizenship in 250–50 BCE",
    abstract: "",
    publicationDate: "2026",
  };
  const ps = makePassages(m, {
    source: "metadata-only",
    sections: [],
    extractionMs: 0,
    warnings: [],
    incomplete: true,
  });
  const r = mapSubjectRanges(
    [
      claim("250–50 BCE", { evidence: ["M-title-1"] }),
      claim("2026", { evidence: ["publicationDate"] }),
    ],
    engine,
    ps,
  );
  assert.ok(ids(r).every((id) => id.endsWith("-bce")));
});
const reviewSource: NonNullable<Passage["source"]> = {
  id: 2,
  libraryID: 1,
  key: "REVIEW01",
  title: "Review",
  format: "pdf",
  role: "review",
  roleUncertain: false,
  contextual: true,
  attribution: "parent_publication",
  retrievalEligible: true,
  practiceAttribution: false,
  parentScope: false,
  independenceKey: "secondary-parent",
};
test("attached review dates and incidental comparisons cannot become parent historical scope", () => {
  const ps = [
    passage("Ancient citizenship, 250–50 BCE"),
    passage(
      "Published in 2025. This review compares later reception in 1995.",
      "review",
      "body",
      { source: reviewSource },
    ),
  ];
  const r = mapSubjectRanges(
    [claim("250–50 BCE"), claim("2025", { evidence: ["review"] })],
    engine,
    ps,
  );
  assert.ok(ids(r).every((id) => id.endsWith("-bce")));
  assert.match(r.scopes[1]!.reason, /provenance/);
  const attributed = passage(
    "The book examines citizenship during 1933–1945 as its principal investigation.",
    "review",
    "body",
    { source: { ...reviewSource, parentScope: true } },
  );
  assert.deepEqual(
    ids(
      mapSubjectRanges([claim("1933–1945", { evidence: ["review"] })], engine, [
        attributed,
      ]),
    ),
    ["chrono.1930s", "chrono.1940s"],
  );
});
test("chapter scoping withholds preceding containing-volume chronology", () => {
  const m = {
    ...metadata,
    itemType: "bookSection",
    title: "The changing rights of village communities, 1832–1835",
    abstract: "",
  };
  const ps = makePassages(m, {
    source: "pdf",
    sections: [
      {
        id: "parent",
        kind: "body",
        location: "Volume introduction",
        text: "This volume examines history, 1000–2000.",
      },
      {
        id: "chapter",
        kind: "body",
        location: "Chapter",
        text: `${m.title}\nThis chapter examines citizenship during 1832–1835.`,
      },
    ],
    extractionMs: 0,
    warnings: [],
    incomplete: false,
  });
  assert.ok(!ps.some((p) => p.section === "parent"));
  const r = mapSubjectRanges(
    [
      claim("1832–1835", { evidence: ["M-title-1"] }),
      claim("1000–2000", { evidence: ["parent-1"] }),
    ],
    engine,
    ps,
  );
  assert.deepEqual(ids(r), ["chrono.1830s"]);
});
test("substantive historiographical/reception chronology is distinct from incidental scholarship dates", () => {
  const ps = [
    passage(
      "This study examines the historiographical reception of ancient history, 1962–1988.",
      "scope",
      "abstract",
    ),
  ];
  assert.deepEqual(
    ids(mapped("1962–1988", { role: "historiographical" }, ps)),
    ["chrono.1960s", "chrono.1970s", "chrono.1980s"],
  );
  assert.deepEqual(ids(mapped("1962–1988", { role: "reception" }, ps)), [
    "chrono.1960s",
    "chrono.1970s",
    "chrono.1980s",
  ]);
  assert.deepEqual(ids(mapped("1962–1988", { role: "historiographical" })), []);
});
test("contextual named periods are protected for explicit judgment, never assigned by date overlap", () => {
  const ps = [
    passage("Local institutions during the Nazi Period"),
    passage("Nazi Period: social policy", "toc", "contents"),
  ];
  const inv: CandidateRecord[] = [];
  protectEssentialCandidates(engine, inv, metadata, ps, {
    concepts: [],
    queries: [],
    subjectRanges: [
      claim("1933–1945", { namedPeriodIds: ["period.nazi-period"] }),
    ],
  });
  adaptiveAdmission(
    engine,
    inv,
    metadata,
    ps,
    { concepts: [], queries: [] },
    { maxCandidates: 32, maxAdditional: 0, perDimension: 0 },
  );
  assert.ok(inv.find((c) => c.id === "period.nazi-period")?.protectedAdmission);
  assert.ok(
    !assigned(mapped("1933–1945", {}, [passage("Japan, 1933–1945")])).some(
      (id) => engine.get(id)?.facet === "period",
    ),
  );
});
test("malformed temporal structure, unknown refs and era reversal cannot assign or bypass fallbacks", () => {
  const ps = [passage("Historical transformations, 1933–1945")];
  for (const r of [
    claim("1933–1945", { evidence: ["unknown"] }),
    claim("1933–1945", { basis: "invented" }),
    claim("1933–1945", { role: "invented" }),
    claim("1945–1933"),
    claim("0–44 CE"),
    claim("1933–1945", { scopeCertainty: "uncertain" }),
  ]) {
    assert.deepEqual(mapSubjectRanges([r], engine, ps).decisions, []);
    assert.deepEqual(
      mapSupportedPrincipalBins([r], engine, ps, metadata.title).decisions,
      [],
    );
    assert.deepEqual(calendarScopeFallback(engine, ps, [r]).decisions, []);
  }
  assert.equal(
    parseAnalysis({ concepts: [], queries: [], subjectRanges: {} }, engine)
      .subjectRanges?.length,
    1,
  );
});
test("flat schema accepts coarse scope expressions while maintaining offered reference enums", () => {
  const schema = subjectRangeSchema(["scope"]);
  assert.deepEqual(schema.properties.version.enum, [2]);
  assert.ok(schema.properties.start.properties.unit.enum.includes("century"));
  assert.ok(schema.properties.end.properties.era.enum.includes("BCE"));
  assert.deepEqual(schema.properties.evidence.items, {
    type: "string",
    enum: ["scope"],
  });
  assert.ok(TEMPORAL_SCOPE_INSTRUCTION.includes("Separate disjoint intervals"));
});
test("synthetic endpoint min/max cannot fill a large chronological gap", () => {
  const ps = [
    passage("This study examines local communities in 100 CE.", "a", "body"),
    passage("This study examines local communities in 500 CE.", "b", "body"),
  ];
  assert.deepEqual(
    ids(
      mapSubjectRanges(
        [claim("100–500 CE", { basis: "synthesized", evidence: ["a", "b"] })],
        engine,
        ps,
      ),
    ),
    [],
  );
});
test("exclusive boundaries require source warrant and do not fabricate year zero", () => {
  assert.deepEqual(ids(mapped("1899–1900", { boundary: "exclusive" })), []);
  const r = mapped("1899–1901", { boundary: "exclusive" }, [
    passage(
      "This study examines 1899–1901, excluding the endpoints.",
      "scope",
      "abstract",
    ),
  ]);
  assert.deepEqual(ids(r), ["chrono.1900s"]);
});

async function pipeline(
  scopes: unknown[],
  title = "Local institutions, 1933–1945",
  options: {
    abstract?: string;
    publicationDate?: string;
    document?: Parameters<typeof classifyPublication>[2];
    failChronology?: boolean;
  } = {},
) {
  const m = {
    ...metadata,
    itemType: "book",
    title,
    abstract:
      options.abstract ??
      "This book examines local institutions during 1933–1945.",
    publicationDate: options.publicationDate ?? "2026",
  };
  const settings = {
    ...proposal().settings,
    contextTokens: 32768,
    generationTokens: 4000,
    maxRequests: 8,
  };
  const offered: string[] = [];
  let chronologyRequests = 0;
  const client = new LocalModelClient(settings, async (_method, _url, raw) => {
    const payload = JSON.parse(
      (raw as { messages: { content: string }[] }).messages[1]!.content,
    );
    if (payload.temporalEvidenceRefs) {
      chronologyRequests++;
      if (options.failChronology) throw new Error("Chronology request failed");
    }
    if (payload.expectedIds) {
      offered.push(...payload.expectedIds);
      return {
        status: 200,
        body: {
          choices: [
            {
              finish_reason: "stop",
              message: {
                content: JSON.stringify(candidateReply(engine, payload)),
              },
            },
          ],
        },
      };
    }
    return {
      status: 200,
      body: {
        choices: [
          {
            finish_reason: "stop",
            message: {
              content: JSON.stringify(
                payload.temporalEvidenceRefs
                  ? { scopes }
                  : { concepts: [], queries: [] },
              ),
            },
          },
        ],
      },
    };
  });
  const p = await classifyPublication(
    engine,
    m,
    options.document ?? {
      source: "metadata-only",
      sections: [],
      extractionMs: 0,
      warnings: [],
      incomplete: true,
    },
    client,
    new Cancellation(),
    () => {},
    Date.now(),
    {
      diagnostics: true,
      admissionLimits: { maxCandidates: 32, maxAdditional: 0, perDimension: 0 },
    },
  );
  return { p, offered, chronologyRequests };
}

test("bibliographic titles and subtitles independently map approved dates and named extents", () => {
  for (const [title, expected] of [
    ["Germany, 1933–1945", ["chrono.1930s", "chrono.1940s"]],
    ["Deutschland zwischen 1933 und 1945", ["chrono.1930s", "chrono.1940s"]],
    ["Germany in 1945", ["chrono.1940s"]],
    ["Umweltpolitik in den 1960er Jahren", ["chrono.1960s"]],
    [
      "History of Germany, 1800–1945",
      ["chrono.19th-century", "chrono.20th-century"],
    ],
    ["France in the Eighteenth Century", ["chrono.18th-century"]],
    [
      "France in the Seventeenth and Nineteenth Centuries",
      ["chrono.17th-century", "chrono.19th-century"],
    ],
    [
      "Die Natur des Krieges: Militärisches Wissen und Umwelt im 17. und 18. Jahrhundert",
      ["chrono.17th-century", "chrono.18th-century"],
    ],
    [
      "Militärisches Wissen im siebzehnten Jahrhundert",
      ["chrono.17th-century"],
    ],
    [
      "How Green Were the Nazis? Nature, Environment, and Nation in the Third Reich",
      ["chrono.1930s", "chrono.1940s"],
    ],
    [
      "The Long Shadows: A Global Environmental History of the Second World War",
      ["chrono.1930s", "chrono.1940s"],
    ],
    ["Umwelt im Dritten Reich", ["chrono.1930s", "chrono.1940s"]],
    ["Deutschland im Zweiten Weltkrieg", ["chrono.1930s", "chrono.1940s"]],
  ] as const) {
    const result = mapTitleChronology(engine, title, [passage(title)]);
    assert.deepEqual(ids({ ...result, warnings: [] }), expected, title);
    assert.ok(
      result.scopes.every(
        (s) =>
          s.basis === "deterministic_title" && s.evidenceRefs[0] === "scope",
      ),
      title,
    );
  }
});

test("references to remembered, inherited, or contextual dates defer to inference", () => {
  for (const title of [
    "Remembering the Third Reich in Postwar Germany",
    "The Legacy of the Second World War",
    "Germany in the Aftermath of the Second World War, 1939–1945",
    "The Origins of the Third Reich",
    "Die Rezeption des Zweiten Weltkriegs",
    "Scars on the Land: An Environmental History of Slavery in the American South",
    "West Germany and the Iron Curtain: Environment, Economy, and Culture in the Borderlands",
    "Catalogue of Printed Maps (1999)",
    "Agriculture in 1933 villages",
    "Remembering the Third Reich since 1945",
    "Germany since the Second World War",
    "German forestry, digitized since 1995",
    "Archivakten seit 1945 digitalisiert",
  ])
    assert.deepEqual(
      mapTitleChronology(engine, title, [passage(title)], "2012").decisions,
      [],
      title,
    );
});

test("English and German relative title endpoints use the Zotero publication year", () => {
  for (const [title, literal, date] of [
    [
      "An Environmental History of the UK Defence Estate, 1945 to the Present",
      "1945 to the Present",
      "2012",
    ],
    ["Reconstruction, 1945–present", "1945–present", "2012-06-20"],
    ["Public policy from 1945 to today", "from 1945 to today", "June 20, 2012"],
    ["Germany since 1945", "since 1945", "2012-06"],
    ["Since １９４５, German public policy", "Since １９４５", "2012"],
    ["Umweltpolitik von 1945 bis heute", "von 1945 bis heute", "20. Juni 2012"],
    [
      "Stadtplanung, 1945 bis zur Gegenwart",
      "1945 bis zur Gegenwart",
      "20.06.2012",
    ],
    ["Deutschland seit 1945: Staat und Gesellschaft", "seit 1945", "2012"],
  ] as const) {
    const result = mapTitleChronology(engine, title, [passage(title)], date);
    assert.deepEqual(
      result.decisions.map((d) => d.termId),
      ["chrono.20th-century", "chrono.21st-century"],
      title,
    );
    const [scope] = result.scopes;
    assert.equal(scope?.expression, literal, title);
    assert.deepEqual(scope?.start, { era: "CE", year: 1945 }, title);
    assert.deepEqual(scope?.end, { era: "CE", year: 2012 }, title);
    assert.equal(scope?.granularity, "century", title);
    assert.match(scope!.reason, /Zotero publication year 2012/u);
  }
});

test("missing or ambiguous publication dates establish only the starting bin", async () => {
  const title = "Germany since 1945";
  for (const date of [
    "",
    "n.d.",
    "ca. 2012",
    "2012/2013",
    "2012–2014",
    "2012?",
    "2012-99-99",
  ]) {
    const result = mapTitleChronology(engine, title, [passage(title)], date);
    assert.deepEqual(
      result.decisions.map((d) => d.termId),
      ["chrono.20th-century"],
      date,
    );
    assert.equal(result.scopes[0]?.precision, "open", date);
    assert.equal(result.scopes[0]?.partial, true, date);
    assert.equal(result.scopes[0]?.end, undefined, date);
  }
  const { p, chronologyRequests } = await pipeline(
    [yearScope(2001, 2008, "M-abstract-1")],
    title,
    {
      publicationDate: "",
      abstract:
        "This book examines institutional reforms between 2001 and 2008 in a dedicated study of German local government.",
    },
  );
  assert.ok(chronologyRequests > 0);
  assert.ok(p.result.assignedTermIds.includes("chrono.20th-century"));
  assert.ok(p.result.assignedTermIds.includes("chrono.2000s"));
});

test("reversed relative intervals are withheld and do not turn into year tags", () => {
  const title = "Regional policy, 2015 to the present";
  const result = mapTitleChronology(engine, title, [passage(title)], "2012");
  assert.deepEqual(result.decisions, []);
  assert.equal(result.scopes[0]?.status, "withheld");
  assert.match(result.scopes[0]!.reason, /publication year 2012 precedes/u);
  assert.deepEqual(result.scopes[0]?.end, { era: "CE", year: 2012 });
});

test("relative scopes share normal decade inheritance and retain endpoints in compact diagnostics", async () => {
  const title = "Germany since 1995";
  const { p, chronologyRequests } = await pipeline([], title, {
    publicationDate: "2012",
    abstract: "",
  });
  assert.equal(chronologyRequests, 0);
  assert.deepEqual(
    p.result.assignedTermIds.filter((id) => id.startsWith("chrono.")).sort(),
    [
      "chrono.1990s",
      "chrono.2000s",
      "chrono.2010s",
      "chrono.20th-century",
      "chrono.21st-century",
    ],
  );
  assert.equal(
    p.result.terms.find((t) => t.termId === "chrono.21st-century")?.status,
    "inherited",
  );
  const trace = p.compactDiagnostics?.chronology?.scopes[0];
  assert.equal(trace?.expression, "since 1995");
  assert.deepEqual(trace?.end, { era: "CE", year: 2012 });
});

test("metadata-only title coverage needs no chronology request and keeps inherited ancestors", async () => {
  const { p, chronologyRequests } = await pipeline([], "Germany, 1933–1945", {
    abstract: "",
  });
  assert.equal(chronologyRequests, 0);
  assert.equal(
    p.result.terms.find((t) => t.termId === "chrono.20th-century")?.status,
    "inherited",
  );
  assert.equal(p.chronology?.status, "classified");
});

test("title scope survives a chronology transport failure and unreliable PDF numerals", async () => {
  const { p, chronologyRequests } = await pipeline(
    [],
    "How Green Were the Nazis? Nature, Environment, and Nation in the Third Reich",
    {
      abstract: "",
      failChronology: true,
      document: {
        source: "pdf",
        sections: [
          {
            id: "P1",
            location: "PDF page 1",
            kind: "body",
            text: "The study investigates environmental policy and agricultural administration. The numerical dates \uE001\uE002\uE003\uE004–\uE005\uE006\uE007\uE008 are illegible in this extraction. The main chapters cover competing conservation priorities and their administration.",
          },
        ],
        extractionMs: 0,
        warnings: [],
        incomplete: false,
      },
    },
  );
  assert.ok(chronologyRequests > 0);
  assert.deepEqual(
    p.result.assignedTermIds.filter((id) => id.startsWith("chrono.")).sort(),
    ["chrono.1930s", "chrono.1940s", "chrono.20th-century"],
  );
  assert.equal(p.chronology?.status, "partial");
  assert.equal(
    p.adjudication?.chronology?.scopes[0]?.basis,
    "deterministic_title",
  );
});

test("explicit additional content extends title chronology outside the named frame", async () => {
  const { p } = await pipeline(
    [yearScope(1952, 1958, "M-abstract-1")],
    "Agricultural policy during the Second World War",
    {
      abstract:
        "This book examines postwar agricultural reforms in 1952–1958 in a separate study of land ownership and policy.",
    },
  );
  assert.deepEqual(
    p.result.assignedTermIds.filter((id) => id.startsWith("chrono.")).sort(),
    ["chrono.1930s", "chrono.1940s", "chrono.1950s", "chrono.20th-century"],
  );
});

test("corroborated decades survive an unresolved interval without filling intervening bins", async () => {
  // Synthetic excerpts model the dated borderland analysis and distinct page
  // references in the West Germany and the Iron Curtain diagnostics.
  const paragraphs = [
    "This chapter examines German tourism in the borderlands during the 1960s, when new observation towers changed how visitors experienced the border.",
    "In the 1960s the West German borderlands gained tourist infrastructure as local agencies financed the expansion of public lookout towers.",
    "This chapter examines the ecological changes in the German borderlands in the 1990s through case studies of river pollution and mining.",
    "In the 1990s West German mining companies resumed disposal of brines in the borderlands, altering both water chemistry and local regulations.",
    "As brief background, in the 1970s German borderlands saw a change in the political context for this comparative example.",
    "References: German borderlands in the 1980s. This citation appears only in the bibliography.",
  ];
  const { p } = await pipeline(
    [
      {
        ...yearScope(1949, 2004, "M-abstract-1"),
        end: { unit: "unknown", value: 0, era: "unknown", qualifier: "whole" },
      },
    ],
    "West Germany and the Iron Curtain: Environment, Economy, and Culture in the Borderlands",
    {
      abstract:
        "The book addresses changing political, regional and environmental relationships near the former border.",
      document: {
        source: "pdf",
        sections: paragraphs.map((text, i) => ({
          id: "P" + i,
          location: "Page " + (i + 1),
          kind: "body",
          text,
        })),
        extractionMs: 0,
        warnings: [],
        incomplete: false,
      },
    },
  );
  assert.deepEqual(
    p.result.assignedTermIds.filter((id) => id.startsWith("chrono.")).sort(),
    ["chrono.1960s", "chrono.1990s", "chrono.20th-century"],
  );
  const traces = p.adjudication?.chronology?.scopes ?? [];
  assert.ok(traces.some((s) => s.status === "withheld"));
  assert.equal(
    traces.filter(
      (s) =>
        s.basis === "corroborated_calendar_bin" && s.partial && !s.continuity,
    ).length,
    2,
  );
});
test("mapped calendar bins survive ordinary admission budgets without individual LLM decisions; publication forms and compact history survive", async () => {
  const { p, offered } = await pipeline([yearScope(1933, 1945, "M-title-1")]);
  for (const id of [
    "chrono.1930s",
    "chrono.1940s",
    "chrono.20th-century",
    "genre.book",
  ]) {
    assert.ok(p.result.assignedTermIds.includes(id));
    assert.ok(!offered.includes(id));
  }
  assert.equal(p.chronology?.status, "classified");
  assert.ok(p.adjudication?.chronology?.scopes.length);
  const compact = compactProposal(p);
  assert.deepEqual(compact.chronology, p.chronology);
  assert.equal(compact.adjudication, undefined);
  assert.equal(compact.diagnostics, undefined);
});
test("valid calendar coverage completes while unresolved open scope remains diagnosed", async () => {
  const { p } = await pipeline([
    yearScope(1933, 1945, "M-title-1"),
    {
      ...yearScope(1933, 1945, "M-abstract-1"),
      end: { unit: "unknown", value: 0, era: "unknown", qualifier: "whole" },
    },
  ]);
  assert.ok(p.result.assignedTermIds.includes("chrono.1940s"));
  assert.ok(["partial", "not_fully_evaluated"].includes(p.chronology!.status));
  assert.equal(
    p.result.dimensions?.find((d) => d.id === "chronology")?.valid,
    true,
  );
});
test("topical adjudication cannot add unsolicited calendar scopes", async () => {
  const ps = [passage("Historical transformations, 1933–1945")];
  const result = await adjudicate({
    engine,
    metadata,
    passages: ps,
    inventory: createInventory(engine, [], ps, false, []),
    temporal: [],
    frames: [],
    budget: new RequestBudget({
      ...proposal().settings,
      contextTokens: 32768,
      generationTokens: 4000,
    }),
    cancel: new Cancellation(),
    usableChars: 30000,
    onProgress: () => {},
    infer: async (messages, schema) => {
      assert.ok(!("subjectRanges" in (schema.properties as object)));
      const payload = JSON.parse(messages[1]!.content);
      return {
        ...candidateReply(engine, payload),
        subjectRanges: [claim("1933–1945")],
      };
    },
  });
  assert.ok(!result.decisions.some((d) => d.termId.startsWith("chrono.")));
});
test("era-qualified point claims cannot borrow the wrong era from adjacent dates", () => {
  const ps = [
    passage(
      "This study examines rural society in 44 CE and compares civic change in 200 CE.",
      "a",
      "body",
      { researchScope: true },
    ),
    passage(
      "This study examines rural society in 44 CE and compares civic change in 200 CE.",
      "b",
      "body",
      { researchScope: true },
    ),
  ];
  const r = mapSubjectRanges(
    [
      claim("44 BCE", { evidence: ["a", "b"] }),
      claim("200 CE", { evidence: ["a", "b"] }),
    ],
    engine,
    ps,
  );
  assert.ok(ids(r).every((id) => !id.endsWith("-bce")));
});
test("term-level calendar positives without validated temporal scope remain withheld", async () => {
  const ps = [passage("Rural society in the 20th Century")];
  const inventory = createInventory(
    engine,
    [
      {
        facet: "chronology",
        candidates: [
          {
            id: "chrono.20th-century",
            rank: 1,
            score: 1,
            priority: true,
            signals: [],
          },
        ],
      },
    ],
    ps,
    false,
    [],
  );
  const result = await adjudicate({
    engine,
    metadata,
    passages: ps,
    inventory,
    temporal: [],
    frames: [],
    budget: new RequestBudget({
      ...proposal().settings,
      contextTokens: 32768,
      generationTokens: 4000,
    }),
    cancel: new Cancellation(),
    usableChars: 30000,
    onProgress: () => {},
    infer: async (messages) =>
      candidateReply(
        engine,
        JSON.parse(messages[1]!.content),
        ["chrono.20th-century"],
        "scope",
      ),
  });
  assert.ok(
    !engine
      .evaluate({
        publication: metadata.publication,
        decisions: result.decisions,
      })
      .assignedTermIds.includes("chrono.20th-century"),
  );
  assert.equal(inventory[0]?.validationStatus, "withheld");
});
test("protected named periods retain explicit expected-ID adjudication and independent rejection", async () => {
  const ps = [passage("Social policy during the Nazi Period")];
  const inventory: CandidateRecord[] = [];
  protectEssentialCandidates(engine, inventory, metadata, ps, {
    concepts: [],
    queries: [],
  });
  const seen: string[] = [];
  const result = await adjudicate({
    engine,
    metadata,
    passages: ps,
    inventory,
    temporal: [],
    frames: [],
    budget: new RequestBudget({
      ...proposal().settings,
      contextTokens: 32768,
      generationTokens: 4000,
    }),
    cancel: new Cancellation(),
    usableChars: 30000,
    onProgress: () => {},
    infer: async (messages) => {
      const payload = JSON.parse(messages[1]!.content);
      seen.push(...payload.expectedIds);
      return candidateReply(engine, payload);
    },
  });
  assert.ok(seen.includes("period.nazi-period"));
  assert.ok(
    !engine
      .evaluate({
        publication: metadata.publication,
        decisions: result.decisions,
      })
      .assignedTermIds.includes("period.nazi-period"),
  );
  assert.equal(
    inventory.find((c) => c.id === "period.nazi-period")?.judgment?.score,
    0,
  );
});
test("compatible passage embeddings remain reusable offline after temporal mapping", async () => {
  const { EmbeddingClient } = await import("../src/semantic/client.ts");
  const { SemanticService } = await import("../src/semantic/service.ts");
  const { memoryCache } = await import("../src/semantic/cache.ts");
  const { semanticDefaults } = await import("../src/semantic/settings.ts");
  const ps = [passage("Historical transformations, 1933–1945")];
  const originalText = ps.map((p) => p.text);
  const vocabulary = memoryCache();
  let saved: unknown;
  let offline = false;
  const documents = {
    read: async () => saved,
    write: async (v: unknown) => {
      saved = v;
    },
  };
  const settings = { ...semanticDefaults, enabled: true };
  const run = () =>
    new SemanticService(
      new EmbeddingClient(settings, async (_method, _url, raw) => {
        if (offline)
          throw new Error("No network allowed on a complete compatible hit");
        const inputs = (raw as { input: string[] }).input;
        return {
          status: 200,
          body: {
            model: "stable-fixture-model",
            data: inputs.map((text, index) => ({
              index,
              embedding: [text.length + 1, 1, 2],
            })),
          },
        };
      }),
      vocabulary,
      documents,
    ).prepare(engine, ps, new Cancellation());
  assert.equal((await run()).diagnostics.status, "success");
  mapSubjectRanges([claim("1933–1945")], engine, ps);
  assert.deepEqual(
    ps.map((p) => p.text),
    originalText,
  );
  offline = true;
  const reused = await run();
  assert.equal(reused.diagnostics.status, "success");
  assert.equal(reused.diagnostics.requests, 0);
  assert.equal(reused.diagnostics.documentCache?.embedded, 0);
});
