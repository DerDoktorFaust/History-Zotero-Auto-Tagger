import assert from "node:assert/strict";
import { test } from "node:test";
import {
  newProfile,
  sessionCredentials,
  writeProfiles,
  readProfiles,
  connectionSnapshot,
} from "../src/llm/profiles.ts";
import {
  embeddingProfile,
  semanticDefaults,
  writeSemanticSettings,
  readSemanticSettings,
} from "../src/semantic/settings.ts";
import { shareSafeDiagnosticReport } from "../src/share-safe-report.ts";
import { captureCompactDiagnostics } from "../src/classification/compact-diagnostics.ts";
import { engine, metadata, proposal } from "./fixtures/batch.ts";
import type { Batch } from "../src/batch.ts";

function fixture() {
  const values = new Map<string, unknown>();
  let saved: string | undefined,
    failSettings = false,
    failSecure = false;
  const prefs = {
    get: (key: string) => values.get(key),
    set: (key: string, value: unknown) => {
      if (failSettings) throw Error("Synthetic preference failure");
      values.set(key, value);
    },
  };
  const storage = {
    read: () => saved,
    write: (value: string) => {
      if (failSecure) throw Error("Synthetic secure-storage failure");
      saved = value;
    },
  };
  const credentials = sessionCredentials(storage);
  const a = {
    ...newProfile("first"),
    auth: "bearer" as const,
    modelIdentifier: "model-a",
  };
  const b = { ...a, id: "second" };
  const state = { version: 1 as const, activeId: a.id, profiles: [a, b] };
  writeProfiles(prefs, state, credentials);
  writeSemanticSettings(
    prefs,
    { ...semanticDefaults, auth: "bearer" },
    credentials,
  );
  credentials.set(a, "synthetic-first-secret");
  credentials.set(b, "synthetic-second-secret");
  credentials.set(
    embeddingProfile(readSemanticSettings(prefs)),
    "synthetic-embedding-secret",
  );
  return {
    prefs,
    storage,
    credentials,
    a,
    b,
    state,
    failSettings: (value: boolean) => {
      failSettings = value;
    },
    failSecure: (value: boolean) => {
      failSecure = value;
    },
  };
}
for (const change of [
  { apiBaseURL: "http://127.0.0.1:9999/v1" },
  { auth: "none" as const },
  { provider: "basalt" as const },
])
  test(`8C.1.1 persisted classification invalidation cannot revive: ${Object.keys(change)[0]}`, () => {
    const f = fixture();
    const captured = connectionSnapshot(f.a, f.credentials);
    writeProfiles(
      f.prefs,
      { ...f.state, profiles: [{ ...f.a, ...change }, f.b] },
      f.credentials,
    );
    writeProfiles(f.prefs, f.state, f.credentials);
    const restarted = sessionCredentials(f.storage);
    assert.equal(restarted.get(f.a), undefined);
    assert.equal(restarted.get(f.b), "synthetic-second-secret");
    assert.equal(
      restarted.get(embeddingProfile(readSemanticSettings(f.prefs))),
      "synthetic-embedding-secret",
    );
    assert.equal(captured.token, "synthetic-first-secret");
    assert.equal(captured.settings.apiBaseURL, f.a.apiBaseURL);
    assert.throws(() => connectionSnapshot(f.a, restarted), /token/u);
  });
for (const change of [
  { apiBaseURL: "http://127.0.0.1:9000/v1" },
  { auth: "none" as const },
])
  test(`8C.1.1 embedding invalidation survives restoration and restart: ${Object.keys(change)[0]}`, () => {
    const f = fixture(),
      original = readSemanticSettings(f.prefs);
    writeSemanticSettings(f.prefs, { ...original, ...change }, f.credentials);
    writeSemanticSettings(f.prefs, original, f.credentials);
    const restarted = sessionCredentials(f.storage);
    assert.equal(restarted.get(embeddingProfile(original)), undefined);
    assert.equal(restarted.get(f.a), "synthetic-first-secret");
  });

test("8C.1.1 normalization, unrelated changes, profile selection, legacy migration and ordinary restarts preserve tokens", () => {
  const f = fixture();
  const normalized = {
    ...f.a,
    apiBaseURL: "http://LOCALHOST:1234/v1/",
    connectionName: "Renamed",
    modelIdentifier: "changed",
    maxRequests: 8,
  };
  writeProfiles(
    f.prefs,
    { ...f.state, activeId: f.b.id, profiles: [normalized, f.b] },
    f.credentials,
  );
  const original = readSemanticSettings(f.prefs);
  writeSemanticSettings(
    f.prefs,
    {
      ...original,
      enabled: true,
      modelIdentifier: "changed-embedding",
      queryInstruction: "Changed instruction",
    },
    f.credentials,
  );
  f.credentials.clear();
  const restarted = sessionCredentials(f.storage);
  assert.equal(restarted.get(normalized), "synthetic-first-secret");
  assert.equal(
    restarted.get(embeddingProfile(readSemanticSettings(f.prefs))),
    "synthetic-embedding-secret",
  );
  const legacyStorage = {
    read: () =>
      JSON.stringify([
        [f.a.id, { base: f.a.apiBaseURL, token: "synthetic-legacy-token" }],
      ]),
    write: (value: string) => {
      assert.ok(value.includes('"provider":"lm-studio"'));
    },
  };
  const legacy = sessionCredentials(legacyStorage);
  legacy.reconcile([f.a]);
  assert.equal(legacy.get(f.a), "synthetic-legacy-token");
});

for (const semantic of [false, true])
  test(`8C.1.1 failed deletion blocks changes; failed settings writes stay fail-closed (${semantic ? "embedding" : "classification"})`, () => {
    const f = fixture();
    const before = semantic ? readSemanticSettings(f.prefs) : f.a;
    const write = () =>
      semantic
        ? writeSemanticSettings(
            f.prefs,
            {
              ...readSemanticSettings(f.prefs),
              apiBaseURL: "http://127.0.0.1:9876/v1",
            },
            f.credentials,
          )
        : writeProfiles(
            f.prefs,
            {
              ...f.state,
              profiles: [
                { ...f.a, apiBaseURL: "http://127.0.0.1:9876/v1" },
                f.b,
              ],
            },
            f.credentials,
          );
    const profile = semantic
      ? embeddingProfile(readSemanticSettings(f.prefs))
      : f.a;
    f.failSecure(true);
    assert.throws(write, /securely removed/u);
    assert.equal(
      f.credentials.get(profile),
      semantic ? "synthetic-embedding-secret" : "synthetic-first-secret",
    );
    f.failSecure(false);
    f.failSettings(true);
    assert.throws(write, /could not be saved/u);
    assert.deepEqual(
      semantic
        ? readSemanticSettings(f.prefs)
        : readProfiles(f.prefs).profiles[0],
      before,
    );
    assert.equal(f.credentials.get(profile), undefined);
    assert.equal(sessionCredentials(f.storage).get(profile), undefined);
    f.failSettings(false);
    // Retrying an old configuration or reopening preferences cannot restore deletion.
    if (semantic)
      writeSemanticSettings(
        f.prefs,
        readSemanticSettings(f.prefs),
        f.credentials,
      );
    else writeProfiles(f.prefs, f.state, f.credentials);
    assert.equal(f.credentials.get(profile), undefined);
    f.credentials.set(profile, "synthetic-reentered-token");
    assert.equal(
      sessionCredentials(f.storage).get(profile),
      "synthetic-reentered-token",
    );
  });

test("8C.1.1 profile deletion durably removes only that identity", () => {
  const f = fixture();
  writeProfiles(f.prefs, { ...f.state, profiles: [f.a] }, f.credentials);
  writeProfiles(f.prefs, f.state, f.credentials);
  const restarted = sessionCredentials(f.storage);
  assert.equal(restarted.get(f.b), undefined);
  assert.equal(restarted.get(f.a), "synthetic-first-secret");
});

const canary = "PRIVATE_CANARY_8C11";
function reportFixture(): Batch {
  const p = proposal();
  p.compactDiagnostics = captureCompactDiagnostics(p, metadata, [], engine);
  p.compactDiagnostics.metrics.processingMs = 123;
  p.compactDiagnostics.metrics.embeddingReused = 42;
  p.compactDiagnostics.dimensions = [
    {
      id: "geography",
      evaluated: true,
      valid: true,
      status: "classified",
      rationale: canary,
    },
  ];
  return {
    version: 1,
    id: canary,
    timestamp: canary,
    pluginVersion: "0.8.15",
    elapsedMs: 123,
    finished: true,
    rejected: [canary],
    configuration: {
      inference: {
        ...p.settings,
        provider: "basalt",
        modelIdentifier: "qwen3-30b-a3b",
      },
    },
    entries: [
      {
        id: 987654321,
        libraryID: 987654321,
        key: canary,
        title: canary,
        metadata: { ...metadata, title: canary, creators: [canary] },
        history: { classificationRevision: "8b1.4" },
        status: "Failed",
        error: canary,
        proposal: p,
        applied: 0,
      },
    ],
  };
}
async function collect(
  batch: Batch,
  storage?: Parameters<typeof shareSafeDiagnosticReport>[2],
) {
  let text = "";
  for await (const chunk of shareSafeDiagnosticReport(
    batch,
    batch.entries,
    storage,
  ))
    text += chunk;
  return text;
}
test("8C.1.1 share-safe allowlist preserves technical metrics and excludes private nested fields and arbitrary errors", async () => {
  const b = reportFixture(),
    p = b.entries[0]!.proposal!;
  Object.assign(p.compactDiagnostics!, {
    credentials: { authorization: canary },
    evidence: [{ excerpt: canary }],
    candidates: [{ id: canary, label: canary }],
    assignments: [{ id: canary }],
    configuration: {
      inference: {
        apiBaseURL: "http://192.168.42.99:9999",
        connectionName: canary,
        headers: { Authorization: canary },
      },
    },
    completion: { warnings: [canary], nested: { error: canary } },
  });
  Object.assign(p, {
    diagnostics: { prompts: canary, responses: canary },
    attachments: [{ filename: canary }],
    warnings: [canary],
  });
  const text = await collect(b),
    result = JSON.parse(text);
  assert.ok(!text.includes(canary));
  for (const secret of [
    "192.168.42.99",
    "987654321",
    "Bavaria",
    "Synthetic Author",
    "geo.bavaria",
    "authorization",
    "apiBaseURL",
    "filename",
  ])
    assert.ok(!text.includes(secret), secret);
  assert.equal(result.pluginVersion, "0.8.15");
  assert.equal(result.algorithmVersion, "8b1.4");
  assert.equal(result.inference.provider, "basalt");
  assert.equal(result.inference.modelIdentifier, "qwen3-30b-a3b");
  assert.equal(result.metrics.processingMs.value, 123);
  assert.equal(result.metrics.embeddingReused.value, 42);
  assert.equal(result.dimensions.geography.evaluated, 1);
  assert.equal(result.errors.processing, 1);
});

test("8C.1.1 unusual values in allowed fields cannot smuggle strings, keys or objects into support reports", async () => {
  const b = reportFixture(),
    d = b.entries[0]!.proposal!.compactDiagnostics!;
  b.pluginVersion = canary;
  b.entries[0]!.history!.classificationRevision = canary;
  b.configuration!.inference.modelIdentifier = "/Users/private/" + canary;
  b.configuration!.inference.provider = canary as never;
  b.configuration!.inference.contextTokens = { nested: canary } as never;
  Object.assign(d.metrics, {
    processingMs: canary,
    embeddingRequests: Infinity,
    [canary]: 1,
  });
  d.dimensions = [
    { id: canary, status: canary, evaluated: { nested: canary } },
  ];
  const text = await collect(b),
    r = JSON.parse(text);
  assert.ok(!text.includes(canary));
  assert.equal(r.pluginVersion, null);
  assert.equal(r.inference.modelIdentifier, null);
  assert.equal(r.inference.parameters.contextTokens, null);
  assert.equal(r.metrics.processingMs.value, null);
  assert.equal(r.metrics.embeddingRequests.value, null);
});

test("8C.1.1 missing diagnostics and failed reads report availability without error text or inference", async () => {
  const b = reportFixture();
  delete b.entries[0]!.proposal!.compactDiagnostics;
  const text = await collect(b, {
    compactDiagnostics: async () => {
      throw Error(canary);
    },
  });
  const r = JSON.parse(text);
  assert.ok(!text.includes(canary));
  assert.equal(r.diagnostics.unavailable, 1);
  assert.equal(r.errors.diagnosticRead, 1);
  assert.equal(r.metrics.inventory.value, null);
});

test("8C.1.1 settings rollback after a write-then-throw never revives deleted tokens", () => {
  for (const semantic of [false, true]) {
    const f = fixture(),
      old = new Map<string, unknown>();
    let attempts = 0;
    const prefs = {
      get: f.prefs.get,
      set: (key: string, value: unknown) => {
        if (!old.has(key)) old.set(key, f.prefs.get(key));
        f.prefs.set(key, value);
        if (attempts++ === 0) throw Error("Synthetic post-write failure");
      },
    };
    const settings = readSemanticSettings(prefs);
    assert.throws(
      () =>
        semantic
          ? writeSemanticSettings(
              prefs,
              { ...settings, auth: "none" },
              f.credentials,
            )
          : writeProfiles(
              prefs,
              { ...f.state, profiles: [{ ...f.a, auth: "none" }, f.b] },
              f.credentials,
            ),
      /could not be saved/u,
    );
    for (const [key, value] of old) assert.equal(f.prefs.get(key), value);
    assert.equal(
      sessionCredentials(f.storage).get(
        semantic ? embeddingProfile(settings) : f.a,
      ),
      undefined,
    );
  }
});

test("8C.1.1 full startup reconciliation removes orphaned, untrusted and externally changed credential identities", () => {
  const f = fixture();
  const restored = sessionCredentials(f.storage);
  const changed = { ...f.a, apiBaseURL: "http://192.168.42.10:8080/v1" };
  restored.reconcile(
    [changed, embeddingProfile(readSemanticSettings(f.prefs))],
    "all",
  );
  assert.equal(sessionCredentials(f.storage).get(f.a), undefined);
  assert.equal(sessionCredentials(f.storage).get(f.b), undefined);
  assert.equal(
    sessionCredentials(f.storage).get(
      embeddingProfile(readSemanticSettings(f.prefs)),
    ),
    "synthetic-embedding-secret",
  );
});

test("8C.1.1 failed rollback still cannot redirect credentials or revive the old persisted secret", () => {
  const f = fixture();
  let attempts = 0;
  const prefs = {
    get: f.prefs.get,
    set: (key: string, value: unknown) => {
      if (attempts++ === 0) f.prefs.set(key, value);
      throw Error("Synthetic persistent settings failure");
    },
  };
  assert.throws(
    () =>
      writeProfiles(
        prefs,
        {
          ...f.state,
          profiles: [{ ...f.a, apiBaseURL: "http://127.0.0.1:9876/v1" }, f.b],
        },
        f.credentials,
      ),
    /Check saved values/u,
  );
  const updated = readProfiles(f.prefs).profiles[0]!;
  assert.equal(updated.apiBaseURL, "http://127.0.0.1:9876/v1");
  assert.throws(
    () => connectionSnapshot(updated, sessionCredentials(f.storage)),
    /token/u,
  );
  assert.equal(sessionCredentials(f.storage).get(f.a), undefined);
});
