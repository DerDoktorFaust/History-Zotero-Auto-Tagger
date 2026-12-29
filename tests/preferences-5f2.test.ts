/** Phase 5F.2 preparation only: do not execute while the evaluation is active. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { preferencesFixture } from "./fixtures/preferences-dom.ts";
import { engine } from "./fixtures/batch.ts";
import { bindPane } from "../src/zotero/preferences.ts";
import { explicitTestStatus } from "../src/zotero/preferences-overview.ts";
import {
  newProfile,
  readProfiles,
  sessionCredentials,
  writeProfiles,
} from "../src/llm/profiles.ts";
import { PREF_PREFIX } from "../src/llm/settings.ts";
import {
  semanticDefaults,
  readSemanticSettings,
  writeSemanticSettings,
} from "../src/semantic/settings.ts";
import {
  DOCUMENT_CACHE_LIMIT_KEY,
  DEFAULT_DOCUMENT_CACHE_LIMIT_MIB,
  MIB,
  MAX_DOCUMENT_CACHE_LIMIT_MIB,
  utf8Bytes,
  readDocumentCacheLimitMiB,
  saveDocumentCacheLimitMiB,
} from "../src/semantic/cache-management.ts";
import {
  nativeDocumentCache,
  nativeEmbeddingCache,
  localCacheStatistics,
  type SemanticHost,
} from "../src/zotero/semantic.ts";
import { documentVectors } from "../src/semantic/document-cache.ts";
import { EmbeddingClient } from "../src/semantic/client.ts";
import { Cancellation } from "../src/llm/client.ts";

const markup = readFileSync(
  new URL("../plugin/content/preferences.xhtml", import.meta.url),
  "utf8",
);
function fixture() {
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
  const profile = {
    ...newProfile("saved"),
    modelIdentifier: "configured-classifier",
    auth: "bearer" as const,
  };
  writeProfiles(prefs, {
    version: 1,
    activeId: profile.id,
    profiles: [profile],
  });
  writeSemanticSettings(prefs, { ...semanticDefaults, enabled: true });
  data.set(PREF_PREFIX + "developerDiagnostics", true);
  const credentials = sessionCredentials();
  credentials.set(profile, "fixture-secret-token");
  let clearedDocuments = 0,
    clearedVocabulary = 0,
    confirm = false;
  const host: SemanticHost = {
    Prefs: prefs,
    HistoryAutoTaggerCredentials: credentials,
    HistoryAutoTaggerSemantic: {
      cache: {
        read: async () => undefined,
        write: async () => {
          throw Error("Unexpected cache write");
        },
        clear: async () => {
          clearedVocabulary++;
        },
        statistics: async () => ({
          present: false,
          bytes: 0,
          vectors: 0,
          state: "empty",
          compatibility: "missing",
        }),
      },
      documents: {
        read: async () => undefined,
        write: async () => {
          throw Error("Unexpected cache write");
        },
        clear: async () => {
          clearedDocuments++;
        },
        statistics: async () => ({
          present: true,
          bytes: 8192,
          vectors: 12,
          dimensions: 3,
          model: semanticDefaults.modelIdentifier,
          state: "stored",
          compatibility: "recorded",
        }),
      },
      vocabulary: async () => engine,
    },
  };
  writes.length = 0;
  bindPane(ui.root, host, { alert: () => {}, confirm: () => confirm });
  return {
    ...ui,
    data,
    writes,
    prefs,
    host,
    profile,
    credentials,
    setConfirm: (value: boolean) => {
      confirm = value;
    },
    clears: () => ({
      documents: clearedDocuments,
      vocabulary: clearedVocabulary,
    }),
    settle: () => new Promise((resolve) => setTimeout(resolve, 0)),
  };
}

test("five native sections preserve unique controls and hide expert fields from Overview", () => {
  const ids = [...markup.matchAll(/\bid="([^"]+)"/gu)].map(
    (match) => match[1]!,
  );
  assert.equal(new Set(ids).size, ids.length);
  for (const label of [
    "Overview",
    "Connections",
    "Classification",
    "Semantic Retrieval",
    "Advanced",
  ])
    assert.ok(markup.includes(`label="${label}"`));
  const overview = markup.slice(
    markup.indexOf('id="history-panel-overview"'),
    markup.indexOf('id="history-panel-connections"'),
  );
  for (const field of [
    "history-contextTokens",
    "history-structured",
    "history-semantic-instruction",
    "history-admission-maxCandidates",
  ])
    assert.ok(!overview.includes(`id="${field}"`));
  for (const field of [
    "history-model",
    "history-structured",
    "history-adjudicationBatchSize",
    "history-semantic-mode",
    "history-semantic-instruction",
    "history-developerDiagnostics",
  ])
    assert.equal(ids.filter((id) => id === field).length, 1);
  assert.ok(
    markup.includes("both") ||
      markup.includes("Both") ||
      markup.includes("across Zotero restarts"),
  );
  assert.ok(
    !markup.includes("passage vectors are kept for the current publication"),
  );
});

test("opening and navigating preferences preserve saved state and do not write settings or clear caches", async () => {
  const f = fixture();
  await f.settle();
  const before = JSON.stringify([...f.data]);
  assert.equal(
    f.get("history-connection-actions").hasAttribute("hidden"),
    true,
  );
  f.get("history-model").value = "unsaved-model";
  f.get("history-settings-tabs").setAttribute("selectedIndex", "4");
  await f.get("history-settings-tabs").emit("select");
  assert.equal(
    f.get("history-connection-actions").hasAttribute("hidden"),
    false,
  );
  f.get("history-settings-tabs").setAttribute("selectedIndex", "0");
  await f.get("history-settings-tabs").emit("select");
  assert.equal(
    f.get("history-connection-actions").hasAttribute("hidden"),
    true,
  );
  assert.equal(f.get("history-model").value, "unsaved-model");
  assert.equal(JSON.stringify([...f.data]), before);
  assert.equal(f.writes.length, 0);
  assert.deepEqual(f.clears(), { documents: 0, vocabulary: 0 });
  assert.equal(
    f.get("history-overview-model").textContent,
    "configured-classifier",
  );
  assert.ok(
    f.get("history-overview-documents").textContent.includes("8.0 KiB"),
  );
  assert.ok(
    f
      .get("history-overview-connection-test-status")
      .textContent.includes("Not tested"),
  );
  assert.ok(
    f
      .get("history-overview-semantic-test-status")
      .textContent.includes("Not tested"),
  );
  assert.equal(f.get("history-token").value, "");
  assert.equal(f.credentials.get(f.profile), "fixture-secret-token");
});

test("connection edits autosave independently and preserve a stored token", async () => {
  const f = fixture();
  await f.settle();
  f.get("history-model").value = "saved-model";
  await f.get("history-model").emit("input");
  f.get("history-maxRequests").value = "8";
  await f.get("history-maxRequests").emit("input");
  f.get("history-structured").value = "plain";
  await f.get("history-structured").emit("change");
  const active = readProfiles(f.prefs).profiles[0]!;
  assert.equal(active.modelIdentifier, "saved-model");
  assert.equal(active.maxRequests, 8);
  assert.equal(active.structuredMode, "plain");
  assert.equal(f.credentials.get(active), "fixture-secret-token");
  assert.equal(f.get("history-overview-model").textContent, "saved-model");
});
test("advanced semantic edits autosave within the shared embedding settings", async () => {
  const f = fixture();
  await f.settle();
  f.get("history-semantic-instruction").value =
    "Automatically saved retrieval guidance";
  await f.get("history-semantic-instruction").emit("input");
  await f.get("history-semantic-instruction").emit("blur");
  assert.equal(
    readSemanticSettings(f.prefs).queryInstruction,
    "Automatically saved retrieval guidance",
  );
  assert.equal(
    readProfiles(f.prefs).profiles[0]!.modelIdentifier,
    "configured-classifier",
  );
});
test("cache limit autosaves independently without clearing vectors or rewriting model settings", async () => {
  const f = fixture();
  await f.settle();
  assert.equal(f.get("history-semantic-cache-limit").value, "32");
  f.get("history-semantic-cache-limit").value = "64";
  await f.get("history-semantic-cache-limit").emit("input");
  await f.get("history-semantic-cache-limit").emit("blur");
  assert.deepEqual(f.writes, [[DOCUMENT_CACHE_LIMIT_KEY, 64]]);
  assert.deepEqual(f.clears(), { documents: 0, vocabulary: 0 });
  assert.ok(f.get("history-overview-cache-limit").textContent.includes("64"));
});

test("document and vocabulary clearing each require confirmation and remain independent", async () => {
  const f = fixture();
  await f.settle();
  await f.command("history-semantic-clear-documents");
  await f.command("history-semantic-clear-vocabulary");
  assert.deepEqual(f.clears(), { documents: 0, vocabulary: 0 });
  f.setConfirm(true);
  await f.command("history-semantic-clear-documents");
  assert.deepEqual(f.clears(), { documents: 1, vocabulary: 0 });
  await f.command("history-semantic-clear-vocabulary");
  assert.deepEqual(f.clears(), { documents: 1, vocabulary: 1 });
  assert.equal(f.writes.length, 0);
});

test("explicit test status is tied to its draft and never inferred from configuration or cache state", async () => {
  const f = fixture();
  await f.settle();
  const status = explicitTestStatus(f.root, "connection", [
    "history-model",
    "history-token",
  ]);
  status.record("Explicit test completed for this draft");
  assert.ok(
    f
      .get("history-overview-connection-test-status")
      .textContent.includes("completed"),
  );
  f.get("history-model").value = "changed-model";
  await f.get("history-model").emit("input");
  assert.ok(
    f
      .get("history-overview-connection-test-status")
      .textContent.includes("Not tested"),
  );
  f.get("history-token").value = "new-secret-value";
  await f.get("history-token").emit("input");
  assert.ok(
    !f
      .get("history-overview-connection-test-status")
      .textContent.includes("new-secret-value"),
  );
});

test("cache limit validation preserves the old 32 MiB default without automatic preference writes", () => {
  const data = new Map<string, unknown>(),
    writes: unknown[] = [];
  const prefs = {
    get: (key: string) => data.get(key),
    set: (key: string, value: unknown) => {
      writes.push([key, value]);
      data.set(key, value);
    },
  };
  assert.equal(
    readDocumentCacheLimitMiB(prefs),
    DEFAULT_DOCUMENT_CACHE_LIMIT_MIB,
  );
  for (const invalid of [
    -1,
    0,
    MAX_DOCUMENT_CACHE_LIMIT_MIB + 1,
    1.5,
    "invalid",
    true,
  ]) {
    data.set(DOCUMENT_CACHE_LIMIT_KEY, invalid);
    assert.equal(readDocumentCacheLimitMiB(prefs), 32);
  }
  assert.equal(writes.length, 0);
  assert.throws(() => saveDocumentCacheLimitMiB(prefs, 0));
  assert.equal(writes.length, 0);
  saveDocumentCacheLimitMiB(prefs, 64);
  assert.equal(readDocumentCacheLimitMiB(prefs), 64);
});

test("native cache statistics report exact bytes and counts without leaking cached source inputs", async () => {
  const privateText = "Private source excerpt: Überblick";
  const value = {
    version: 1,
    key: JSON.stringify({ model: "cached-model" }),
    dimensions: 3,
    entries: [{ input: privateText, vector: [1, 0, 0] }],
  };
  const raw = JSON.stringify(value),
    data = new Map<string, string>([
      ["/fixture/history-auto-tagger-document-embeddings-v1.json", raw],
    ]);
  const files = {
    exists: async (path: string) => data.has(path),
    readJSON: async (path: string) => JSON.parse(data.get(path)!),
    writeJSON: async (path: string, entry: unknown) => {
      data.set(path, JSON.stringify(entry));
    },
    stat: async (path: string) => ({
      size: new TextEncoder().encode(data.get(path)!).length,
    }),
    remove: async (path: string) => {
      data.delete(path);
    },
  };
  const documents = nativeDocumentCache("/fixture", files);
  const stats = await documents.statistics!();
  assert.equal(stats.bytes, new TextEncoder().encode(raw).length);
  assert.equal(stats.vectors, 1);
  assert.equal(stats.model, "cached-model");
  assert.ok(!JSON.stringify(stats).includes(privateText));
  assert.equal(documents.limitBytes!(), 32 * MIB);
  const vocabulary = nativeEmbeddingCache("/fixture", files);
  await vocabulary.write({
    version: 1,
    key: "fixture",
    dimensions: 3,
    ids: ["term"],
    vectors: [[1, 0, 0]],
  });
  await documents.clear!();
  assert.equal((await vocabulary.statistics!()).vectors, 1);
  assert.equal((await documents.statistics!()).state, "empty");
});

test("unreadable local cache data keeps exact file size visible and does not trigger a network request", async () => {
  const stats = await localCacheStatistics(
    {
      exists: async () => true,
      stat: async () => ({ size: 91 }),
      readJSON: async () => {
        throw Error("Corrupt fixture");
      },
      writeJSON: async () => {
        throw Error("Unexpected write");
      },
    },
    "/fixture/cache.json",
    "documents",
  );
  assert.equal(stats.state, "unreadable");
  assert.equal(stats.bytes, 91);
  assert.equal(stats.vectors, null);
});

test("document cache storage honors the adapter limit while preserving prepared multi-source outcomes", async () => {
  let saved: unknown;
  const inputs = Array.from(
    { length: 8 },
    (_, i) => `Passage ${i} ${"historical evidence ".repeat(10)}`,
  );
  const cache = {
    read: async () => undefined,
    write: async (value: unknown) => {
      saved = value;
    },
    limitBytes: () => 1800,
  };
  const client = new EmbeddingClient(
    semanticDefaults,
    async (_method, _url, body) => ({
      status: 200,
      body: {
        model: "fixture",
        data: (body as { input: string[] }).input.map((_, index) => ({
          index,
          embedding: [1, 0, 0],
        })),
      },
    }),
  );
  const result = await documentVectors(
    client,
    cache,
    inputs,
    new Cancellation(),
  );
  assert.equal(result.vectors.length, inputs.length);
  assert.equal(result.outcomes.get(inputs[0]!), "embedded");
  assert.ok(utf8Bytes(JSON.stringify(saved)) <= 1800);
});

test("opening, navigation and explicit local refreshes never initialize native networking", async () => {
  const prior = Object.getOwnPropertyDescriptor(globalThis, "Components");
  let attempts = 0;
  Object.defineProperty(globalThis, "Components", {
    configurable: true,
    get() {
      attempts++;
      throw Error("Native networking is forbidden in this fixture");
    },
  });
  try {
    const f = fixture();
    await f.settle();
    await f.command("history-overview-refresh");
    await f.command("history-semantic-refresh-cache");
    f.get("history-settings-tabs").setAttribute("selectedIndex", "3");
    await f.get("history-settings-tabs").emit("select");
    await f.settle();
    assert.equal(attempts, 0);
    assert.equal(f.writes.length, 0);
    assert.deepEqual(f.clears(), { documents: 0, vocabulary: 0 });
  } finally {
    if (prior) Object.defineProperty(globalThis, "Components", prior);
    else delete (globalThis as unknown as Record<string, unknown>).Components;
  }
});
