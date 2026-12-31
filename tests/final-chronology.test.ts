import assert from "node:assert/strict";
import { test } from "node:test";
import { engine, metadata, proposal } from "./fixtures/batch.ts";
import { candidateReply } from "./fixtures/adjudication.ts";
import type { Passage } from "../src/classification/evidence.ts";
import {
  mapSubjectRanges,
  mapSupportedPrincipalBins,
  calendarScopeFallback,
  calendarAssessments,
} from "../src/classification/chronology.ts";
import { temporalScopeExpressions } from "../src/classification/temporal-scope.ts";
import {
  adjudicate,
  createInventory,
} from "../src/classification/adjudication.ts";
import { adaptiveAdmission } from "../src/classification/adaptive.ts";
import { Cancellation, RequestBudget } from "../src/llm/client.ts";

const passage = (
  text: string,
  id = "scope",
  kind: Passage["kind"] = "body",
  extra: Partial<Passage> = {},
): Passage => ({
  id,
  kind,
  text,
  location: kind === "title" ? "Bibliographic title" : id,
  ...extra,
});
const claim = (range: string, extra: Record<string, unknown> = {}) => ({
  range,
  role: "principal",
  basis: "literal",
  certainty: "confident",
  scopeCertainty: "confident",
  continuity: "continuous",
  granularity: "auto",
  boundary: "inclusive",
  evidence: ["scope"],
  rationale:
    "The parent publication explicitly defines its historical investigation.",
  ...extra,
});
const ids = (result: ReturnType<typeof mapSubjectRanges>) =>
  result.decisions.map((d) => d.termId);

test("authorial dated protagonists establish connected cross-era scope without a verbatim interval", () => {
  const ps = [
    passage(
      "My principal cast are the rulers who governed from the founding regent (died 63 BCE) to the last sovereign (assassinated 217 CE).",
    ),
  ];
  const mapped = mapSubjectRanges([claim("63 BCE–217 CE")], engine, ps);
  assert.deepEqual(ids(mapped), [
    "chrono.1st-century-bce",
    "chrono.1st-century",
    "chrono.2nd-century",
    "chrono.3rd-century",
  ]);
  assert.match(mapped.scopes[0]!.reason, /authoritative parent scope/);
  assert.equal(mapped.scopes[0]!.granularity, "century");
});

test("authorial scope accepts between/and and from/to date wording", () => {
  for (const text of [
    "This book covers regional governance between 1782 and 1924.",
    "Our account spans regional governance from 1782 to 1924.",
    "This book begins in 1782 and ends in 1924.",
  ]) {
    const mapped = mapSubjectRanges([claim("1782–1924")], engine, [
      passage(text),
    ]);
    assert.deepEqual(ids(mapped), [
      "chrono.18th-century",
      "chrono.19th-century",
      "chrono.20th-century",
    ]);
  }
});

for (const kind of ["title", "abstract"] as const)
  test(`explicit ${kind} subject scope supplies both centuries without decade expansion`, () => {
    const mapped = mapSubjectRanges([claim("1880–1960")], engine, [
      passage("Coastal Labour and State Formation, 1880–1960", "scope", kind),
    ]);
    assert.deepEqual(ids(mapped), [
      "chrono.19th-century",
      "chrono.20th-century",
    ]);
  });

test("full extracted subtitle must belong to the parent; a citation cannot supply it", () => {
  const title = passage("Coastal Labour", "title", "title");
  const extracted = passage(
    "Coastal Labour: Trade and State Formation, 1880–1960 SYNTHETIC AUTHOR The coast connects two regions.",
  );
  assert.deepEqual(
    ids(mapSubjectRanges([claim("1880–1960")], engine, [title, extracted])),
    ["chrono.19th-century", "chrono.20th-century"],
  );
  for (const text of [
    "Other Labour: Trade and State Formation, 1880–1960 SYNTHETIC AUTHOR",
    "See Coastal Labour: Trade and State Formation, 1880–1960, University Press, 2021.",
    "7 Coastal Labour: Trade and State Formation, 1880–1960, 25–30.",
  ])
    assert.deepEqual(
      ids(
        mapSubjectRanges([claim("1880–1960")], engine, [title, passage(text)]),
      ),
      [],
    );
});

test("corroborated authorial duration warrants contained centuries but no fine-grained scope", () => {
  const ps = [
    passage("Maritime Violence and Global Order", "title", "title"),
    passage(
      "Our purpose is to understand maritime violence in the half millennium before the nineteenth century.",
      "intro",
    ),
    passage(
      "A sustained investigation of frontier communities and institutions.",
      "case",
    ),
  ];
  for (const range of ["sixteenth century", "seventeenth century"]) {
    const mapped = mapSubjectRanges(
      [claim(range, { basis: "synthesized", evidence: ["case"] })],
      engine,
      ps,
    );
    assert.equal(mapped.decisions.length, 1);
    assert.equal(mapped.scopes[0]!.granularity, "century");
    assert.ok(mapped.scopes[0]!.evidenceRefs.includes("intro"));
    assert.ok(
      mapped.decisions[0]!.evidence.some((e) => e.startsWith("intro —")),
    );
  }
  for (const range of [
    "nineteenth century",
    "1930s",
    "1632–1644",
    "thirteenth through nineteenth centuries",
  ]) {
    assert.deepEqual(
      ids(mapSubjectRanges([claim(range, { evidence: ["case"] })], engine, ps)),
      [],
    );
  }
  assert.deepEqual(
    temporalScopeExpressions(ps[1]!.text).map((e) => e.centuries),
    [[14, 15, 16, 17, 18]],
  );
  assert.deepEqual(
    ids(
      mapSubjectRanges([claim("nineteenth century")], engine, [
        passage(
          "This book covers maritime violence in the half millennium before the nineteenth century.",
        ),
      ]),
    ),
    [],
  );
});

test("broad century evidence never promotes a contained fifty-year hypothesis to decades", () => {
  const ps = [
    passage("This book covers institutions throughout the nineteenth century."),
  ];
  const mapped = mapSubjectRanges([claim("1821–1870")], engine, ps);
  assert.deepEqual(ids(mapped), ["chrono.19th-century"]);
  assert.equal(mapped.scopes[0]!.granularity, "century");
});

test("independently explicit narrow scope still establishes detailed decades", () => {
  const ps = [passage("This book covers institutions from 1821 to 1834.")];
  assert.deepEqual(ids(mapSubjectRanges([claim("1821–1834")], engine, ps)), [
    "chrono.1820s",
    "chrono.1830s",
  ]);
});

test("scope proof cannot bridge disjoint centuries, incidental dates, negation or uncertain continuity", () => {
  const controls = [
    {
      text: "This book covers the sixteenth and eighteenth centuries.",
      range: "1501–1800",
    },
    {
      text: "This book examines administration. An incidental comparison mentions 1821–1834.",
      range: "1821–1834",
    },
    { text: "This book does not cover 1821–1834.", range: "1821–1834" },
    {
      text: "Our account spans 1821–1834.",
      range: "1821–1834",
      continuity: "unknown",
    },
    {
      text: "Our account spans 1821–1834.",
      range: "1821–1834",
      scopeCertainty: "uncertain",
    },
  ];
  for (const { text, range, ...extra } of controls)
    assert.deepEqual(
      ids(mapSubjectRanges([claim(range, extra)], engine, [passage(text)])),
      [],
    );
});

test("bibliography and citation publication years cannot become modern historiographical chronology through any mapper", () => {
  const ps = [
    passage("Ancient Provincial Administration", "title", "title"),
    passage(
      "Ancient provincial administration is discussed in Synthetic Scholar, Provincial Governance, University Press, 1972, pp. 18–32. This scholarship is useful for the ancient period.",
      "a",
    ),
    passage(
      "Ancient provincial administration: Another Scholar, Provincial Administration, University Press, 1978, pp. 21–44. These interpretations inform this ancient history.",
      "b",
    ),
  ];
  for (const role of ["principal", "historiographical", "reception"]) {
    const raw = [
      claim("1970s", { role, basis: "synthesized", evidence: ["a", "b"] }),
    ];
    assert.deepEqual(ids(mapSubjectRanges(raw, engine, ps)), []);
    assert.deepEqual(
      mapSupportedPrincipalBins(raw, engine, ps, ps[0]!.text).decisions,
      [],
    );
    assert.deepEqual(calendarScopeFallback(engine, ps, raw).decisions, []);
    const years = [
      claim("1972–1978", { role, basis: "synthesized", evidence: ["a", "b"] }),
    ];
    assert.deepEqual(
      mapSupportedPrincipalBins(years, engine, ps, ps[0]!.text).decisions,
      [],
    );
  }
});

test("explicitly investigated historiography retains its historical subject chronology", () => {
  const mapped = mapSubjectRanges(
    [claim("1922–1944", { role: "historiographical" })],
    engine,
    [
      passage(
        "This study examines scholarship and changing interpretations of antiquity from 1922 to 1944.",
      ),
    ],
  );
  assert.deepEqual(ids(mapped), [
    "chrono.1920s",
    "chrono.1930s",
    "chrono.1940s",
  ]);
});

test("parent metadata can itself establish historiography as the investigated subject", () => {
  for (const kind of ["title", "abstract"] as const) {
    const mapped = mapSubjectRanges(
      [claim("1922–1944", { role: "historiographical" })],
      engine,
      [
        passage(
          "Changing Historiography of Antiquity, 1922–1944",
          "scope",
          kind,
        ),
      ],
    );
    assert.deepEqual(ids(mapped), [
      "chrono.1920s",
      "chrono.1930s",
      "chrono.1940s",
    ]);
  }
});

test("footnote/reference provenance and publication dates cannot become authorial evidence", () => {
  for (const p of [
    passage("This book covers 1922–1944.", "scope", "body", {
      location: "Endnotes, page 31",
    }),
    passage("12 This book covers 1922–1944."),
    passage("Published in 1922–1944.", "scope", "abstract"),
    passage("This book covers 1922–1944.", "scope", "item-type", {
      publicationForm: true,
    }),
  ])
    assert.deepEqual(
      ids(mapSubjectRanges([claim("1922–1944")], engine, [p])),
      [],
    );
});

test("diagnostics distinguish parsing failure, unsupported scope and temporal ambiguity", () => {
  const ps = [passage("This book examines civic institutions.")];
  const mapped = mapSubjectRanges(
    [
      claim("-0030/unknown"),
      claim("1701–1800"),
      claim("1701–1800", { scopeCertainty: "uncertain" }),
    ],
    engine,
    ps,
  );
  assert.match(mapped.scopes[0]!.reason, /^Parsing failure:/u);
  assert.match(mapped.scopes[1]!.reason, /^Unsupported scope:/u);
  assert.match(mapped.scopes[2]!.reason, /^Temporal ambiguity:/u);
});

test("retained accepted-but-withheld and excluded calendar decisions yield to explicit scope, without extra candidate admission", async () => {
  const ps = [
    passage("This book covers coastal institutions from 1880 to 1960."),
  ];
  const raw = [claim("1880–1960")];
  const inventory = createInventory(
    engine,
    [
      {
        facet: "chronology",
        candidates: [
          {
            id: "chrono.19th-century",
            rank: 99,
            score: 0,
            priority: false,
            signals: [],
            lexicalBaselineAdmission: false,
          },
          {
            id: "chrono.20th-century",
            rank: 98,
            score: 0,
            priority: false,
            signals: [],
            lexicalBaselineAdmission: false,
          },
        ],
      },
    ],
    ps,
    false,
    [],
  );
  // Representative retained decision, not an invented replay of missing input.
  inventory[0]!.judgment = {
    id: "chrono.19th-century",
    score: 3,
    rationale: "Substantial historical treatment.",
    evidence: ["scope"],
  };
  inventory[0]!.validationStatus = "withheld";
  inventory[0]!.validationIssues = [
    "No verified principal calendar scope supports this bin.",
  ];
  inventory[0]!.admitted = true;
  const result = await adjudicate({
    engine,
    metadata,
    passages: ps,
    inventory,
    temporal: calendarAssessments(
      engine,
      mapSubjectRanges(raw, engine, ps).decisions,
    ),
    frames: [],
    budget: new RequestBudget({ ...proposal().settings, maxRequests: 30 }),
    cancel: new Cancellation(),
    usableChars: 30000,
    onProgress: () => {},
    infer: async (messages) =>
      candidateReply(engine, JSON.parse(messages[1]!.content)),
  });
  for (const c of inventory.filter((c) => c.dimension === "chronology")) {
    assert.equal(c.admitted, true);
    assert.equal(c.adjudicationStatus, "deterministic");
    assert.equal(c.validationStatus, "accepted");
    assert.ok(c.protectedAdmission?.evidenceRefs.includes("scope"));
  }
  assert.ok(
    result.decisions.some(
      (d) => d.termId === "chrono.19th-century" && d.status === "direct",
    ),
  );
  const deterministic = calendarAssessments(
    engine,
    mapSubjectRanges(raw, engine, ps).decisions,
  );
  const admitted = createInventory(engine, [], ps, false, deterministic);
  adaptiveAdmission(
    engine,
    admitted,
    metadata,
    ps,
    { concepts: [], queries: [] },
    { maxCandidates: 32, maxAdditional: 0, perDimension: 0 },
  );
  assert.ok(admitted.every((c) => c.admitted && c.protectedAdmission));
});
