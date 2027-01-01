/** Phase 5F.3 source preparation only. Do not execute during the active evaluation. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  DOCUMENT_CACHE_PRESETS_MIB,
  DOCUMENT_CACHE_LIMIT_KEY,
  MAX_DOCUMENT_CACHE_LIMIT_MIB,
  MIB,
  cacheCapacity,
  combinedCacheBytes,
  readDocumentCacheLimitMiB,
  saveDocumentCacheLimitMiB,
  utf8Bytes,
} from "../src/semantic/cache-management.ts";
import { documentVectors } from "../src/semantic/document-cache.ts";
import { EmbeddingClient } from "../src/semantic/client.ts";
import { semanticDefaults } from "../src/semantic/settings.ts";
import { Cancellation, type Transport } from "../src/llm/client.ts";
import {
  nativeDocumentCache,
  nativeEmbeddingCache,
  type SemanticFiles,
  type SemanticHost,
} from "../src/zotero/semantic.ts";
import { bindPane } from "../src/zotero/preferences.ts";
import { newProfile, writeProfiles } from "../src/llm/profiles.ts";
import { preferencesFixture } from "./fixtures/preferences-dom.ts";
import { engine } from "./fixtures/batch.ts";

const vectorPath = "/fixture/history-auto-tagger-document-embeddings-v1.json";
const usagePath =
  "/fixture/history-auto-tagger-document-embeddings-lru-v1.json";
const text = (name: string) =>
  `${name} ${"Historical passage evidence. ".repeat(22)}`;
function storage() {
  const data = new Map<string, { text: string; modified: number }>(),
    writes: string[] = [],
    reads: string[] = [];
  let modified = 0;
  const files: SemanticFiles = {
    exists: async (path) => data.has(path),
    readJSON: async (path) => {
      reads.push(path);
      return JSON.parse(data.get(path)!.text);
    },
    writeJSON: async (path, value) => {
      writes.push(path);
      data.set(path, { text: JSON.stringify(value), modified: ++modified });
    },
    stat: async (path) => ({
      size: utf8Bytes(data.get(path)!.text),
      lastModified: data.get(path)!.modified,
    }),
    remove: async (path) => {
      data.delete(path);
    },
  };
  return { data, writes, reads, files };
}
function model() {
  let offline = false;
  const calls: string[][] = [];
  const transport: Transport = async (_method, _url, raw) => {
    const inputs = (raw as { input: string[] }).input;
    calls.push(inputs);
    if (offline) throw Error("Offline embedding fixture");
    return {
      status: 200,
      body: {
        model: "fixture-v1",
        data: inputs.map((_, index) => ({ index, embedding: [1, 0, 0] })),
      },
    };
  };
  return {
    calls,
    client: () => new EmbeddingClient(semanticDefaults, transport),
    offline: (value = true) => {
      offline = value;
    },
  };
}

test("presets and custom limits persist while the existing 32 MiB default remains read-only", () => {
  const data = new Map<string, unknown>(),
    writes: unknown[] = [];
  const prefs = {
    get: (key: string) => data.get(key),
    set: (key: string, value: unknown) => {
      writes.push([key, value]);
      data.set(key, value);
    },
  };
  assert.equal(readDocumentCacheLimitMiB(prefs), 32);
  assert.equal(writes.length, 0);
  assert.deepEqual(
    [...DOCUMENT_CACHE_PRESETS_MIB],
    [256, 512, 1024, 2048, 4096, 8192],
  );
  for (const limit of [...DOCUMENT_CACHE_PRESETS_MIB, 12345]) {
    saveDocumentCacheLimitMiB(prefs, limit);
    assert.equal(
      readDocumentCacheLimitMiB({ get: (key) => data.get(key) }),
      limit,
    );
  }
  for (const value of [
    0,
    -1,
    1.5,
    Infinity,
    NaN,
    MAX_DOCUMENT_CACHE_LIMIT_MIB + 1,
  ])
    assert.throws(() => saveDocumentCacheLimitMiB(prefs, value));
});

test("LRU eviction retains repeatedly used inputs across independent cache instances", async () => {
  let serialized: string | undefined;
  const adapter = () => ({
    read: async () => (serialized ? JSON.parse(serialized) : undefined),
    write: async (value: unknown) => {
      serialized = JSON.stringify(value);
    },
  });
  const m = model(),
    A = text("A"),
    B = text("B"),
    C = text("C"),
    D = text("D");
  await documentVectors(m.client(), adapter(), [A, B], new Cancellation());
  const budget = utf8Bytes(serialized!);
  m.offline();
  const before = m.calls.length;
  await documentVectors(m.client(), adapter(), [A], new Cancellation(), budget);
  assert.equal(m.calls.length, before);
  m.offline(false);
  await documentVectors(m.client(), adapter(), [C], new Cancellation(), budget);
  let inputs = (
    JSON.parse(serialized!) as { entries: { input: string }[] }
  ).entries.map((e) => e.input);
  assert.ok(inputs.includes(A) && inputs.includes(C) && !inputs.includes(B));
  m.offline();
  await documentVectors(m.client(), adapter(), [A], new Cancellation(), budget);
  m.offline(false);
  await documentVectors(m.client(), adapter(), [D], new Cancellation(), budget);
  inputs = (
    JSON.parse(serialized!) as { entries: { input: string }[] }
  ).entries.map((e) => e.input);
  assert.ok(inputs.includes(A) && inputs.includes(D) && !inputs.includes(C));
  assert.ok(utf8Bytes(serialized!) <= budget);
});

test("native cache hits persist recency in a sidecar without rewriting vectors or contacting the server", async () => {
  const f = storage(),
    m = model(),
    cache = nativeDocumentCache("/fixture", f.files);
  const A = text("A"),
    B = text("B");
  const first = await documentVectors(
    m.client(),
    cache,
    [A, B],
    new Cancellation(),
  );
  const vectorWrites = f.writes.filter((path) => path === vectorPath).length;
  const main = f.data.get(vectorPath)!.text;
  m.offline();
  const before = m.calls.length;
  const hit = await documentVectors(m.client(), cache, [A], new Cancellation());
  assert.equal(m.calls.length, before);
  assert.deepEqual(hit.vectors, [first.vectors[0]]);
  assert.equal(
    f.writes.filter((path) => path === vectorPath).length,
    vectorWrites,
  );
  assert.equal(f.data.get(vectorPath)!.text, main);
  const restarted = nativeDocumentCache("/fixture", f.files);
  const restored = (await restarted.read()) as {
    entries: { input: string; lastUsed: number }[];
  };
  assert.ok(
    restored.entries.find((e) => e.input === A)!.lastUsed >
      restored.entries.find((e) => e.input === B)!.lastUsed,
  );
});

test("native LRU evicts the cold input while preserving sufficient room for management metadata", async () => {
  const f = storage(),
    m = model(),
    cache = nativeDocumentCache("/fixture", f.files);
  const A = text("A"),
    B = text("B"),
    C = text("C");
  await documentVectors(m.client(), cache, [A, B], new Cancellation());
  const budget =
    utf8Bytes(f.data.get(vectorPath)!.text) + cache.retentionOverhead!(2);
  await documentVectors(m.client(), cache, [A], new Cancellation(), budget);
  await documentVectors(
    m.client(),
    nativeDocumentCache("/fixture", f.files),
    [C],
    new Cancellation(),
    budget,
  );
  const retained = JSON.parse(f.data.get(vectorPath)!.text) as {
    entries: { input: string }[];
  };
  assert.ok(retained.entries.some((e) => e.input === A));
  assert.ok(retained.entries.some((e) => e.input === C));
  assert.ok(!retained.entries.some((e) => e.input === B));
  const stats = await cache.statistics!();
  assert.ok(stats.bytes !== null && stats.bytes <= budget);
});

test("valid legacy vectors and damaged recency metadata remain usable offline without invalidation", async () => {
  const f = storage(),
    m = model(),
    A = text("A"),
    B = text("B");
  await documentVectors(
    m.client(),
    nativeDocumentCache("/fixture", f.files),
    [A, B],
    new Cancellation(),
  );
  const old = JSON.parse(f.data.get(vectorPath)!.text) as {
    revision?: string;
    entries: { lastUsed?: number }[];
  };
  delete old.revision;
  for (const entry of old.entries) delete entry.lastUsed;
  await f.files.writeJSON(vectorPath, old, { tmpPath: vectorPath + ".tmp" });
  await f.files.writeJSON(
    usagePath,
    { version: 99, uses: "broken" },
    { tmpPath: usagePath + ".tmp" },
  );
  m.offline();
  const before = m.calls.length,
    main = f.data.get(vectorPath)!.text;
  const first = await documentVectors(
    m.client(),
    nativeDocumentCache("/fixture", f.files),
    [A],
    new Cancellation(),
  );
  assert.equal(first.metrics.status, "hit");
  assert.equal(first.metrics.reused, 1);
  assert.equal(m.calls.length, before);
  assert.equal(f.data.get(vectorPath)!.text, main);
  const second = await documentVectors(
    m.client(),
    nativeDocumentCache("/fixture", f.files),
    [A, B],
    new Cancellation(),
  );
  assert.equal(second.metrics.status, "hit");
  assert.equal(m.calls.length, before);
});

test("cache inspection reports combined exact disk usage and never changes recency", async () => {
  const f = storage(),
    m = model(),
    cache = nativeDocumentCache("/fixture", f.files);
  await documentVectors(
    m.client(),
    cache,
    [text("A"), text("B")],
    new Cancellation(),
  );
  const writes = f.writes.length,
    calls = m.calls.length;
  const docs = await cache.statistics!();
  const expected =
    utf8Bytes(f.data.get(vectorPath)!.text) +
    utf8Bytes(f.data.get(usagePath)!.text);
  assert.equal(docs.bytes, expected);
  assert.equal(docs.vectors, 2);
  assert.equal(f.writes.length, writes);
  assert.equal(m.calls.length, calls);
  const vocabulary = nativeEmbeddingCache("/fixture", f.files);
  await vocabulary.write({
    version: 1,
    key: "fixture",
    dimensions: 3,
    ids: ["t"],
    vectors: [[1, 0, 0]],
  });
  const terms = await vocabulary.statistics!();
  assert.equal(combinedCacheBytes(docs, terms), expected + terms.bytes!);
  assert.equal(cacheCapacity(128 * MIB, 256).percentage, 50);
  assert.equal(cacheCapacity(512 * MIB, 256).percentage, 200);
  assert.equal(cacheCapacity(null, 256).percentage, null);
  await cache.clear!();
  assert.ok(!f.data.has(vectorPath) && !f.data.has(usagePath));
  assert.equal((await vocabulary.statistics!()).vectors, 1);
});

test("UTF-8 byte accounting does not evict compatible vectors that fit the configured data budget", async () => {
  const m = model();
  let saved: unknown;
  const cache = {
    read: async () => saved,
    write: async (value: unknown) => {
      saved = structuredClone(value);
    },
  };
  const inputs = [
    "Überblick über historische Gesellschaften.",
    "A short compatible passage.",
  ];
  await documentVectors(m.client(), cache, inputs, new Cancellation());
  const exact = utf8Bytes(JSON.stringify(saved));
  assert.equal(
    utf8Bytes("Überblick 😀"),
    new TextEncoder().encode("Überblick 😀").length,
  );
  m.offline();
  const before = m.calls.length;
  const hit = await documentVectors(
    m.client(),
    cache,
    inputs,
    new Cancellation(),
    exact,
  );
  assert.equal(hit.metrics.status, "hit");
  assert.equal(m.calls.length, before);
  assert.equal((saved as { entries: unknown[] }).entries.length, 2);
});

test("large-cache statistics use the valid management summary instead of loading vector payloads", async () => {
  const f = storage(),
    m = model();
  await documentVectors(
    m.client(),
    nativeDocumentCache("/fixture", f.files),
    [text("A")],
    new Cancellation(),
  );
  f.reads.length = 0;
  const stats = await nativeDocumentCache("/fixture", f.files).statistics!();
  assert.equal(stats.vectors, 1);
  assert.ok(!f.reads.includes(vectorPath));
});

const markup = readFileSync(
  new URL("../plugin/content/preferences.xhtml", import.meta.url),
  "utf8",
);
function preferences() {
  const ui = preferencesFixture(markup),
    data = new Map<string, unknown>(),
    writes: [string, unknown][] = [];
  const prefs = {
    get: (key: string) => data.get(key),
    set: (key: string, value: unknown) => {
      writes.push([key, value]);
      data.set(key, value);
    },
  };
  const profile = { ...newProfile("fixture"), modelIdentifier: "classifier" };
  writeProfiles(prefs, {
    version: 1,
    activeId: profile.id,
    profiles: [profile],
  });
  writes.length = 0;
  let opens = 0,
    clears = 0,
    confirm = false;
  const host: SemanticHost = {
    Prefs: prefs,
    HistoryAutoTaggerSemantic: {
      vocabulary: async () => engine,
      cache: {
        read: async () => undefined,
        write: async () => {
          throw Error("Unexpected write");
        },
        statistics: async () => ({
          present: true,
          bytes: 10 * MIB,
          vectors: 1556,
          state: "stored",
          compatibility: "recorded",
        }),
      },
      documents: {
        read: async () => undefined,
        write: async () => {
          throw Error("Unexpected write");
        },
        clear: async () => {
          clears++;
        },
        statistics: async () => ({
          present: true,
          bytes: 512 * MIB,
          vectors: 42,
          state: "stored",
          compatibility: "recorded",
        }),
      },
      openStorageLocation: async () => {
        opens++;
      },
    },
  };
  bindPane(ui.root, host, { alert: () => {}, confirm: () => confirm });
  return {
    ...ui,
    data,
    writes,
    prefs,
    setConfirm: (value: boolean) => {
      confirm = value;
    },
    counts: () => ({ opens, clears }),
    settle: () => new Promise((resolve) => setTimeout(resolve, 0)),
  };
}

test("preferences preserve the default until an edit and autosave presets/custom capacity", async () => {
  const f = preferences();
  await f.settle();
  assert.equal(f.get("history-semantic-cache-preset").value, "current");
  assert.equal(readDocumentCacheLimitMiB(f.prefs), 32);
  assert.equal(f.writes.length, 0);
  for (const value of DOCUMENT_CACHE_PRESETS_MIB)
    assert.ok(markup.includes(`value="${value}"`));
  f.get("history-semantic-cache-preset").value = "8192";
  await f.get("history-semantic-cache-preset").emit("change");
  assert.equal(f.get("history-semantic-cache-limit").value, "8192");
  assert.equal(f.writes.length, 1);
  assert.deepEqual(f.writes, [[DOCUMENT_CACHE_LIMIT_KEY, 8192]]);
  assert.equal(
    readDocumentCacheLimitMiB({ get: (key) => f.data.get(key) }),
    8192,
  );
  f.get("history-semantic-cache-preset").value = "custom";
  await f.get("history-semantic-cache-preset").emit("change");
  assert.equal(
    f.get("history-semantic-custom-cache-limit").hasAttribute("hidden"),
    false,
  );
  f.get("history-semantic-cache-limit").value = "12345";
  await f.get("history-semantic-cache-limit").emit("change");
  assert.equal(readDocumentCacheLimitMiB(f.prefs), 12345);
});

test("capacity, total storage and opening the cache folder are local, explicit operations", async () => {
  const f = preferences();
  await f.settle();
  assert.ok(
    f.get("history-semantic-document-capacity").textContent.includes("1600.0%"),
  );
  assert.ok(
    f
      .get("history-semantic-document-cache")
      .textContent.includes("42 saved vectors"),
  );
  assert.ok(
    f.get("history-semantic-cache-total").textContent.includes("522.0 MiB"),
  );
  assert.deepEqual(f.counts(), { opens: 0, clears: 0 });
  await f.command("history-semantic-refresh-cache");
  assert.equal(f.writes.length, 0);
  await f.command("history-semantic-open-cache-folder");
  assert.deepEqual(f.counts(), { opens: 1, clears: 0 });
});

test("lowering capacity autosaves the preference without immediately evicting vectors", async () => {
  const f = preferences();
  await f.settle();
  f.data.set(DOCUMENT_CACHE_LIMIT_KEY, 8192);
  f.get("history-semantic-cache-preset").value = "256";
  await f.get("history-semantic-cache-preset").emit("change");

  assert.equal(readDocumentCacheLimitMiB(f.prefs), 256);
  assert.deepEqual(f.counts(), { opens: 0, clears: 0 });
  assert.equal(f.get("history-semantic-cache-limit").value, "256");
});

test("raising capacity preserves every compatible vector when new input still fits", async () => {
  const m = model();
  let saved: unknown;
  let limit = 16384;
  const cache = {
    read: async () => (saved ? structuredClone(saved) : undefined),
    write: async (value: unknown) => {
      saved = structuredClone(value);
    },
    limitBytes: () => limit,
  };
  const A = text("A"),
    B = text("B"),
    C = text("C");
  await documentVectors(m.client(), cache, [A, B], new Cancellation());
  const prior = structuredClone(saved) as {
    key: string;
    compatibility: unknown;
    entries: { input: string; vector: number[] }[];
  };
  limit = 8192 * MIB;
  const before = m.calls.length;
  await documentVectors(m.client(), cache, [C], new Cancellation());
  const updated = saved as typeof prior;
  assert.equal(updated.entries.length, 3);
  assert.equal(updated.key, prior.key);
  assert.deepEqual(updated.compatibility, prior.compatibility);
  for (const entry of prior.entries)
    assert.deepEqual(
      updated.entries.find((value) => value.input === entry.input)?.vector,
      entry.vector,
    );
  assert.ok(
    m.calls
      .slice(before)
      .flat()
      .every((input) => input !== A && input !== B),
  );
});

test("native cache readers reuse stable files and observe replacements", async () => {
  const { files, reads } = storage();
  const vocabulary = nativeEmbeddingCache("/fixture", files);
  const documents = nativeDocumentCache("/fixture", files);
  const vocabularyPath =
    "/fixture/history-auto-tagger-vocabulary-embeddings-v1.json";
  await files.writeJSON(vocabularyPath, { value: "old" }, { tmpPath: "" });
  await files.writeJSON(
    vectorPath,
    { entries: [{ input: "old" }] },
    { tmpPath: "" },
  );

  assert.deepEqual(await vocabulary.read(), { value: "old" });
  const original = await documents.read();
  assert.deepEqual(await documents.read(), original);
  assert.deepEqual(await vocabulary.read(), { value: "old" });
  assert.deepEqual(reads, [vocabularyPath, vectorPath]);

  await files.writeJSON(vocabularyPath, { value: "new" }, { tmpPath: "" });
  await files.writeJSON(
    vectorPath,
    { entries: [{ input: "new" }] },
    { tmpPath: "" },
  );
  assert.deepEqual(await vocabulary.read(), { value: "new" });
  assert.notDeepEqual(await documents.read(), original);
  await vocabulary.clear!();
  await documents.clear!();
  assert.equal(await vocabulary.read(), undefined);
  assert.equal(await documents.read(), undefined);
});
