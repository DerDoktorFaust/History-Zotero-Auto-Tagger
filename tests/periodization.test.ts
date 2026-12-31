import assert from "node:assert/strict";
import { test } from "node:test";
import { classifyPublication } from "../src/classification/pipeline.ts";
import {
  mapTitlePeriods,
  periodCandidates,
} from "../src/classification/periodization.ts";
import { mapTitleChronology } from "../src/classification/chronology.ts";
import { mapTitleGeography } from "../src/classification/title-geography.ts";
import { validateDecisions } from "../src/classification/responses.ts";
import type { Passage } from "../src/classification/evidence.ts";
import { Cancellation, LocalModelClient } from "../src/llm/client.ts";
import { VocabularyEngine } from "../src/vocabulary/engine.ts";
import { engine, metadata, proposal } from "./fixtures/batch.ts";
import {
  candidateReply,
  type AdjudicationPayload,
} from "./fixtures/adjudication.ts";

const title = (text: string): Passage => ({
  id: "M-title-1",
  kind: "title",
  text,
  location: "Bibliographic title",
});
const chosen = (text: string, vocabulary = engine) =>
  mapTitlePeriods(vocabulary, [title(text)]).map((d) => d.termId);
const bothe =
  "Die Natur des Krieges: Militärisches Wissen und Umwelt im 17. und 18. Jahrhundert";

test("historical settings in English and German titles establish periods without collapsing other facets", () => {
  for (const [text, expected] of [
    ["Everyday Life in the Third Reich", "nazi-period"],
    ["Everyday Life in the Third Reich between 1933 and 1945", "nazi-period"],
    ["Alltag im Dritten Reich", "nazi-period"],
    ["Political Culture in the Weimar Republic", "weimar-republic"],
    ["Politische Kultur in der Weimarer Republik", "weimar-republic"],
    ["Environmental History during the Cold War", "cold-war-era"],
    ["Umweltgeschichte während des Kalten Krieges", "cold-war-era"],
    ["Warfare in Early Modern Europe", "early-modern-period"],
    ["Militärisches Wissen in der Frühen Neuzeit", "early-modern-period"],
    ["Social History of the DDR", "german-democratic-republic-period"],
    ["Sozialgeschichte der DDR", "german-democratic-republic-period"],
    ["Urban Life in Late Antiquity", "late-antiquity"],
    ["Religious Practice in the Confessional Age", "confessional-age"],
  ])
    assert.deepEqual(chosen(text!), [`period.${expected}`], text);
  for (const text of [
    "The Cold War",
    "Environmental History of the Cold War",
    "The DDR and the Iron Curtain",
    "Memory of the Third Reich in the Federal Republic",
    "The Legacy of the Weimar Republic",
    "Political Culture in the Weimar Republic, 1950–1960",
    "Comparing the Weimar Republic and the Third Reich",
    "Die Rezeption der Antike in der Frühen Neuzeit",
    "Readings in “Everyday Life in the Third Reich”",
    "France and Germany, 1919–1939",
    bothe,
  ])
    assert.deepEqual(chosen(text), [], text);
});

test("period inheritance stays in-facet and only follows approved interpretive frames", () => {
  const titles = [
    [
      "Religion in the Confessional Age",
      ["period.confessional-age", "period.early-modern-period"],
    ],
    [
      "Politics in the Ancien Régime",
      ["period.ancien-regime", "period.early-modern-period"],
    ],
    [
      "Social History of the DDR",
      [
        "period.divided-germany",
        "period.german-democratic-republic-period",
        "period.postwar-germany",
      ],
    ],
    ["Urban Life in Late Antiquity", ["period.late-antiquity"]],
    ["Culture in the Renaissance", ["period.renaissance"]],
  ] as const;
  for (const [text, expected] of titles) {
    const p = title(text);
    const result = engine.evaluate({
      publication: metadata.publication,
      decisions: mapTitlePeriods(engine, [p]),
    });
    assert.deepEqual(result.assignedTermIds, expected);
  }
  for (const term of engine.facet("period")) {
    const found = engine.evaluate({
      publication: metadata.publication,
      decisions: [
        {
          termId: term.id,
          status: "direct",
          rationale: "Audit",
          evidence: ["Title"],
        },
      ],
    });
    assert.ok(
      found.assignedTermIds.every((id) => engine.get(id)?.facet === "period"),
      term.id,
    );
    assert.ok(
      term.implies.every((id) => term.broader.includes(id)),
      term.id,
    );
  }
});

test("verified chronology nominates a broad period without assigning it or selecting overlapping regimes", () => {
  for (const [text, expected] of [
    [bothe, ["period.early-modern-period"]],
    ["Warfare in France, 1600–1790", ["period.early-modern-period"]],
    ["Warfare in Japan, 1600–1790", []],
    ["Public Life in Germany, 1919–1939", []],
    ["Memory of the seventeenth century", []],
  ] as const) {
    const p = title(text);
    const chronology = mapTitleChronology(engine, text, [p]);
    const geography = mapTitleGeography(engine, [p]);
    const hints = periodCandidates(
      engine,
      metadata.publication,
      chronology.scopes,
      geography,
      [p],
    );
    assert.deepEqual(
      hints.map((hint) => hint.id),
      expected,
      text,
    );
    assert.deepEqual(chosen(text), [], text);
  }
});

test("source models do not establish a period, while independent evidence of ancient societies can", () => {
  const assess = (abstract: string) =>
    validateDecisions(
      {
        decisions: [
          {
            id: "period.antiquity",
            status: "supported",
            rationale: "A proposed historical setting.",
            evidence: ["A"],
          },
        ],
        missing: [],
        queries: [],
      },
      engine,
      new Set(["period.antiquity"]),
      [{ id: "A", kind: "abstract", location: "Abstract", text: abstract }],
    );
  assert.equal(
    assess(
      "Ancient military texts were used as models for seventeenth-century writers.",
    ).decisions[0]?.status,
    "uncertain",
  );
  assert.equal(
    assess(
      "This study reconstructs the labor and agricultural institutions of ancient Mediterranean communities.",
    ).decisions[0]?.status,
    "direct",
  );
});

test("custom period labels and implications use only the active vocabulary", () => {
  const vocabulary = engine.vocabulary;
  const root = engine.get("period.early-modern-period")!;
  const parent = {
    ...root,
    id: "local.reform-centuries",
    label: "Reform Centuries",
    aliases: [],
    geographical_scope: [],
  };
  const child = {
    ...engine.get("period.confessional-age")!,
    id: "local.guild-era",
    label: "Guild Era",
    aliases: ["Guild Age"],
    broader: [parent.id],
    implies: [parent.id],
    geographical_scope: [],
  };
  const custom = new VocabularyEngine(
    JSON.stringify({
      ...vocabulary,
      facets: vocabulary.facets.filter((f) => f.id === "period"),
      terms: [parent, child],
      term_count: 2,
      contextual_search_expressions: [],
    }),
    { custom: true },
  );
  assert.deepEqual(chosen("Markets in the Guild Age", custom), [child.id]);
  assert.deepEqual(chosen("Markets in the Third Reich", custom), []);
  assert.deepEqual(
    custom.evaluate({
      publication: metadata.publication,
      decisions: mapTitlePeriods(custom, [title("Markets in the Guild Age")]),
    }).assignedTermIds,
    [child.id, parent.id],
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

test("Bothe replay offers Early Modern and withholds Antiquity when the only citation concerns textual models", async () => {
  const m = {
    ...metadata,
    title: bothe,
    publication: { ...metadata.publication, title: bothe },
    abstract:
      "This book investigates the development of European military knowledge between 1650 and 1780 and the relationships between strategic thought, terrain, military administration, and the environment.",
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
        ? candidateReply(engine, payload, [
            "period.early-modern-period",
            "period.antiquity",
          ])
        : {
            concepts: [
              { facet: "period", concept: "Antiquity", uncertain: false },
            ],
            queries: [],
          };
    if ("decisions" in output) {
      for (const d of output.decisions)
        if (d.id === "period.antiquity")
          d.evidence = [
            payload.evidence.find((p) => p.text.includes("used as models"))
              ?.ref ?? "",
          ].filter(Boolean);
    }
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
    {
      ...document,
      source: "pdf",
      incomplete: false,
      sections: [
        {
          id: "P1",
          kind: "body",
          location: "Page 1",
          text: "Ancient military texts from Antiquity were used as models for military writers in seventeenth-century Europe. The literary models supplied references for their own tactical arguments.",
        },
      ],
    },
    client,
    new Cancellation(),
    undefined,
    undefined,
    { diagnostics: true },
  );
  assert.ok(offered.has("period.early-modern-period"));
  assert.ok(offered.has("period.antiquity"));
  assert.ok(p.result.assignedTermIds.includes("period.early-modern-period"));
  assert.ok(!p.result.assignedTermIds.includes("period.antiquity"));
  const early = p.compactDiagnostics!.candidates.find(
    (c) => c.id === "period.early-modern-period",
  );
  assert.equal(early?.assignmentSource, "direct");
  assert.match(
    JSON.stringify(early?.protectedAdmission),
    /Verified principal chronology/u,
  );
  assert.ok(
    p.adjudication?.inventory
      .find((c) => c.id === "period.antiquity")
      ?.validationIssues.some((issue) =>
        issue.includes("beyond citations, source models"),
      ),
  );
  assert.deepEqual(
    p.result.assignedTermIds.filter((id) => id.startsWith("chrono.")),
    ["chrono.17th-century", "chrono.18th-century"],
  );
});

test("failed inference preserves independently established title period, geography and chronology", async () => {
  const text = "Social History of the DDR, 1960–1970";
  const m = {
    ...metadata,
    title: text,
    publication: { ...metadata.publication, title: text },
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
  );
  assert.ok(
    p.result.assignedTermIds.includes("geo.german-democratic-republic-state"),
  );
  assert.ok(p.result.assignedTermIds.includes("chrono.1960s"));
  const report = p.compactDiagnostics!;
  const root = report.candidates.find(
    (c) => c.id === "period.german-democratic-republic-period",
  );
  assert.equal(root?.assignmentSource, "deterministic");
  assert.equal(root?.offered, 0);
  assert.match(String(root?.deterministic), /title-derived periodization/u);
  assert.deepEqual(
    report.assignments.find((a) => a.id === "period.postwar-germany")
      ?.inferencePaths,
    [
      [
        "period.german-democratic-republic-period",
        "period.divided-germany",
        "period.postwar-germany",
      ],
    ],
  );
});

test("content adjudication can add a second period without re-evaluating the verified title period", async () => {
  const text = "Everyday Life in the Third Reich";
  const m = {
    ...metadata,
    title: text,
    publication: { ...metadata.publication, title: text },
    abstract:
      "This study examines everyday life under National Socialism and separately investigates welfare policy and municipal administration in the Weimar Republic, using an independent set of records from 1924 to 1930.",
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
        ? candidateReply(engine, payload, ["period.weimar-republic"])
        : {
            concepts: [
              {
                facet: "period",
                concept: "Weimar Republic",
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
  assert.ok(offered.has("period.weimar-republic"));
  assert.ok(!offered.has("period.nazi-period"));
  const assignments = p.compactDiagnostics!.assignments;
  assert.equal(
    assignments.find((a) => a.id === "period.nazi-period")?.source,
    "deterministic",
  );
  assert.equal(
    assignments.find((a) => a.id === "period.weimar-republic")?.source,
    "direct",
  );
  assert.ok(p.result.assignedTermIds.includes("geo.germany"));
  assert.ok(p.result.assignedTermIds.includes("chrono.1930s"));
});
