import assert from "node:assert/strict";
import { test } from "node:test";
import {
  mkdtemp,
  readFile,
  writeFile,
  rename,
  access,
  rm,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EmbeddingClient } from "../src/semantic/client.ts";
import { SemanticService } from "../src/semantic/service.ts";
import { DOCUMENT_COMPATIBILITY_INPUT } from "../src/semantic/document-cache.ts";
import {
  semanticDefaults,
  type SemanticSettings,
} from "../src/semantic/settings.ts";
import {
  nativeDocumentCache,
  nativeEmbeddingCache,
  nativeSemanticRetrieval,
} from "../src/zotero/semantic.ts";
import { Cancellation, type Transport } from "../src/llm/client.ts";
import { makePassages } from "../src/classification/evidence.ts";
import { VocabularyEngine } from "../src/vocabulary/engine.ts";
import { metadata, document } from "./fixtures/multidimensional.ts";
import { engine } from "./fixtures/batch.ts";

const passages = makePassages(metadata, document);
async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), "autotagger-offline-cache-"));
  let offline = false,
    changed = false;
  const calls: { method: string; url: string; inputs: string[] }[] = [];
  const transport: Transport = async (method, url, raw) => {
    const inputs = (raw as { input?: string[] } | null)?.input ?? [];
    calls.push({ method, url, inputs });
    if (offline) throw new Error("Embedding server offline or model unloaded");
    assert.equal(method, "POST");
    assert.ok(url.endsWith("/embeddings"));
    return {
      status: 200,
      body: {
        model: "fixture-response-model-v1",
        data: inputs.map((text, index) => ({
          index,
          embedding: changed ? [0, 1, 0] : [text.length + 1, 1, 2],
        })),
      },
    };
  };
  const files = {
    exists: async (path: string) => {
      try {
        await access(path);
        return true;
      } catch {
        return false;
      }
    },
    readJSON: async (path: string): Promise<unknown> =>
      JSON.parse(await readFile(path, "utf8")),
    writeJSON: async (
      path: string,
      value: unknown,
      options: { tmpPath: string },
    ) => {
      await writeFile(options.tmpPath, JSON.stringify(value));
      await rename(options.tmpPath, path);
    },
  };
  const config = { ...semanticDefaults, enabled: true };
  const caches = () => ({
    vocabulary: nativeEmbeddingCache(dir, files),
    documents: nativeDocumentCache(dir, files),
  });
  const run = (
    settings: SemanticSettings = config,
    source = passages,
    vocabularyEngine = engine,
  ) => {
    const saved = caches();
    return new SemanticService(
      new EmbeddingClient(settings, transport),
      saved.vocabulary,
      saved.documents,
    ).prepare(vocabularyEngine, source, new Cancellation());
  };
  return {
    dir,
    files,
    config,
    calls,
    caches,
    run,
    setOffline: (value = true) => {
      offline = value;
    },
    changeModel: () => {
      changed = true;
    },
    cleanup: () => rm(dir, { recursive: true, force: true }),
  };
}

test("complete locally valid cache hits remain semantic with an offline/unloaded embedding server and zero network calls", async () => {
  const f = await fixture();
  try {
    const first = await f.run();
    assert.equal(first.diagnostics.status, "success");
    assert.ok(first.matches.size > 0);
    f.setOffline();
    const before = f.calls.length;
    const hit = await f.run();
    assert.equal(
      f.calls.length,
      before,
      "No embeddings, probes, health or model-discovery calls are permitted",
    );
    assert.equal(hit.diagnostics.status, "success");
    assert.equal(hit.diagnostics.cache, "hit");
    assert.equal(hit.diagnostics.requests, 0);
    assert.equal(hit.diagnostics.inputs, 0);
    assert.equal(hit.diagnostics.documentCache?.compatibilityRequests, 0);
    assert.deepEqual(hit.matches, first.matches);
  } finally {
    await f.cleanup();
  }
});

test("serialized caches survive a simulated Zotero restart with fresh services, clients, adapters and vocabulary", async () => {
  const f = await fixture();
  try {
    const first = await f.run();
    const vocabulary = (await f.caches().vocabulary.read()) as {
      compatibility?: unknown;
    };
    const documents = (await f.caches().documents.read()) as {
      compatibility?: unknown;
    };
    assert.deepEqual(vocabulary.compatibility, documents.compatibility);
    assert.ok(vocabulary.compatibility);
    const source = await readFile(
      new URL("../vocabulary/scholarly-vocabulary.json", import.meta.url),
      "utf8",
    );
    f.setOffline();
    const before = f.calls.length;
    const restarted = await f.run(
      { ...f.config },
      JSON.parse(JSON.stringify(passages)),
      new VocabularyEngine(source),
    );
    assert.equal(restarted.diagnostics.status, "success");
    assert.equal(f.calls.length, before);
    assert.deepEqual(restarted.matches, first.matches);
  } finally {
    await f.cleanup();
  }
});

test("partial document misses check the live fingerprint before embedding only changed input", async () => {
  const f = await fixture();
  try {
    await f.run();
    const before = f.calls.length;
    const updated = makePassages(
      { ...metadata, title: "Changed historical title" },
      document,
    );
    const result = await f.run(f.config, updated);
    assert.equal(result.diagnostics.status, "success");
    assert.deepEqual(
      f.calls.slice(before).map((c) => c.inputs),
      [[DOCUMENT_COMPATIBILITY_INPUT], ["Changed historical title"]],
    );
    assert.equal(result.diagnostics.documentCache?.status, "partial");
    assert.equal(result.diagnostics.documentCache?.embedded, 1);
    f.setOffline();
    const completed = f.calls.length;
    assert.equal(
      (await f.run(f.config, updated)).diagnostics.status,
      "success",
    );
    assert.equal(f.calls.length, completed);
  } finally {
    await f.cleanup();
  }
});

test("changed embedding configuration cannot reuse stale vectors offline", async () => {
  const f = await fixture();
  try {
    await f.run();
    f.setOffline();
    for (const changed of [
      { modelIdentifier: "other-model" },
      { apiBaseURL: "http://127.0.0.1:5555/v1" },
      { instructionMode: "plain" as const },
      { queryInstruction: "New preprocessing instruction" },
    ]) {
      const before = f.calls.length;
      const result = await f.run({ ...f.config, ...changed });
      assert.equal(result.diagnostics.status, "fallback");
      assert.ok(result.diagnostics.enabled);
      assert.equal(result.matches.size, 0);
      assert.ok(f.calls.length > before);
      assert.match(
        result.diagnostics.error!,
        /Required embeddings or compatible local cache metadata are missing/,
      );
    }
    const before = f.calls.length;
    assert.equal((await f.run()).diagnostics.status, "success");
    assert.equal(
      f.calls.length,
      before,
      "Failed attempts must preserve the original valid caches",
    );
  } finally {
    await f.cleanup();
  }
});

test("missing document or vocabulary vectors offline produce an explicit graceful fallback", async () => {
  const f = await fixture();
  try {
    await f.run();
    f.setOffline();
    const changed = makePassages(
      { ...metadata, title: "Uncached title" },
      document,
    );
    assert.equal(
      (await f.run(f.config, changed)).diagnostics.status,
      "fallback",
    );
    await rm(join(f.dir, "history-auto-tagger-vocabulary-embeddings-v1.json"));
    const before = f.calls.length;
    const missingVocabulary = await f.run();
    assert.equal(missingVocabulary.diagnostics.status, "fallback");
    assert.ok(missingVocabulary.diagnostics.enabled);
    assert.ok(f.calls.length > before);
    assert.match(missingVocabulary.diagnostics.error!, /Required embeddings/);
  } finally {
    await f.cleanup();
  }
});

test("missing or invalid persisted compatibility metadata requires live verification before future offline reuse", async () => {
  for (const cacheName of ["documents", "vocabulary"] as const) {
    const f = await fixture();
    try {
      await f.run();
      const cache = f.caches()[cacheName];
      const raw = (await cache.read()) as {
        compatibility?: { input: string; vector: number[] };
      };
      if (cacheName === "documents") delete raw.compatibility;
      else raw.compatibility!.vector = [0, 1, 0];
      const path = join(
        f.dir,
        cacheName === "documents"
          ? "history-auto-tagger-document-embeddings-v1.json"
          : "history-auto-tagger-vocabulary-embeddings-v1.json",
      );
      await f.files.writeJSON(path, raw, { tmpPath: path + ".tmp" });
      f.setOffline();
      const before = f.calls.length;
      assert.equal((await f.run()).diagnostics.status, "fallback");
      assert.ok(f.calls.length > before);
      f.setOffline(false);
      assert.equal((await f.run()).diagnostics.status, "success");
      f.setOffline();
      const repaired = f.calls.length;
      assert.equal((await f.run()).diagnostics.status, "success");
      assert.equal(f.calls.length, repaired);
    } finally {
      await f.cleanup();
    }
  }
});

test("a live model change on a miss invalidates both caches before combining vectors", async () => {
  const f = await fixture();
  try {
    await f.run();
    f.changeModel();
    const updated = makePassages(
      { ...metadata, title: "New input forces verification" },
      document,
    );
    const result = await f.run(f.config, updated);
    assert.equal(result.diagnostics.status, "success");
    assert.equal(result.diagnostics.documentCache?.reused, 0);
    assert.match(result.diagnostics.documentCache?.reason ?? "", /fingerprint/);
    assert.equal(result.diagnostics.cache, "invalidated");
    assert.match(result.diagnostics.cacheReason ?? "", /fingerprints differ/);
    const current = f.caches();
    const vocabulary = (await current.vocabulary.read()) as {
      compatibility?: unknown;
    };
    const documents = (await current.documents.read()) as {
      compatibility?: unknown;
    };
    assert.deepEqual(vocabulary.compatibility, documents.compatibility);
    f.setOffline();
    const before = f.calls.length;
    assert.deepEqual((await f.run(f.config, updated)).matches, result.matches);
    assert.equal(f.calls.length, before);
  } finally {
    await f.cleanup();
  }
});

test("native cache-only retrieval does not require credentials or initialize the network transport", async () => {
  const f = await fixture();
  try {
    await f.run();
    const saved = f.caches();
    const retrieval = nativeSemanticRetrieval(
      {
        Prefs: { get: () => undefined },
        HistoryAutoTaggerSemantic: {
          cache: saved.vocabulary,
          documents: saved.documents,
          vocabulary: async () => engine,
        },
      },
      { ...f.config, auth: "bearer" },
    );
    const result = await retrieval.prepare(
      engine,
      passages,
      new Cancellation(),
    );
    assert.equal(result.diagnostics.status, "success");
    assert.equal(result.diagnostics.requests, 0);
  } finally {
    await f.cleanup();
  }
});
