import assert from "node:assert/strict";
import { test } from "node:test";
import {
  parseTemporalExpression,
  parseTemporalClaim,
} from "../src/classification/temporal-scope.ts";
import { mapSubjectRanges } from "../src/classification/chronology.ts";
import { corroborateCity } from "../src/classification/identity.ts";
import type { Passage } from "../src/classification/evidence.ts";
import { engine, metadata, proposal } from "./fixtures/batch.ts";
import { Phase4Commands, type Phase4Host } from "../src/zotero/phase4.ts";
import type { DocumentExtraction } from "../src/document/extraction.ts";
import { TagManager, type TagAPI } from "../src/application/operations.ts";
import { nativeTagJournal } from "../src/zotero/tag-journal.ts";
import { metadataFingerprint } from "../src/history/records.ts";
import type { Batch } from "../src/batch.ts";
import type { ManagerJob } from "../src/zotero/classification-manager.ts";
const passage = (text: string, id = "scope"): Passage => ({
  id,
  kind: "body",
  text,
  location: id,
  researchScope: true,
});
const claim = (range: string, extra: Record<string, unknown> = {}) => ({
  range,
  role: "principal",
  certainty: "confident",
  scopeCertainty: "confident",
  basis: "literal",
  continuity: "continuous",
  evidence: ["scope"],
  ...extra,
});
for (const range of [
  "fifteenth to nineteenth centuries",
  "fifteenth century to late nineteenth century",
  "1400s–1800s",
  "1400s–1800s (fifteenth century through the half millennium before the twentieth century)",
])
  test(`conventional century labels normalize: ${range}`, () => {
    const p = parseTemporalExpression(range)!;
    assert.deepEqual(p.centuries, [15, 16, 17, 18, 19]);
    const mapped = mapSubjectRanges([claim(range)], engine, [
      passage(
        "This book covers transformations in the fifteenth through nineteenth centuries.",
      ),
    ]);
    assert.deepEqual(
      mapped.decisions.map((d) => d.termId),
      [
        "chrono.15th-century",
        "chrono.16th-century",
        "chrono.17th-century",
        "chrono.18th-century",
        "chrono.19th-century",
      ],
    );
    assert.equal(mapped.scopes[0]!.granularity, "century");
  });
test("qualified century bounds support coarse labels without precise mid/late years", () => {
  const range = "mid-eighteenth century to end of the nineteenth century";
  const p = parseTemporalExpression(range)!;
  assert.deepEqual(p.centuries, [18, 19]);
  assert.equal(p.qualifiedBoundaries, true);
  const mapped = mapSubjectRanges(
    [claim(range, { precision: "approximate" })],
    engine,
    [
      passage(
        "This book covers the middle of the eighteenth century to end of the nineteenth century.",
      ),
    ],
  );
  assert.deepEqual(
    mapped.decisions.map((d) => d.termId),
    ["chrono.18th-century", "chrono.19th-century"],
  );
  assert.match(mapped.scopes[0]!.reason, /without precise endpoint years/);
});
test("structured century and era values are preferred but contradictions remain invalid", () => {
  const calendar = {
    startCentury: 9,
    endCentury: 12,
    era: "CE",
    startBoundary: "mid",
    endBoundary: "late",
  };
  const mapped = mapSubjectRanges(
    [claim("machine-described historical scope", { calendar })],
    engine,
    [passage("This book covers the ninth through twelfth centuries.")],
  );
  assert.deepEqual(
    mapped.decisions.map((d) => d.termId),
    [
      "chrono.9th-century",
      "chrono.10th-century",
      "chrono.11th-century",
      "chrono.12th-century",
    ],
  );
  assert.equal(
    parseTemporalClaim({ ...claim("sixteenth century"), calendar }),
    undefined,
  );
  assert.equal(
    parseTemporalClaim({
      ...claim("unknown"),
      calendar: { ...calendar, startCentury: "9" },
    }),
    undefined,
  );
  assert.equal(
    parseTemporalClaim({
      ...claim("unknown"),
      calendar: { ...calendar, era: "unknown" },
    }),
    undefined,
  );
});
test("the retained fourteen-reference scope shape is valid; unoffered references and oversized claims are not", () => {
  const ps = Array.from({ length: 14 }, (_, i) =>
    passage(
      "This book covers transformations in the fifteenth through nineteenth centuries.",
      `p${i}`,
    ),
  );
  const mapped = mapSubjectRanges(
    [
      claim("fifteenth to nineteenth centuries", {
        evidence: ps.map((p) => p.id),
      }),
    ],
    engine,
    ps,
  );
  assert.equal(mapped.decisions.length, 5);
  assert.equal(
    mapSubjectRanges(
      [claim("fifteenth to nineteenth centuries", { evidence: ["unoffered"] })],
      engine,
      ps,
    ).decisions.length,
    0,
  );
  assert.equal(
    mapSubjectRanges(
      [
        claim("fifteenth to nineteenth centuries", {
          evidence: Array.from({ length: 33 }, (_, i) => `p${i}`),
        }),
      ],
      engine,
      ps,
    ).decisions.length,
    0,
  );
});
test("ambiguity, incidental dates, unsupported scope and disjoint intervals do not expand", () => {
  for (const range of [
    "fifteenth century to late nineteenth/twentieth century",
    "early 1933",
    "mid 1750",
  ])
    assert.equal(parseTemporalExpression(range), undefined);
  for (const extra of [
    { role: "incidental" },
    { scopeCertainty: "uncertain" },
    { continuity: "discontinuous" },
  ])
    assert.equal(
      mapSubjectRanges(
        [claim("fifteenth to nineteenth centuries", extra)],
        engine,
        [
          passage(
            "This book covers the fifteenth through nineteenth centuries.",
          ),
        ],
      ).decisions.length,
      0,
    );
  assert.equal(
    mapSubjectRanges([claim("fifteenth to nineteenth centuries")], engine, [
      passage("Published in 2020, citing scholarship from 1960–1990."),
    ]).decisions.length,
    0,
  );
});
test("city kind qualifiers are not required in prose, but an empire alone is not a city", () => {
  assert.equal(
    corroborateCity(
      engine,
      "geo.rome-city",
      ["scope"],
      [
        passage(
          "This study examines city streets and palaces in Rome, including urban administration and residents.",
        ),
      ],
    )?.valid,
    true,
  );
  for (const text of [
    "This study examines Roman imperial administration.",
    "Rome ruled an empire whose provinces had temples and palaces.",
    "This study examines the Roman Empire and its politics.",
  ])
    assert.equal(
      corroborateCity(engine, "geo.rome-city", ["scope"], [passage(text)])
        ?.valid,
      false,
    );
  assert.equal(
    corroborateCity(
      engine,
      "geo.rome-city",
      ["scope"],
      [{ ...passage("The city of Rome."), publicationForm: true }],
    )?.valid,
    false,
  );
});

async function bulkFixture() {
  let tags = [{ tag: "manual reading note", type: 0 }],
    revision = 0,
    saves = 0;
  const files = new Map<string, unknown>();
  let failSave = false,
    confirm = true,
    failSnapshot = false;
  const api: TagAPI = {
    libraries: () => [{ id: 1, name: "Synthetic", type: "user" }],
    publications: async () => [metadata.publication],
    transaction: async (action) => action(),
    snapshot: async (pub) => {
      if (failSnapshot) throw Error("Read-only publication");
      return {
        publication: pub,
        tags: structuredClone(tags),
        source: metadataFingerprint(metadata),
        stamp: String(revision),
        category: "publication",
      };
    },
    setTags: async (_pub, value) => {
      tags = structuredClone(value);
      revision++;
      saves++;
    },
  };
  const manager = new TagManager(
    api,
    nativeTagJournal("/synthetic", {
      exists: async (p) => files.has(p),
      readJSON: async (p) => structuredClone(files.get(p)),
      writeJSON: async (p, value) => {
        files.set(p, structuredClone(value));
      },
    }),
  );
  const batch: Batch = {
    version: 1,
    id: "bulk-test",
    timestamp: new Date().toISOString(),
    pluginVersion: "test",
    finished: true,
    elapsedMs: 0,
    rejected: [],
    entries: [
      {
        ...metadata.publication,
        status: "Completed",
        applied: 0,
        metadata,
        proposal: proposal(),
        history: { metadataFingerprint: metadataFingerprint(metadata) },
      },
    ],
  };
  let durable = structuredClone(batch);
  const item = {
    ...metadata.publication,
    itemTypeID: 1,
    isRegularItem: () => true,
    getDisplayTitle: () => metadata.title,
    getField: (field: string) =>
      ({
        title: metadata.title,
        abstractNote: metadata.abstract,
        date: metadata.publicationDate,
        language: metadata.language,
      })[field] ?? "",
    getCreatorsJSON: () => [
      { creatorType: "author", name: "Synthetic Author" },
    ],
    getTags: () => tags,
  };
  const host = {
    Prefs: { get: () => undefined },
    ItemTypes: { getName: () => "book" },
    Items: { get: () => item, getByLibraryAndKey: () => item },
    HistoryAutoTaggerVocabularies: {
      catalog: { active: () => engine, resolve: () => engine },
    },
    HistoryAutoTaggerTags: manager,
    HistoryAutoTaggerBatches: {
      load: async () => structuredClone(durable),
      save: async (value: Batch) => {
        if (failSave) throw Error("Disk failure");
        durable = structuredClone(value);
      },
      export: async () => {
        throw Error("No export expected");
      },
    },
  } as unknown as Phase4Host;
  const commands = new Phase4Commands(
    host,
    { alert: () => {}, confirm: () => confirm },
    { inspectSources: async () => [] } as unknown as DocumentExtraction,
  );
  commands.configureReview("chrome://synthetic/");
  const job = await (
    commands as unknown as {
      prepareManagerJob(
        parent: Window,
        batch: Batch,
        engine: typeof import("./fixtures/batch.ts").engine,
      ): Promise<ManagerJob>;
    }
  ).prepareManagerJob({} as Window, batch, engine);
  return {
    job,
    commands,
    manager,
    batch,
    tags: () => tags,
    saves: () => saves,
    failSave: () => {
      failSave = true;
    },
    failSnapshot: () => {
      failSnapshot = true;
    },
    decline: () => {
      confirm = false;
    },
    durable: () => durable,
  };
}
test("one action saves acceptance, additively applies, prevents duplicate application, undoes and reapplies with no inference", async () => {
  const f = await bulkFixture();
  const progress: string[] = [];
  await f.job.actions.acceptAllApply!((text) => progress.push(text));
  assert.ok(f.durable().entries[0]!.review!.acceptedTermIds.length);
  assert.ok(f.tags().some((t) => t.tag === "Bavaria"));
  assert.ok(f.tags().some((t) => t.tag === "manual reading note"));
  assert.equal(progress.at(-1), "Tags Applied");
  assert.ok(progress.some((p) => p.includes("Tag application:")));
  const writes = f.saves(),
    operations = (await f.manager.journal.list()).length;
  await f.job.actions.acceptAllApply!(() => {});
  assert.equal(f.saves(), writes);
  assert.equal((await f.manager.journal.list()).length, operations);
  await f.job.actions.undoAllApply!(() => {});
  assert.deepEqual(f.tags(), [{ tag: "manual reading note", type: 0 }]);
  await f.job.actions.acceptAllApply!(() => {});
  assert.ok(f.tags().some((t) => t.tag === "Bavaria"));
});
test("bulk application preserves confirmation, durable-save and eligibility barriers", async () => {
  for (const mode of ["decline", "disk", "readonly", "processing"] as const) {
    const f = await bulkFixture();
    if (mode === "decline") f.decline();
    if (mode === "disk") f.failSave();
    if (mode === "readonly") f.failSnapshot();
    if (mode === "processing") f.batch.finished = false;
    try {
      await f.job.actions.acceptAllApply!(() => {});
    } catch (error) {
      assert.ok(mode !== "decline", String(error));
    }
    assert.equal(f.saves(), 0);
    assert.deepEqual(f.tags(), [{ tag: "manual reading note", type: 0 }]);
    assert.equal(f.commands.busy, false);
  }
});

test("positive city adjudication recovers cited contextual identity while retaining empire-only withholding", async () => {
  const { adjudicate, createInventory } = await import(
    "../src/classification/adjudication.ts"
  );
  const { RequestBudget, Cancellation } = await import("../src/llm/client.ts");
  const { candidateReply } = await import("./fixtures/adjudication.ts");
  for (const [text, accepted] of [
    [
      "This book examines the city streets and palace administration in Rome, with sustained investigation of urban buildings and residents.",
      true,
    ],
    [
      "This book examines Rome as an empire whose distant provinces contained temples, buildings and palaces governed by imperial officials.",
      false,
    ],
  ] as const) {
    const passages = [
      passage(text),
      passage("Roma appears in the vocabulary identity inventory.", "alias"),
    ];
    const inventory = createInventory(
      engine,
      [
        {
          facet: "geography",
          candidates: [
            {
              id: "geo.rome-city",
              rank: 1,
              score: 1,
              priority: true,
              lexicalBaselineAdmission: true,
              identityEvidenceRefs: ["alias"],
              signals: [],
            },
          ],
        },
      ],
      passages,
      false,
      [],
    );
    const result = await adjudicate({
      engine,
      metadata,
      inventory,
      passages,
      temporal: [],
      frames: [],
      cancel: new Cancellation(),
      budget: new RequestBudget({ ...proposal().settings, maxRequests: 30 }),
      usableChars: 30000,
      onProgress: () => {},
      infer: async (messages) =>
        candidateReply(
          engine,
          JSON.parse(messages[1]!.content),
          ["geo.rome-city"],
          "scope",
        ),
    });
    assert.equal(
      result.decisions.some(
        (d) => d.termId === "geo.rome-city" && d.status === "direct",
      ),
      accepted,
    );
    assert.equal(
      inventory.find((c) => c.id === "geo.rome-city")!.judgment?.score,
      3,
    );
  }
});

test("structured temporal output retains the established flat backend contract for non-century scope", async () => {
  const { subjectRangeSchema } = await import(
    "../src/classification/responses.ts"
  );
  const schema = subjectRangeSchema(["scope"]);
  assert.ok(!/"(?:anyOf|oneOf|if|then)"/u.test(JSON.stringify(schema)));
  const calendar = {
    startCentury: 0,
    endCentury: 0,
    era: "not_applicable",
    startBoundary: "whole",
    endBoundary: "whole",
  };
  assert.equal(
    parseTemporalClaim(claim("1933–1945", { calendar }))!.precision,
    "year",
  );
  assert.equal(
    parseTemporalClaim(
      claim("1933–1945", { calendar: { ...calendar, endCentury: 3 } }),
    ),
    undefined,
  );
});

test("failed retained results are excluded from the whole-batch additive operation", async () => {
  const f = await bulkFixture();
  const failed = {
    ...f.batch.entries[0]!,
    id: 2,
    key: "FAILED",
    status: "Failed" as const,
  };
  f.batch.entries.push(failed);
  f.durable().entries.push(structuredClone(failed));
  await f.job.actions.acceptAllApply!(() => {});
  const operations = await f.manager.journal.list();
  assert.equal(operations[0]!.targets.length, 1);
  assert.equal(operations[0]!.targets[0]!.key, metadata.publication.key);
  assert.deepEqual(f.job.actions.bulkApplicationKeys!(), [
    `${metadata.publication.libraryID}:${metadata.publication.key}`,
  ]);
});
