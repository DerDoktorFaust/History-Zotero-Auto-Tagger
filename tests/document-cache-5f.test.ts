import { utf8Bytes } from "../src/semantic/cache-management.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { EmbeddingClient } from "../src/semantic/client.ts";
import {
  documentVectors,
  DOCUMENT_COMPATIBILITY_INPUT,
} from "../src/semantic/document-cache.ts";
import { semanticDefaults } from "../src/semantic/settings.ts";
import { Cancellation, type Transport } from "../src/llm/client.ts";
import { nativeDocumentCache } from "../src/zotero/semantic.ts";

function fixture() {
  let saved: unknown;
  const calls: string[][] = [];
  let changed = false;
  const transport: Transport = async (_m, _u, body) => {
    const inputs = (body as { input: string[] }).input;
    calls.push(inputs);
    return {
      status: 200,
      body: {
        model: "model-v1",
        data: inputs.map((text, index) => ({
          index,
          embedding: changed ? [0, 1, 0] : [text.length + 1, 1, 2],
        })),
      },
    };
  };
  return {
    cache: {
      read: async () => structuredClone(saved),
      write: async (v: unknown) => {
        saved = structuredClone(v);
      },
    },
    client: (model = semanticDefaults.modelIdentifier) =>
      new EmbeddingClient(
        { ...semanticDefaults, modelIdentifier: model },
        transport,
      ),
    calls,
    corrupt: () => {
      saved = { version: 1, key: "broken" };
    },
    change: () => {
      changed = true;
    },
  };
}
test("passage embeddings persist across clients and reuse all unchanged passages without network requests", async () => {
  const f = fixture(),
    inputs = Array.from({ length: 40 }, (_, i) => "Passage " + i);
  const a = await documentVectors(
    f.client(),
    f.cache,
    inputs,
    new Cancellation(),
  );
  const b = await documentVectors(
    f.client(),
    f.cache,
    inputs,
    new Cancellation(),
  );
  assert.deepEqual(a.vectors, b.vectors);
  assert.equal(b.metrics.status, "hit");
  assert.equal(b.metrics.reused, 40);
  assert.equal(b.metrics.embedded, 0);
  assert.equal(b.metrics.requestsAvoided, 2);
  const c = await documentVectors(
    f.client(),
    f.cache,
    [...inputs, "New passage"],
    new Cancellation(),
  );
  assert.equal(c.metrics.status, "partial");
  assert.equal(c.metrics.embedded, 1);
});
test("configuration and live server fingerprint changes invalidate vectors", async () => {
  const f = fixture();
  await documentVectors(f.client(), f.cache, ["A", "BB"], new Cancellation());
  const b = await documentVectors(
    f.client("new-model"),
    f.cache,
    ["A", "BB"],
    new Cancellation(),
  );
  assert.equal(b.metrics.status, "miss");
  assert.ok(b.metrics.reason);
  f.change();
  const c = await documentVectors(
    f.client("new-model"),
    f.cache,
    ["A", "BB", "New input requiring a live check"],
    new Cancellation(),
  );
  assert.equal(c.metrics.status, "miss");
  assert.ok(c.metrics.reason?.includes("fingerprint"));
});
test("corruption recovers and failed responses cannot enter cache", async () => {
  const f = fixture();
  f.corrupt();
  const result = await documentVectors(
    f.client(),
    f.cache,
    ["A"],
    new Cancellation(),
  );
  assert.ok(result.metrics.reason);
  let written = false;
  const client = new EmbeddingClient(semanticDefaults, async () => ({
    status: 200,
    body: { data: [] },
  }));
  await assert.rejects(
    documentVectors(
      client,
      {
        read: async () => undefined,
        write: async () => {
          written = true;
        },
      },
      ["A"],
      new Cancellation(),
    ),
  );
  assert.equal(written, false);
});
test("bounded profile-local storage can be independently cleared", async () => {
  const values = new Map<string, unknown>();
  const files = {
    exists: async (p: string) => values.has(p),
    readJSON: async (p: string) => values.get(p),
    writeJSON: async (p: string, v: unknown) => {
      values.set(p, v);
    },
  };
  const a = nativeDocumentCache("/a", files),
    b = nativeDocumentCache("/b", files),
    f = fixture();
  await documentVectors(
    f.client(),
    a,
    Array.from({ length: 10 }, (_, i) => "Text " + i),
    new Cancellation(),
    1200,
  );
  assert.ok(utf8Bytes(JSON.stringify(await a.read())) <= 1200);
  assert.equal(await b.read(), undefined);
  await a.write(null);
  assert.equal(await a.read(), null);
});

test("unchanged semantic classification inputs require no publication or query re-embedding after persistence", async () => {
  const { SemanticService } = await import("../src/semantic/service.ts");
  const { memoryCache } = await import("../src/semantic/cache.ts");
  const { makePassages } = await import("../src/classification/evidence.ts");
  const { metadata, document } = await import("./fixtures/multidimensional.ts");
  const { engine } = await import("./fixtures/batch.ts");
  const f = fixture(),
    vocabulary = memoryCache();
  const data = new Map<string, unknown>();
  const files = {
    exists: async (path: string) => data.has(path),
    readJSON: async (path: string) => structuredClone(data.get(path)),
    writeJSON: async (path: string, value: unknown) => {
      data.set(path, structuredClone(value));
    },
  };
  const passages = makePassages(metadata, document);
  const first = await new SemanticService(
    f.client(),
    vocabulary,
    nativeDocumentCache("/test", files),
  ).prepare(engine, passages, new Cancellation());
  assert.equal(first.diagnostics.status, "success");
  const requests = f.calls.length;
  // Recreate both client and persistent-cache adapter, as a subsequent run does.
  const repeated = await new SemanticService(
    f.client(),
    vocabulary,
    nativeDocumentCache("/test", files),
  ).prepare(engine, passages, new Cancellation());
  assert.deepEqual(f.calls.slice(requests), []);
  assert.equal(repeated.diagnostics.cache, "hit");
  assert.equal(repeated.diagnostics.documentCache?.status, "hit");
  assert.equal(repeated.diagnostics.documentCache?.embedded, 0);
  assert.equal(repeated.diagnostics.documentCache?.compatibilityRequests, 0);
  assert.equal(
    repeated.diagnostics.documentCache?.reused,
    passages.filter((p) => ["title", "abstract", "body"].includes(p.kind))
      .length,
  );
  assert.deepEqual(repeated.matches, first.matches);
  const beforeChange = f.calls.length;
  const changed = await new SemanticService(
    f.client(),
    vocabulary,
    nativeDocumentCache("/test", files),
  ).prepare(
    engine,
    makePassages(
      { ...metadata, title: "A different historical investigation" },
      document,
    ),
    new Cancellation(),
  );
  assert.equal(changed.diagnostics.status, "success");
  assert.equal(changed.diagnostics.documentCache?.status, "partial");
  assert.deepEqual(f.calls.slice(beforeChange), [
    [DOCUMENT_COMPATIBILITY_INPUT],
    ["A different historical investigation"],
  ]);
});

test("legacy passage anchors migrate once while preserving all valid cached inputs", async () => {
  const f = fixture();
  await documentVectors(
    f.client(),
    f.cache,
    ["Old title", "Old abstract"],
    new Cancellation(),
  );
  const saved = (await f.cache.read()) as { compatibility?: unknown };
  delete saved.compatibility;
  await f.cache.write(saved);
  const before = f.calls.length;
  await documentVectors(
    f.client(),
    f.cache,
    ["Old title", "Old abstract"],
    new Cancellation(),
  );
  assert.deepEqual(f.calls.slice(before), [
    ["Old title"],
    [DOCUMENT_COMPATIBILITY_INPUT],
  ]);
  const migrated = f.calls.length;
  const hit = await documentVectors(
    f.client(),
    f.cache,
    ["Old title", "Old abstract"],
    new Cancellation(),
  );
  assert.deepEqual(f.calls.slice(migrated), []);
  assert.equal(hit.metrics.reused, 2);
  assert.equal(hit.metrics.embedded, 0);
});

test("backend and embedding preprocessing changes invalidate exact-input vectors", async () => {
  for (const overrides of [
    { apiBaseURL: "http://127.0.0.1:5555/v1" },
    { instructionMode: "plain" as const },
    { queryInstruction: "Changed embedding instruction" },
  ]) {
    const f = fixture();
    await documentVectors(
      f.client(),
      f.cache,
      ["Same title"],
      new Cancellation(),
    );
    const client = new EmbeddingClient(
      { ...semanticDefaults, ...overrides },
      async (_method, _url, body) => ({
        status: 200,
        body: {
          model: "model-v1",
          data: (body as { input: string[] }).input.map((_, index) => ({
            index,
            embedding: [1, 2, 3],
          })),
        },
      }),
    );
    const result = await documentVectors(
      client,
      f.cache,
      ["Same title"],
      new Cancellation(),
    );
    assert.equal(result.metrics.status, "miss");
    assert.equal(result.metrics.reused, 0);
    assert.equal(result.metrics.embedded, 1);
    assert.ok(result.metrics.reason);
  }
});
