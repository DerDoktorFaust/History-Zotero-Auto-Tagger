import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { VocabularyCatalog } from "../src/vocabulary/catalog.ts";
import { VocabularyEngine } from "../src/vocabulary/engine.ts";
import { contentFingerprint } from "../src/vocabulary/fingerprint.ts";
import { vocabularyService } from "../src/zotero/vocabulary-storage.ts";
import { bindVocabularyPreferences } from "../src/zotero/vocabulary-preferences.ts";
import { preferencesFixture } from "./fixtures/preferences-dom.ts";
import {
  nativeEmbeddingCache,
  vocabularyQueryPartition,
  type SemanticHost,
} from "../src/zotero/semantic.ts";
import {
  historyConfiguration,
  recordEntryContext,
} from "../src/zotero/history-context.ts";
import { compactProposal, compactBatch } from "../src/history/records.ts";
import { classifyPublication } from "../src/classification/pipeline.ts";
import { recognizePublicationTypes } from "../src/classification/publication-types.ts";
import { makePassages } from "../src/classification/evidence.ts";
import { mapSubjectRanges } from "../src/classification/chronology.ts";
import { newProfile, writeProfiles } from "../src/llm/profiles.ts";
import { LocalModelClient, Cancellation } from "../src/llm/client.ts";
import { SemanticService } from "../src/semantic/service.ts";
import { EmbeddingClient } from "../src/semantic/client.ts";
import { semanticDefaults } from "../src/semantic/settings.ts";
import { engine as builtin, metadata, proposal } from "./fixtures/batch.ts";
import { candidateReply } from "./fixtures/adjudication.ts";
import { BatchQueue, type Batch } from "../src/batch.ts";
import type { CandidateRecord } from "../src/classification/adjudication.ts";
const builtinSource = readFileSync(
  new URL("../vocabulary/scholarly-vocabulary.json", import.meta.url),
  "utf8",
);
const custom = (
  name = "Local Classification",
  version: string | undefined | null = "1",
) => ({
  schema_version: "1.1.0",
  ...(version ? { vocabulary_version: version } : {}),
  name,
  created: "2026-12-27",
  description: "Synthetic compatible classification vocabulary.",
  status: "custom",
  classification_rules: ["Classify only independently substantive scope."],
  facets: [
    {
      id: "subject",
      name: "Subjects",
      definition: "Objects of investigation.",
      assignment_rule: "Use for substantive independent coverage.",
    },
  ],
  term_count: 2,
  terms: [
    {
      id: "topic.citizenship",
      label: "Local Citizenship",
      facet: "subject",
      definition: "Citizenship as the subject of historical inquiry.",
      scope_note: "Use for independently substantive coverage.",
      aliases: ["Lokales Bürgerrecht"],
      broader: ["topic.rights"],
      implies: ["topic.rights"],
      related: [],
      authority_refs: [],
    },
    {
      id: "topic.rights",
      label: "Local Rights",
      facet: "subject",
      definition: "Rights in local historical communities.",
      scope_note: "Use for independently substantive coverage.",
      aliases: [],
      broader: [],
      implies: [],
      related: [],
      authority_refs: [],
    },
  ],
  contextual_search_expressions: [],
});
function storage() {
  let value: unknown,
    fail = false;
  return {
    read: async () => structuredClone(value),
    write: async (next: unknown) => {
      if (fail) throw new Error("Fixture write failure");
      value = structuredClone(next);
    },
    fail: (next: boolean) => {
      fail = next;
    },
  };
}
async function catalog() {
  const saved = storage();
  const c = new VocabularyCatalog(builtinSource, saved);
  await c.initialize();
  return { c, saved };
}
const emptyDocument = {
  source: "metadata-only" as const,
  sections: [],
  extractionMs: 0,
  warnings: [],
  incomplete: true,
};
async function classify(engine: VocabularyEngine) {
  const m = {
    ...metadata,
    title: "Local Citizenship",
    abstract:
      "This study examines Local Citizenship as an independently substantive historical subject.",
  };
  const settings = {
    ...proposal().settings,
    contextTokens: 32768,
    generationTokens: 4000,
    maxRequests: 8,
  };
  const client = new LocalModelClient(settings, async (_method, _url, raw) => {
    const payload = JSON.parse(
      (raw as { messages: { content: string }[] }).messages[1]!.content,
    );
    const reply = payload.expectedIds
      ? candidateReply(engine, payload, ["topic.citizenship"], "M-abstract-1")
      : {
          concepts: [
            {
              facet: "subject",
              concept: "Local Citizenship",
              uncertain: false,
              evidence: ["M-abstract-1"],
            },
          ],
          queries: [],
          subjectRanges: [],
        };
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
  return classifyPublication(
    engine,
    m,
    emptyDocument,
    client,
    new Cancellation(),
    () => {},
    Date.now(),
    { diagnostics: true },
  );
}
test("content fingerprints match SHA-256 and ignore object-key order/JSON whitespace", () => {
  const expected = createHash("sha256")
    .update(JSON.stringify({ a: "é😀", b: 1 }))
    .digest("hex");
  assert.equal(contentFingerprint({ b: 1, a: "é😀" }), expected);
  assert.equal(
    contentFingerprint(custom()),
    contentFingerprint(JSON.parse(JSON.stringify(custom(), null, 2))),
  );
});
test("default content is unchanged, import retains multiple choices without activation and selection persists across restart", async () => {
  const { c, saved } = await catalog();
  assert.equal(c.active().identity.fingerprint, builtin.identity.fingerprint);
  const a = await c.import(JSON.stringify(custom())),
    b = await c.import(JSON.stringify(custom("Second classification", "2")));
  assert.equal(c.active().identity.id, "builtin-history");
  assert.equal(c.list().length, 3);
  await c.select(a);
  const restarted = new VocabularyCatalog(builtinSource, saved);
  await restarted.initialize();
  assert.equal(restarted.active().identity.id, a);
  assert.equal(restarted.active().vocabulary.term_count, 2);
  await restarted.select(b);
  await restarted.restore();
  assert.equal(
    restarted.active().identity.fingerprint,
    builtin.identity.fingerprint,
  );
  assert.equal(restarted.list().length, 3);
});
test("optional vocabulary version displays unversioned and canonical import duplicates do not accumulate", async () => {
  const { c } = await catalog();
  const data = custom("Unversioned", null);
  const a = await c.import(JSON.stringify(data));
  const b = await c.import(JSON.stringify(data, null, 2));
  assert.equal(a, b);
  assert.equal(c.list().length, 2);
  assert.equal(c.list()[1]!.version, "unversioned");
});
test("schema, required fields, IDs, aliases, references and cycles fail before replacing the active vocabulary", async () => {
  const { c } = await catalog();
  const id = await c.import(JSON.stringify(custom()));
  await c.select(id);
  const mutations = [
    (v: ReturnType<typeof custom>) => {
      v.schema_version = "99";
    },
    (v: ReturnType<typeof custom>) => {
      v.terms[1]!.id = v.terms[0]!.id;
    },
    (v: ReturnType<typeof custom>) => {
      v.terms[0]!.id = "invalid ID";
    },
    (v: ReturnType<typeof custom>) => {
      v.terms[0]!.definition = "";
    },
    (v: ReturnType<typeof custom>) => {
      v.terms[0]!.broader = ["topic.missing"];
    },
    (v: ReturnType<typeof custom>) => {
      v.terms[1]!.broader = ["topic.citizenship"];
    },
    (v: ReturnType<typeof custom>) => {
      v.terms[0]!.broader = [];
    },
    (v: ReturnType<typeof custom>) => {
      v.terms[1]!.aliases = ["LOCAL CITIZENSHIP"];
    },
    (v: ReturnType<typeof custom>) => {
      v.term_count = 99;
    },
    (v: ReturnType<typeof custom>) => {
      v.facets[0]!.id = "arbitrary-ontology";
    },
  ];
  for (const mutate of mutations) {
    const v = custom();
    mutate(v);
    await assert.rejects(c.import(JSON.stringify(v)), /Invalid vocabulary/);
    assert.equal(c.active().identity.id, id);
  }
  await assert.rejects(
    c.import('{"schema_version":"1.1.0","schema_version":"1.1.0"}'),
    /duplicate JSON/,
  );
  await assert.rejects(
    c.import(JSON.stringify({ ...custom(), apiToken: "not-vocabulary-data" })),
    /unsupported root field/,
  );
  await assert.rejects(c.import("{"), /JSON/);
  assert.equal(c.active().identity.id, id);
});
test("storage/selection failure preserves the active snapshot", async () => {
  const { c, saved } = await catalog();
  const a = await c.import(JSON.stringify(custom()));
  await c.select(a);
  const b = await c.import(JSON.stringify(custom("Second")));
  saved.fail(true);
  await assert.rejects(c.select(b), /write failure/);
  assert.equal(c.active().identity.id, a);
  await assert.rejects(
    c.import(JSON.stringify(custom("Third"))),
    /write failure/,
  );
  assert.equal(c.list().length, 3);
  saved.fail(false);
  await assert.rejects(c.select("unknown"), /retained/);
  assert.equal(c.active().identity.id, a);
});
test("removal affects only the selection list, restores default when needed and keeps historical definition snapshots", async () => {
  const { c, saved } = await catalog();
  const source = JSON.stringify(custom());
  const id = await c.import(source);
  await c.select(id);
  const snapshot = c.active();
  await c.remove(id);
  assert.equal(c.active().identity.id, "builtin-history");
  assert.equal(c.list().length, 1);
  assert.equal(
    c.resolve(snapshot.identity.fingerprint)!.get("topic.citizenship")!.label,
    "Local Citizenship",
  );
  const reopened = new VocabularyCatalog(builtinSource, saved);
  await reopened.initialize();
  assert.ok(reopened.resolve(snapshot.identity.fingerprint));
  assert.equal(reopened.list().length, 1);
  await assert.rejects(reopened.select(id), /retained/);
  await assert.rejects(reopened.remove("builtin-history"), /cannot be removed/);
  assert.equal(await reopened.import(source), id);
  assert.equal(reopened.list().length, 2);
});
test("schema-compatible subsets classify only active IDs, retain implications, and report unsupported capabilities", async () => {
  const { c } = await catalog();
  const id = await c.import(JSON.stringify(custom()));
  await c.select(id);
  const p = await classify(c.active());
  assert.deepEqual([...p.result.assignedTermIds].sort(), [
    "topic.citizenship",
    "topic.rights",
  ]);
  assert.ok(p.result.dimensions?.every((d) => d.id === "subject"));
  assert.equal(p.chronology?.status, "unsupported");
  assert.ok(p.warnings.some((s) => s.includes("calendar mapping unavailable")));
  assert.ok(!p.result.assignedTermIds.includes("genre.book"));
});
test("compatible specialized form meaning resolves renamed IDs, conflicting meanings do not enable deterministic assignment", async () => {
  const data = custom();
  data.facets = [
    structuredClone(builtin.vocabulary.facets.find((f) => f.id === "genre")!),
  ];
  data.terms = [
    { ...structuredClone(builtin.get("genre.book")!), id: "format.volume" },
  ] as typeof data.terms;
  data.term_count = 1;
  const { c } = await catalog();
  const id = await c.import(JSON.stringify(data));
  await c.select(id);
  assert.equal(c.active().specializedId("genre.book"), "format.volume");
  const ps = makePassages(metadata, emptyDocument),
    inventory: CandidateRecord[] = [];
  recognizePublicationTypes(c.active(), inventory, metadata, ps);
  assert.equal(
    inventory.find((v) => v.id === "format.volume")?.adjudicationStatus,
    "deterministic",
  );
  data.terms[0]!.id = "genre.book";
  data.terms[0]!.definition =
    "A different intellectual subject, not bibliographic form.";
  const other = await c.import(JSON.stringify(data));
  await c.select(other);
  const conflicting: CandidateRecord[] = [];
  recognizePublicationTypes(c.active(), conflicting, metadata, ps);
  assert.equal(conflicting.length, 0);
});
test("partial released-shape calendars with renamed IDs map only available bins", async () => {
  const data = custom();
  data.facets = [
    structuredClone(
      builtin.vocabulary.facets.find((f) => f.id === "chronology")!,
    ),
  ];
  data.terms = [
    {
      ...structuredClone(builtin.get("chrono.1st-century")!),
      id: "time.early-ce",
    },
  ] as typeof data.terms;
  data.term_count = 1;
  const { c } = await catalog();
  const id = await c.import(JSON.stringify(data));
  await c.select(id);
  const r = mapSubjectRanges(
    [{ range: "44 CE", role: "principal", evidence: ["title"] }],
    c.active(),
    [
      {
        id: "title",
        text: "Citizenship in 44 CE",
        kind: "title",
        location: "Title",
      },
    ],
  );
  assert.deepEqual(
    r.decisions.map((d) => d.termId),
    ["time.early-ce"],
  );
  const unsupported = JSON.parse(JSON.stringify(data));
  unsupported.terms[0].historical_dates.start.year = 1;
  unsupported.terms[0].historical_dates.end.year = 100;
  await assert.rejects(
    c.import(JSON.stringify(unsupported)),
    /calendar-bin shape/,
  );
});
test("history and developer diagnostics preserve identity/version/fingerprint and skip fingerprints detect same-version changes", async () => {
  const { c } = await catalog();
  const a = await c.import(JSON.stringify(custom()));
  await c.select(a);
  const values = new Map<string, unknown>();
  const prefs = {
    get: (k: string) => values.get(k),
    set: (k: string, v: unknown) => {
      values.set(k, v);
    },
  };
  writeProfiles(prefs, {
    version: 1,
    activeId: "fixture",
    profiles: [{ ...newProfile("fixture"), modelIdentifier: "fixture-model" }],
  });
  const host = {
    Prefs: prefs,
    HistoryAutoTaggerVocabularies: {
      catalog: c,
      importFile: async () => undefined,
      exportFile: async () => {},
    },
  };
  const before = historyConfiguration(host);
  const p = await classify(c.active());
  const compact = compactProposal(p);
  assert.deepEqual(compact.result.vocabularyIdentity, c.active().identity);
  assert.deepEqual(compact.vocabulary?.identity, c.active().identity);
  assert.deepEqual(
    (p.diagnostics?.source as { vocabulary: { identity: unknown } }).vocabulary
      .identity,
    c.active().identity,
  );
  const entry = {
    id: 1,
    libraryID: 1,
    key: "SYNTH001",
    title: "Local Citizenship",
    status: "Completed" as const,
    applied: 0,
    metadata,
    proposal: p,
  };
  recordEntryContext(entry, host, c.active(), {
    id: 1,
    libraryID: 1,
    key: "SYNTH001",
  });
  const batch: Batch = {
    version: 1,
    id: "history",
    pluginVersion: "test",
    timestamp: "2026",
    elapsedMs: 0,
    finished: true,
    entries: [entry],
    rejected: [],
  };
  assert.equal(
    compactBatch(batch).entries[0]?.history?.vocabulary?.fingerprint,
    c.active().identity.fingerprint,
  );
  const changed = custom();
  changed.terms[0]!.definition += " Revised scope.";
  const b = await c.import(JSON.stringify(changed));
  await c.select(b);
  assert.notEqual(historyConfiguration(host), before);
  await c.select(a);
  assert.equal(historyConfiguration(host), before);
});
test("vocabulary cache partitions preserve document vectors and previously cached vocabularies across offline switches", async () => {
  const { c } = await catalog();
  const a = await c.import(JSON.stringify(custom()));
  await c.select(a);
  const first = c.active();
  const secondData = custom("Other");
  secondData.terms[0]!.definition += " A different scope.";
  const b = await c.import(JSON.stringify(secondData));
  const values = new Map<string, unknown>();
  const files = {
    exists: async (p: string) => values.has(p),
    readJSON: async (p: string) => structuredClone(values.get(p)),
    writeJSON: async (p: string, v: unknown) => {
      values.set(p, structuredClone(v));
    },
  };
  const cacheFor = (e: VocabularyEngine) =>
    nativeEmbeddingCache("/fixture", files, vocabularyQueryPartition(e));
  let documents: unknown,
    offline = false;
  const calls: string[] = [];
  const doc = {
    read: async () => documents,
    write: async (v: unknown) => {
      documents = v;
    },
  };
  const ps = [
    {
      id: "title",
      location: "Title",
      kind: "title" as const,
      text: "Local Citizenship",
    },
  ];
  const run = (e: VocabularyEngine) =>
    new SemanticService(
      new EmbeddingClient(
        { ...semanticDefaults, enabled: true },
        async (_m, _u, raw) => {
          if (offline) throw new Error("Offline");
          const inputs = (raw as { input: string[] }).input;
          calls.push(...inputs);
          return {
            status: 200,
            body: {
              model: "fixture-model",
              data: inputs.map((text, index) => ({
                index,
                embedding: [text.length + 1, 1, 2],
              })),
            },
          };
        },
      ),
      cacheFor(e),
      doc,
    ).prepare(e, ps, new Cancellation());
  assert.equal((await run(first)).diagnostics.status, "success");
  const firstSaved = await cacheFor(first).read();
  const count = calls.length;
  await c.select(b);
  assert.equal(calls.length, count);
  calls.length = 0;
  const next = await run(c.active());
  assert.equal(next.diagnostics.status, "success");
  assert.equal(next.diagnostics.documentCache?.embedded, 0);
  assert.ok(!calls.includes(ps[0]!.text));
  assert.deepEqual(await cacheFor(first).read(), firstSaved);
  await c.select(a);
  offline = true;
  assert.equal((await run(c.active())).diagnostics.requests, 0);
  const metadataOnly = custom("Renamed only", "2");
  const renamed = new VocabularyEngine(JSON.stringify(metadataOnly), {
    custom: true,
    reference: builtin,
  });
  assert.equal(
    vocabularyQueryPartition(renamed),
    vocabularyQueryPartition(first),
  );
});
test("import/export IO copies chosen JSON without deleting or rewriting original files", async () => {
  const source = JSON.stringify(custom()),
    values = new Map<string, unknown>([["/input/custom.json", source]]);
  const writes: string[] = [];
  const files = {
    exists: async (p: string) => values.has(p),
    readJSON: async (p: string) => structuredClone(values.get(p)),
    writeJSON: async (p: string, v: unknown) => {
      values.set(p, structuredClone(v));
      writes.push(p);
    },
    readUTF8: async (p: string) => values.get(p) as string,
    writeUTF8: async (p: string, s: string) => {
      values.set(p, s);
      writes.push(p);
    },
    stat: async () => ({ size: source.length }),
  };
  const service = await vocabularyService(
    builtinSource,
    "/fixture",
    files,
    async (_parent, save) =>
      save ? "/export/copy.json" : "/input/custom.json",
  );
  const id = (await service.importFile(null))!;
  await service.exportFile(id, null);
  await service.catalog.remove(id);
  assert.equal(values.get("/input/custom.json"), source);
  assert.equal(values.get("/export/copy.json"), source);
  assert.ok(
    writes.every(
      (p) =>
        p === "/fixture/history-auto-tagger-vocabularies-v1.json" ||
        p === "/export/copy.json",
    ),
  );
});
test("preferences report vocabulary details and require explicit activation without network/cache writes", async () => {
  const { c } = await catalog();
  const ui = preferencesFixture(
    readFileSync(
      new URL("../plugin/content/preferences.xhtml", import.meta.url),
      "utf8",
    ),
  );
  let cacheWrites = 0;
  const host: SemanticHost = {
    Prefs: { get: () => undefined },
    HistoryAutoTaggerVocabularies: {
      catalog: c,
      importFile: async () => c.import(JSON.stringify(custom())),
      exportFile: async () => {},
    },
    HistoryAutoTaggerSemantic: {
      cache: {
        read: async () => undefined,
        write: async () => {
          cacheWrites++;
        },
      },
      vocabulary: async () => c.active(),
    },
  };
  bindVocabularyPreferences(ui.root, host);
  await ui.command("history-vocabulary-import");
  assert.equal(c.active().identity.id, "builtin-history");
  assert.ok(
    ui
      .get("history-vocabulary-info")
      .textContent.includes("Local Classification"),
  );
  await ui.command("history-vocabulary-use");
  assert.notEqual(c.active().identity.id, "builtin-history");
  await ui.command("history-vocabulary-remove");
  assert.equal(c.active().identity.id, "builtin-history");
  assert.equal(cacheWrites, 0);
});
test("running batches keep their immutable engine even after switching/removing that import", async () => {
  const { c } = await catalog();
  const a = await c.import(JSON.stringify(custom()));
  await c.select(a);
  const snapshot = c.active();
  const b = await c.import(JSON.stringify(custom("Other")));
  const batch: Batch = {
    version: 1,
    id: "snapshot",
    pluginVersion: "test",
    timestamp: "2026",
    elapsedMs: 0,
    finished: false,
    rejected: [],
    entries: [1, 2].map((id) => ({
      id,
      libraryID: 1,
      key: `ITEM${id}`,
      title: "Local Citizenship",
      status: "Queued",
      applied: 0,
    })),
  };
  const queue = new BatchQueue(
    batch,
    async () => {},
    () => {},
  );
  await queue.execute(async (entry) => {
    if (entry.id === 1) {
      await c.select(b);
      await c.remove(a);
    }
    entry.proposal = await classify(snapshot);
  });
  assert.ok(
    batch.entries.every(
      (e) =>
        e.proposal?.result.vocabularyIdentity?.fingerprint ===
        snapshot.identity.fingerprint,
    ),
  );
  assert.notEqual(
    c.active().identity.fingerprint,
    snapshot.identity.fingerprint,
  );
  assert.ok(c.resolve(snapshot.identity.fingerprint));
});
test("oversized imports are rejected without changing the active vocabulary", async () => {
  const { c } = await catalog();
  const fingerprint = c.active().identity.fingerprint;
  await assert.rejects(c.import(" ".repeat(8 * 1024 * 1024 + 1)), /8 MiB/);
  assert.equal(c.active().identity.fingerprint, fingerprint);
});
test("built-in updates retain old definitions and do not confuse imported selection identities", async () => {
  const { c, saved } = await catalog();
  const oldFingerprint = c.builtin.identity.fingerprint;
  const next = JSON.parse(builtinSource);
  next.name = "Updated built-in fixture";
  next.vocabulary_version = "next";
  const id = await c.import(JSON.stringify(next));
  await c.select(id);
  const updated = new VocabularyCatalog(JSON.stringify(next), saved);
  await updated.initialize();
  assert.equal(updated.active().identity.id, id);
  assert.equal(updated.list()[1]!.id, id);
  assert.ok(updated.resolve(oldFingerprint));
  await updated.restore();
  assert.equal(updated.active().identity.id, "builtin-history");
});
test("imported geographic vocabularies keep explicit implications and intentional browsing links", async () => {
  const { c } = await catalog();
  const fixture = custom();
  const [city, region] = fixture.terms;
  const data = {
    ...fixture,
    facets: [{ ...fixture.facets[0], id: "geography" }],
    term_count: 3,
    terms: [
      {
        ...city,
        id: "local.port",
        label: "Local Port",
        facet: "geography",
        aliases: [],
        broader: ["local.coast", "local.polity"],
        implies: ["local.coast"],
      },
      ...[
        ["local.coast", "Local Coast"],
        ["local.polity", "Local Polity"],
      ].map(([id, label]) => ({ ...region, id, label, facet: "geography" })),
    ],
  };
  const id = await c.import(JSON.stringify(data));
  await c.select(id);
  const engine = c.active();
  const result = engine.evaluate({
    publication: metadata.publication,
    decisions: [
      {
        termId: "local.port",
        status: "direct",
        rationale: "The port is the object of study.",
        evidence: ["Title"],
      },
      {
        termId: "local.coast",
        status: "uncertain",
        rejectionScope: "direct_only",
        rationale: "Independent coast-wide scope is uncertain.",
        evidence: [],
      },
    ],
  });
  assert.deepEqual(result.assignedTermIds, ["local.coast", "local.port"]);
  assert.deepEqual(result.terms[0]!.inferencePaths, [
    ["local.port", "local.coast"],
  ]);
  assert.deepEqual(result.conflicts, []);
  assert.deepEqual(engine.get("local.port")!.broader, data.terms[0]!.broader);
  assert.equal(engine.identity.version, fixture.vocabulary_version);
});
test("model output for an ID absent from the active vocabulary is excluded", async () => {
  const { c } = await catalog();
  const id = await c.import(JSON.stringify(custom()));
  await c.select(id);
  const engine = c.active(),
    settings = {
      ...proposal().settings,
      contextTokens: 32768,
      generationTokens: 4000,
      maxRequests: 5,
    };
  const client = new LocalModelClient(settings, async (_m, _u, raw) => {
    const payload = JSON.parse(
      (raw as { messages: { content: string }[] }).messages[1]!.content,
    );
    const response = payload.expectedIds
      ? {
          ...candidateReply(
            engine,
            payload,
            ["topic.citizenship"],
            "M-title-1",
          ),
          decisions: [
            ...candidateReply(
              engine,
              payload,
              ["topic.citizenship"],
              "M-title-1",
            ).decisions,
            {
              id: "genre.book",
              score: 3,
              evidence: ["M-title-1"],
              rationale: "Unapproved model addition",
            },
          ],
        }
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
  const p = await classifyPublication(
    engine,
    { ...metadata, title: "Local Citizenship" },
    emptyDocument,
    client,
    new Cancellation(),
  );
  assert.ok(!p.result.assignedTermIds.includes("genre.book"));
  assert.ok(p.invalidIds.includes("genre.book"));
});
