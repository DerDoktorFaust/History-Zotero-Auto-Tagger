import assert from "node:assert/strict";
import { test } from "node:test";
import { Phase4Commands, type Phase4Host } from "../src/zotero/phase4.ts";
import { DocumentExtraction } from "../src/document/extraction.ts";
import { engine } from "./fixtures/batch.ts";
import { nativeInferenceFixture } from "./native-inference-fixture.mjs";
import {
  semanticDefaults,
  SEMANTIC_KEY,
  assertSemanticAuthorization,
} from "../src/semantic/settings.ts";
import {
  EMBEDDING_INDEX,
  EMBEDDING_JOB,
  embeddedPublications,
  retainedDocumentCache,
  invalidateEmbeddingStatus,
  migrateEmbeddingSource,
} from "../src/semantic/preembedding.ts";
import {
  nativeDocumentCache,
  nativeSemanticRetrieval,
} from "../src/zotero/semantic.ts";
import { publicationMetadata } from "../src/zotero/metadata.ts";
import { makePassages } from "../src/classification/evidence.ts";
import { Cancellation } from "../src/llm/client.ts";
import {
  registerHistoryColumn,
  HistoryStatusIndex,
} from "../src/zotero/history-column.ts";
import { recordedSources } from "../src/history/batch-selection.ts";
import type { NativeItem } from "../src/zotero/pdf-source.ts";
import type { AttachmentCandidate } from "../src/pdf/extraction.ts";
import { historySummary } from "../src/history/records.ts";
import { readinessBatch } from "./fixtures/readiness.ts";
import { endpoint, trustedBase } from "../src/llm/settings.ts";

function fixture(limit = 128 * 1024 * 1024) {
  const values = new Map<string, unknown>();
  const settings = { ...semanticDefaults, enabled: true };
  values.set(SEMANTIC_KEY, JSON.stringify(settings));
  const prefs = {
    get: (k: string) => values.get(k),
    set: (k: string, v: unknown) => {
      values.set(k, v);
    },
  };
  const files = new Map<string, unknown>();
  const documents = nativeDocumentCache(
    "/synthetic",
    {
      exists: async (p) => files.has(p),
      readJSON: async (p) => structuredClone(files.get(p)),
      writeJSON: async (p, value) => {
        files.set(p, structuredClone(value));
      },
      remove: async (p) => {
        files.delete(p);
      },
    },
    prefs,
  );
  documents.limitBytes = () => limit;
  let vocabulary: unknown;
  const cache = {
    read: async () => vocabulary,
    write: async (v: unknown) => {
      vocabulary = structuredClone(v);
    },
  };
  let extracts = 0;
  const candidate = {
    id: 10,
    libraryID: 1,
    key: "ATT00001",
    title: "Source",
    format: "pdf" as const,
    availability: "available" as const,
    sizeBytes: 500,
    modifiedAt: 100,
  };
  const inventory: AttachmentCandidate[] = [candidate];
  const extraction = new DocumentExtraction(
    {
      discover: async () => [],
      discoverAttachments: async () => inventory,
      extract: async () => {
        extracts++;
        return {
          text: "This study examines coastal trade and government in the eighteenth century. Substantial archival evidence establishes its investigation of merchants and institutions.",
          extractedPages: 1,
          totalPages: 1,
        };
      },
    },
    {
      discover: async () => [],
      resolveLocal: async () => {
        throw Error("No EPUB");
      },
    },
    async () => {
      throw Error("No EPUB");
    },
  );
  const item = {
    id: 1,
    libraryID: 1,
    key: "PUB00001",
    dateModified: "stamp1",
    itemTypeID: 1,
    isRegularItem: () => true,
    getDisplayTitle: () => "Coastal Trade",
    getField: (k: string) => (k === "title" ? "Coastal Trade" : ""),
    getCreatorsJSON: () => [],
  };
  const host = {
    Prefs: prefs,
    ItemTypes: { getName: () => "book" },
    HistoryAutoTaggerSemantic: {
      documents,
      cache,
      vocabulary: async () => engine,
    },
    HistoryAutoTaggerVocabularies: {
      catalog: { active: () => ({ identity: engine.identity }) },
    },
  } as unknown as Phase4Host;
  const alerts: string[] = [];
  const command = new Phase4Commands(
    host,
    {
      alert: (_p, _t, text) => {
        alerts.push(text);
      },
      confirm: () => {
        throw Error("Unexpected confirmation");
      },
    },
    extraction,
  );
  return {
    command,
    inventory,
    host,
    item,
    prefs,
    settings,
    cache,
    documents,
    extraction,
    alerts,
    extracts: () => extracts,
    values,
  };
}
async function withNetwork<T>(
  fn: (calls: string[], offline: () => void) => Promise<T>,
): Promise<T> {
  let unavailable = false;
  const calls: string[] = [];
  const native = nativeInferenceFixture(
    (request: { url: string; body: { input: string[] } }) => {
      calls.push(request.url);
      assert.ok(
        request.url.endsWith("/embeddings"),
        "Classification inference is forbidden",
      );
      if (unavailable) throw Error("Model unloaded");
      return {
        status: 200,
        body: {
          model: "synthetic-embedding",
          data: request.body.input.map((input, index) => ({
            index,
            embedding: [input.length + 1, 1, 2],
          })),
        },
      };
    },
  );
  const globals = globalThis as unknown as Record<string, unknown>;
  const old = { Components: globals.Components, Services: globals.Services };
  Object.assign(globals, {
    Components: native.components,
    Services: native.services,
  });
  try {
    return await fn(calls, () => {
      unavailable = true;
    });
  } finally {
    Object.assign(globals, old);
  }
}

test("8B.1.3 standalone generation has no classification connection and persists durable recovery/status", async () => {
  await withNetwork(async (calls, offline) => {
    const f = fixture();
    await f.command.generateEmbeddings({} as Window, [f.item], engine);
    assert.ok(calls.length > 0);
    assert.equal(embeddedPublications(f.prefs).length, 1, f.alerts.join("\n"));
    assert.match(f.alerts.at(-1)!, /1 newly embedded/);
    const checkpoint = JSON.parse(String(f.values.get(EMBEDDING_JOB)));
    assert.equal(checkpoint.state, "completed");
    assert.deepEqual(checkpoint.completed, [1]);
    const before = calls.length,
      extracts = f.extracts();
    offline();
    await f.command.generateEmbeddings({} as Window, [f.item], engine);
    assert.equal(calls.length, before);
    assert.equal(
      f.extracts(),
      extracts,
      "Complete checkpoints with the same source keys skip extraction",
    );
    assert.match(f.alerts.at(-1)!, /1 previously embedded/);
    const metadata = await publicationMetadata(f.item, f.host);
    const doc = await f.extraction.extract(metadata.publication, {
      unattended: true,
    });
    const result = await nativeSemanticRetrieval(f.host, f.settings).prepare(
      engine,
      makePassages(metadata, doc),
      new Cancellation(),
    );
    assert.equal(result.diagnostics.status, "success");
    assert.equal(result.diagnostics.requests, 0);
    assert.equal(
      calls.length,
      before,
      "Compatible downstream classification input needs zero compatibility probes",
    );
  });
});

test("8B.1.3 regenerate rebuilds relevant vectors without touching classifications or tags", async () => {
  await withNetwork(async (calls) => {
    const f = fixture();
    await f.command.generateEmbeddings({} as Window, [f.item], engine);
    const before = calls.length;
    await f.command.generateEmbeddings({} as Window, [f.item], engine, true);
    assert.ok(calls.length > before);
    assert.equal(embeddedPublications(f.prefs).length, 1);
  });
});

test("8B.1.3 insufficient capacity is partial and never claims fully embedded", async () => {
  await withNetwork(async () => {
    const f = fixture(1);
    await f.command.generateEmbeddings({} as Window, [f.item], engine);
    assert.equal(embeddedPublications(f.prefs).length, 0);
    assert.match(f.alerts.at(-1)!, /1 partially embedded/);
    assert.match(f.alerts.at(-1)!, /insufficient cache capacity/);
  });
});

test("8B.1.3 bulk retention refuses eviction and regeneration preserves unrelated inputs", async () => {
  let saved: unknown = {
    key: "config",
    entries: [{ input: "old" }, { input: "regenerate" }],
  };
  const cache = {
    read: async () => saved,
    write: async (v: unknown) => {
      saved = v;
    },
  };
  const protectedCache = retainedDocumentCache(cache, ["new"]);
  await protectedCache.read();
  await assert.rejects(
    protectedCache.write({ key: "config", entries: [{ input: "new" }] }),
    /capacity/,
  );
  assert.deepEqual(saved, {
    key: "config",
    entries: [{ input: "old" }, { input: "regenerate" }],
  });
  const regenerate = retainedDocumentCache(cache, ["regenerate"], true);
  assert.deepEqual(await regenerate.read(), {
    key: "config",
    entries: [{ input: "old" }],
  });
  await regenerate.write({
    key: "config",
    entries: [{ input: "old" }, { input: "regenerate" }],
  });
});

test("8B.1.3 embedding-only column renders from memory and invalidates source/cache changes", async () => {
  await withNetwork(async () => {
    const f = fixture();
    await f.command.generateEmbeddings({} as Window, [f.item], engine);
    f.values.set(
      "extensions.history-zotero-auto-tagger.classificationColumn",
      true,
    );
    let provider: (i: typeof f.item) => string = () => "";
    let reads = 0;
    const get = f.prefs.get;
    f.prefs.get = (k) => {
      reads++;
      return get(k);
    };
    const host = Object.assign(f.host, {
      ItemTreeManager: {
        registerColumn: (options: { dataProvider: typeof provider }) => {
          provider = options.dataProvider;
          return "column";
        },
        unregisterColumn: () => {},
      },
    });
    const stop = await registerHistoryColumn(
      host,
      { save: async () => {}, summaries: async () => [] },
      "test",
      () => "config",
    );
    try {
      const before = reads;
      for (let i = 0; i < 10000; i++)
        assert.equal(provider(f.item), "Embedded");
      assert.equal(reads, before);
      assert.equal(
        provider({ ...f.item, dateModified: "changed" }),
        "Embedded",
      );
      assert.equal(
        provider({
          ...f.item,
          dateModified: "changed",
          getField: (k) => (k === "title" ? "Edited title" : ""),
        }),
        "Not classified",
      );
      invalidateEmbeddingStatus(f.prefs);
      assert.equal(embeddedPublications(f.prefs).length, 0);
    } finally {
      stop();
    }
  });
});

test("8B.1.3 software/configuration changes preserve historical classification; source changes are separate", () => {
  const batch = readinessBatch("operational");
  batch.entries[0]!.status = "Completed";
  const summary = historySummary(batch);
  const row = summary.entries[0]!;
  row.configurationFingerprint = "old-configuration";
  row.dateModified = "original";
  const index = new HistoryStatusIndex();
  index.replace([{ ...summary, pluginVersion: "future-package" }]);
  assert.equal(
    index.status(row, "new-model-vocabulary-configuration"),
    "Classified",
  );
  assert.equal(
    index.status({ ...row, dateModified: "new-source" }),
    "Source changed",
  );
});

for (const purpose of ["classification", "embeddings"])
  test(`8B.1.3 persistent ${purpose} endpoint trust is exact, settings-only and backend independent`, () => {
    const base = "http://192.168.2.30:8080/v1";
    for (const provider of ["basalt", "lm-studio", "generic"]) {
      const configured = {
        provider,
        ...semanticDefaults,
        enabled: true,
        apiBaseURL: base,
        trustedEndpoint: base,
      };
      const prefs = { get: () => JSON.stringify(configured) };
      assert.doesNotThrow(() => assertSemanticAuthorization(prefs));
      assert.equal(
        trustedBase(configured.apiBaseURL, configured.trustedEndpoint),
        base,
      );
      assert.equal(endpoint(base).lan, true);
      assert.throws(() => trustedBase(base + "/different", base), /trust/);
      assert.throws(
        () =>
          assertSemanticAuthorization({
            get: () =>
              JSON.stringify({
                ...configured,
                apiBaseURL: "http://192.168.2.31:8080/v1",
              }),
          }),
        /trust/,
      );
      assert.throws(() => trustedBase(base, undefined), /trust/);
    }
  });

test("8B.1.3 legacy/malformed embedding status never establishes readiness", () => {
  assert.deepEqual(
    embeddedPublications({
      get: () => JSON.stringify({ version: 0, rows: [{ key: "pub" }] }),
    }),
    [],
  );
  assert.deepEqual(
    embeddedPublications({
      get: (k) => (k === EMBEDDING_INDEX ? "invalid" : undefined),
    }),
    [],
  );
});

test("8B.1.3 interruption checkpoints one publication and rerunning reuses completed work", async () => {
  await withNetwork(async () => {
    const f = fixture();
    const second = {
      ...f.item,
      id: 2,
      key: "PUB00002",
      getDisplayTitle: () => "Other Coastal History",
      getField: (k: string) => (k === "title" ? "Other Coastal History" : ""),
    };
    const set = f.prefs.set;
    let interrupt = true;
    f.prefs.set = (k, v) => {
      set(k, v);
      if (
        interrupt &&
        k === EMBEDDING_JOB &&
        JSON.parse(String(v)).completed.length === 1
      )
        f.command.cancel();
    };
    await f.command.generateEmbeddings({} as Window, [f.item, second], engine);
    assert.equal(
      JSON.parse(String(f.values.get(EMBEDDING_JOB))).state,
      "interrupted",
    );
    assert.equal(embeddedPublications(f.prefs).length, 1);
    interrupt = false;
    const before = f.extracts();
    await f.command.generateEmbeddings({} as Window, [f.item, second], engine);
    assert.equal(f.extracts(), before + 1);
    assert.equal(embeddedPublications(f.prefs).length, 2);
    assert.match(f.alerts.at(-1)!, /1 newly embedded; 1 previously embedded/);
  });
});

test("8B.1.3 source and embedding configuration changes prevent checkpoint skipping", async () => {
  await withNetwork(async (calls) => {
    const f = fixture();
    await f.command.generateEmbeddings({} as Window, [f.item], engine);
    const before = f.extracts();
    f.item.getField = (k: string) =>
      k === "title" ? "New metadata title" : "";
    await f.command.generateEmbeddings({} as Window, [f.item], engine);
    assert.equal(f.extracts(), before + 1);
    const requests = calls.length;
    f.values.set(
      SEMANTIC_KEY,
      JSON.stringify({ ...f.settings, modelIdentifier: "different-model" }),
    );
    await f.command.generateEmbeddings({} as Window, [f.item], engine);
    assert.ok(calls.length > requests);
  });
});

test("8B.1.3 unauthorized embedding destination stops before extraction or any network call", async () => {
  await withNetwork(async (calls) => {
    const f = fixture();
    f.values.set(
      SEMANTIC_KEY,
      JSON.stringify({
        ...f.settings,
        apiBaseURL: "http://192.168.2.31:8080/v1",
      }),
    );
    await f.command.generateEmbeddings({} as Window, [f.item], engine);
    assert.equal(calls.length, 0);
    assert.equal(f.extracts(), 0);
    assert.equal(embeddedPublications(f.prefs).length, 0);
    assert.ok(f.alerts.some((text) => /settings/.test(text)));
  });
});

test("8B.1.3 cleared vocabulary cache cannot be hidden by a completed embedding checkpoint", async () => {
  await withNetwork(async (calls) => {
    const f = fixture();
    await f.command.generateEmbeddings({} as Window, [f.item], engine);
    const before = calls.length;
    await f.cache.write(undefined);
    await f.command.generateEmbeddings({} as Window, [f.item], engine);
    assert.ok(calls.length > before);
    assert.equal(embeddedPublications(f.prefs).length, 1);
  });
});

test("8B.1.3 tag-only native notifications preserve Tagged while real metadata changes invalidate source", async () => {
  const f = fixture();
  const batch = readinessBatch("tag-stamps", 1);
  Object.assign(batch.entries[0]!, {
    id: f.item.id,
    libraryID: f.item.libraryID,
    key: f.item.key,
    status: "Completed",
    applied: 1,
    history: {
      metadataFingerprint: (
        await import("../src/history/records.ts")
      ).metadataFingerprint(await publicationMetadata(f.item, f.host)),
      dateModified: f.item.dateModified,
      sourceIDs: [10],
    },
  });
  let provider: (item: typeof f.item) => string = () => "";
  let notify: (event: string, type: string, ids: number[]) => void = () => {};
  let invalidations = 0;
  f.values.set(
    "extensions.history-zotero-auto-tagger.classificationColumn",
    true,
  );
  const host = Object.assign(f.host, {
    Items: { get: () => f.item },
    ItemTreeManager: {
      registerColumn: (options: { dataProvider: typeof provider }) => {
        provider = options.dataProvider;
        return "column";
      },
      unregisterColumn: () => {},
    },
    Notifier: {
      registerObserver: (observer: { notify: typeof notify }) => {
        notify = observer.notify;
        return "observer";
      },
      unregisterObserver: () => {},
      trigger: async () => {},
    },
  });
  const stop = await registerHistoryColumn(
    host,
    {
      save: async () => {},
      summaries: async () => [historySummary(batch)],
      invalidate: async (rows) => {
        invalidations += rows.length;
      },
    },
    "test",
    () => "config",
  );
  try {
    assert.equal(provider(f.item), "Tagged");
    f.item.dateModified = "tag-edit";
    notify("modify", "item", [1]);
    assert.equal(provider(f.item), "Tagged");
    assert.equal(invalidations, 0);
    f.item.getField = (k: string) =>
      k === "title" ? "Changed source metadata" : "";
    notify("modify", "item", [1]);
    assert.equal(provider(f.item), "Source changed");
  } finally {
    stop();
  }
});

test("classification and embedding columns follow used attachment keys across Zotero events at library scale", async () => {
  const f = fixture();
  const makeParent = (id: number) => {
    const children: number[] = [];
    return {
      children,
      ...f.item,
      id,
      key: `PUB-${id}`,
      getAttachments: () => children,
    };
  };
  const classified = makeParent(1),
    embedded = makeParent(2);
  const metadataOnly = makeParent(3),
    metadataEmbedding = makeParent(4);
  const batch = readinessBatch("source-keys", 6000);
  const parents = [classified, embedded, metadataOnly, metadataEmbedding];
  const items = new Map<number, NativeItem>(parents.map((p) => [p.id, p]));
  const keys = new Map<string, number>();
  const attachment = (
    id: number,
    parent: typeof classified,
    key: string,
    epub = false,
  ) => {
    const item = {
      id,
      key,
      libraryID: 1,
      parentItemID: parent.id,
      deleted: false,
      isRegularItem: () => false,
      isAttachment: () => true,
      isFileAttachment: () => true,
      isPDFAttachment: () => !epub,
      isEPUBAttachment: () => epub,
      attachmentPath: `storage:${key}`,
      getDisplayTitle: () => key,
      fileExistsCached: () => true,
      fileExists: async () => {
        throw new Error("Unexpected file access");
      },
      dateModified: "original",
    };
    items.set(id, item);
    keys.set(key, id);
    parent.children.push(id);
    return item;
  };
  const pdf = attachment(10, classified, "USED-PDF");
  const epub = attachment(20, embedded, "USED-EPUB", true);
  const second = attachment(11, classified, "USED-SECOND", true);
  const makeEntry = (p: typeof classified, used: string[]) => ({
    ...batch.entries[0]!,
    id: p.id,
    key: p.key,
    libraryID: p.libraryID,
    status: "Completed" as const,
    history: {
      dateModified: p.dateModified,
      sourceSnapshot: recordedSources(used),
    },
  });
  batch.entries = [
    makeEntry(classified, [pdf.key, second.key]),
    makeEntry(metadataOnly, []),
    ...Array.from({ length: 5998 }, (_, i) => {
      const parent = makeParent(100 + i);
      items.set(parent.id, parent);
      const source = attachment(10000 + i, parent, `SOURCE-${i}`);
      return makeEntry(parent, [source.key]);
    }),
  ];
  const { embeddingConfiguration } = await import(
    "../src/semantic/preembedding.ts"
  );
  f.values.set(
    EMBEDDING_INDEX,
    JSON.stringify({
      version: 1,
      rows: [
        [embedded, [epub.key]],
        [metadataEmbedding, []],
      ].map(([item, used]) => ({
        ...(item as typeof embedded),
        sourceSnapshot: recordedSources(used as string[]),
        metadataFingerprint: "synthetic",
        configuration: embeddingConfiguration(f.settings, engine.identity),
        epoch: "initial",
      })),
    }),
  );
  let provider: (item: NativeItem) => string = () => "";
  let notify: (event: string, type: string, ids: number[]) => void = () => {};
  let keyLookups = 0,
    itemLookups = 0,
    invalidations = 0;
  f.values.set(
    "extensions.history-zotero-auto-tagger.classificationColumn",
    true,
  );
  const host = Object.assign(f.host, {
    Items: {
      get: (id: number) => {
        itemLookups++;
        return items.get(id);
      },
      getIDFromLibraryAndKey: (_libraryID: number, key: string) => {
        keyLookups++;
        return keys.get(key);
      },
    },
    ItemTreeManager: {
      registerColumn: (options: { dataProvider: typeof provider }) => {
        provider = options.dataProvider;
        return "column";
      },
      unregisterColumn: () => {},
    },
    Notifier: {
      registerObserver: (observer: { notify: typeof notify }) => {
        notify = observer.notify;
        return "observer";
      },
      unregisterObserver: () => {},
    },
  });
  const stop = await registerHistoryColumn(
    host,
    {
      save: async () => {},
      summaries: async () => [historySummary(batch)],
      invalidate: async (rows) => {
        invalidations += rows.length;
      },
    },
    "test",
    () => "config",
  );
  try {
    itemLookups = 0;
    for (let i = 0; i < 5998; i++)
      assert.equal(provider(items.get(100 + i)!), "Classified");
    assert.equal(keyLookups, 5998);
    assert.equal(itemLookups, 0);
    for (const action of ["open", "scroll", "rename", "sync"]) {
      pdf.dateModified = epub.dateModified = action;
      notify("modify", "item", [pdf.id, epub.id]);
      assert.equal(provider(classified), "Classified");
      assert.equal(provider(embedded), "Embedded");
    }
    items.set(99, {
      ...pdf,
      id: 99,
      parentItemID: pdf.id,
      isAttachment: () => false,
    });
    for (const event of ["add", "modify", "delete"]) {
      notify(event, "item", [99]);
      assert.equal(provider(classified), "Classified");
      assert.equal(provider(embedded), "Embedded");
    }
    const a = attachment(30, classified, "BOOK-REVIEW");
    const b = attachment(40, embedded, "SUPPLEMENT");
    notify("add", "item", [a.id, b.id]);
    assert.equal(provider(classified), "Classified");
    assert.equal(provider(embedded), "Embedded");
    classified.children.pop();
    embedded.children.pop();
    notify("delete", "item", [a.id, b.id]);
    assert.equal(provider(classified), "Classified");
    assert.equal(provider(embedded), "Embedded");
    classified.children.pop(); // Second used source is detached.
    assert.equal(provider(classified), "Source changed");
    embedded.children.pop();
    attachment(21, embedded, "REPLACEMENT");
    assert.equal(provider(embedded), "Source changed");
    assert.equal(provider(metadataOnly), "Classified");
    assert.equal(provider(metadataEmbedding), "Embedded");
    const download = attachment(33, metadataOnly, "NEW-EPUB", true);
    download.fileExistsCached = () => false;
    assert.equal(provider(metadataOnly), "Classified");
    download.fileExistsCached = () => true;
    attachment(44, metadataEmbedding, "NEW-PDF");
    assert.equal(provider(metadataOnly), "Source changed");
    assert.equal(provider(metadataEmbedding), "Source changed");
    assert.equal(invalidations, 0);
  } finally {
    stop();
  }
});

test("standalone embeddings retain used keys across supplementary changes and recheck replacement", async () => {
  await withNetwork(async () => {
    const f = fixture();
    await f.command.generateEmbeddings({} as Window, [f.item], engine);
    assert.deepEqual(
      embeddedPublications(f.prefs)[0]?.sourceSnapshot?.attachmentKeys,
      ["ATT00001"],
    );
    const extracts = f.extracts();
    Object.assign(f.inventory[0]!, {
      title: "Renamed",
      dateModified: "read",
      sizeBytes: 9999,
    });
    f.inventory.push({
      ...f.inventory[0]!,
      id: 20,
      key: "REVIEW",
      title: "Book review",
    });
    await f.command.generateEmbeddings({} as Window, [f.item], engine);
    f.inventory.pop();
    await f.command.generateEmbeddings({} as Window, [f.item], engine);
    assert.equal(f.extracts(), extracts);
    f.inventory[0]!.key = "REPLACED";
    await f.command.generateEmbeddings({} as Window, [f.item], engine);
    assert.equal(f.extracts(), extracts + 1);
    assert.deepEqual(
      embeddedPublications(f.prefs)[0]?.sourceSnapshot?.attachmentKeys,
      ["REPLACED"],
    );
  });
});

test("legacy embedding migration uses the original singleton ID and leaves ambiguous inventories alone", () => {
  const legacy = {
    id: 1,
    libraryID: 1,
    key: "PUB",
    sourceIDs: [10],
    sourceFingerprint: "old",
    configuration: "c",
    epoch: "initial",
  };
  assert.equal(
    migrateEmbeddingSource(legacy, () => undefined).sourceSnapshot,
    undefined,
  );
  assert.equal(
    migrateEmbeddingSource({ ...legacy, sourceIDs: [10, 20] }, () => ({
      libraryID: 1,
      key: "ATT",
    })).sourceSnapshot,
    undefined,
  );
  assert.deepEqual(
    migrateEmbeddingSource(legacy, (id) =>
      id === 10 ? { libraryID: 1, key: "ATT" } : undefined,
    ).sourceSnapshot?.attachmentKeys,
    ["ATT"],
  );
});
