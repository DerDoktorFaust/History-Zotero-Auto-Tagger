import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { preferencesFixture } from "./fixtures/preferences-dom.ts";
import { bindPane } from "../src/zotero/preferences.ts";
import { PREFERENCE_DEBOUNCE_MS } from "../src/zotero/preferences-autosave.ts";
import {
  newProfile,
  writeProfiles,
  readProfiles,
  sessionCredentials,
  activeConnection,
} from "../src/llm/profiles.ts";
import {
  readSemanticSettings,
  writeSemanticSettings,
  semanticDefaults,
  SEMANTIC_KEY,
  embeddingProfile,
} from "../src/semantic/settings.ts";
import { readAdmissionLimits } from "../src/classification/adaptive.ts";
import {
  nativeSemanticRetrieval,
  type SemanticHost,
} from "../src/zotero/semantic.ts";
import { nativeInferenceFixture } from "./native-inference-fixture.mjs";
import { engine, proposal } from "./fixtures/batch.ts";
import { BatchQueue, type Batch } from "../src/batch.ts";
import {
  Cancellation,
  LocalModelClient,
  RequestBudget,
} from "../src/llm/client.ts";
import { zoteroTransport } from "../src/zotero/local-transport.ts";
import { memoryCache } from "../src/semantic/cache.ts";
const markup = readFileSync(
  new URL("../plugin/content/preferences.xhtml", import.meta.url),
  "utf8",
);
function storage() {
  const data = new Map<string, unknown>();
  const writes: string[] = [];
  let secret: string | undefined,
    failPrefs = false,
    failCredentials = false;
  const prefs = {
    get: (key: string) => data.get(key),
    set: (key: string, value: unknown) => {
      if (failPrefs) throw new Error("Preference storage unavailable");
      writes.push(key);
      data.set(key, value);
    },
  };
  const protectedStorage = {
    read: () => secret,
    write: (value: string) => {
      if (failCredentials)
        throw new Error("Sensitive credential failure: fixture-new-token");
      secret = value;
    },
  };
  const credentials = sessionCredentials(protectedStorage);
  const first = {
    ...newProfile("first"),
    connectionName: "First",
    modelIdentifier: "initial-chat",
    auth: "bearer" as const,
  };
  const second = {
    ...newProfile("second"),
    connectionName: "Second",
    modelIdentifier: "other-chat",
  };
  writeProfiles(prefs, {
    version: 1,
    activeId: first.id,
    profiles: [first, second],
  });
  writeSemanticSettings(prefs, { ...semanticDefaults, auth: "bearer" });
  credentials.set(first, "fixture-chat-token");
  credentials.set(
    embeddingProfile(readSemanticSettings(prefs)),
    "fixture-embedding-token",
  );
  writes.length = 0;
  return {
    prefs,
    data,
    writes,
    credentials,
    protectedStorage,
    first,
    second,
    failPrefs: (value = true) => {
      failPrefs = value;
    },
    failCredentials: (value = true) => {
      failCredentials = value;
    },
  };
}
function ui(saved = storage(), restarted = false) {
  const surface = preferencesFixture(markup);
  let reads = 0,
    cacheWrites = 0,
    clears = 0,
    confirmations = 0;
  const credentials = restarted
    ? sessionCredentials(saved.protectedStorage)
    : saved.credentials;
  const host: SemanticHost = {
    Prefs: saved.prefs,
    HistoryAutoTaggerCredentials: credentials,
    HistoryAutoTaggerSemantic: {
      vocabulary: async () => {
        reads++;
        return engine;
      },
      cache: {
        read: async () => {
          reads++;
          return undefined;
        },
        write: async () => {
          cacheWrites++;
        },
        clear: async () => {
          clears++;
        },
      },
      documents: {
        read: async () => {
          reads++;
          return undefined;
        },
        write: async () => {
          cacheWrites++;
        },
        clear: async () => {
          clears++;
        },
      },
    },
  };
  bindPane(surface.root, host, {
    alert: () => {},
    confirm: () => {
      confirmations++;
      return true;
    },
  });
  const edit = async (id: string, value: string, event = "change") => {
    surface.get(id).value = value;
    await surface.get(id).emit(event);
  };
  const close = () => surface.parent.emit("unload");
  return {
    ...surface,
    saved,
    host,
    credentials,
    edit,
    close,
    counts: () => ({ reads, cacheWrites, clears, confirmations }),
    settle: () => new Promise((r) => setTimeout(r, 0)),
  };
}
test("checkboxes and dropdowns persist immediately and text persists after debounce across reopen/restart", async () => {
  const f = ui();
  await f.settle();
  f.get("history-developerDiagnostics").checked = true;
  await f.get("history-developerDiagnostics").emit("change");
  await f.edit("history-analysis", "thorough");
  await f.edit("history-model", "debounced-chat", "input");
  assert.equal(
    readProfiles(f.saved.prefs).profiles[0]!.modelIdentifier,
    "initial-chat",
  );
  await new Promise((r) => setTimeout(r, PREFERENCE_DEBOUNCE_MS + 30));
  assert.equal(
    readProfiles(f.saved.prefs).profiles[0]!.modelIdentifier,
    "debounced-chat",
  );
  await f.close();
  const reopened = ui(f.saved, true);
  assert.equal(reopened.get("history-model").value, "debounced-chat");
  assert.equal(reopened.get("history-analysis").value, "thorough");
  assert.equal(reopened.get("history-developerDiagnostics").checked, true);
  assert.equal(
    reopened.credentials.get(readProfiles(f.saved.prefs).profiles[0]!),
    "fixture-chat-token",
  );
  await reopened.close();
});
test("invalid partial URLs preserve persisted endpoint and do not block independent valid checkbox/numeric edits", async () => {
  const f = ui();
  await f.settle();
  await f.edit("history-url", "http://192.", "input");
  await f.edit("history-maxRequests", "9", "input");
  await f.edit("history-analysis", "thorough");
  const p = readProfiles(f.saved.prefs).profiles[0]!;
  assert.equal(p.apiBaseURL, f.saved.first.apiBaseURL);
  assert.equal(p.maxRequests, 9);
  assert.equal(p.thorough, true);
  assert.equal(f.get("history-url").getAttribute("aria-invalid"), "true");
  assert.ok(
    f
      .get("history-url")
      .getAttribute("aria-describedby")
      ?.includes("history-url-validation"),
  );
  assert.ok(
    Array.from(f.root.children).some(
      (node) =>
        node.getAttribute("id") === "history-url-validation" &&
        !!node.textContent,
    ),
  );
  assert.ok(f.get("history-status").textContent.includes("not saved"));
  assert.equal(f.credentials.get(p), "fixture-chat-token");
  await f.edit("history-url", "http://127.0.0.1:1234/v1");
  assert.equal(f.get("history-url").hasAttribute("aria-invalid"), false);
  await f.close();
});
test("invalid/blank numeric values preserve the last valid value, including coupled context/output validation", async () => {
  const f = ui();
  for (const value of ["", "-1", "12.5", "NaN"]) {
    await f.edit("history-maxRequests", value);
    assert.equal(
      readProfiles(f.saved.prefs).profiles[0]!.maxRequests,
      f.saved.first.maxRequests,
    );
  }
  await f.edit("history-maxRequests", "6");
  await f.edit("history-generationTokens", "3000");
  await f.edit("history-contextTokens", "4096", "input");
  await f.edit("history-generationTokens", "900", "input");
  await f.get("history-generationTokens").emit("blur");
  const p = readProfiles(f.saved.prefs).profiles[0]!;
  assert.equal(p.contextTokens, 4096);
  assert.equal(p.generationTokens, 900);
  await f.close();
});
test("profile switching flushes the old profile and does not activate the selected editing profile", async () => {
  const f = ui();
  await f.edit("history-model", "pending-first", "input");
  await f.edit("history-profiles", "second");
  assert.equal(
    readProfiles(f.saved.prefs).profiles[0]!.modelIdentifier,
    "pending-first",
  );
  assert.equal(f.get("history-model").value, "other-chat");
  await f.edit("history-model", "pending-second", "input");
  await f.edit("history-profiles", "first");
  const state = readProfiles(f.saved.prefs);
  assert.equal(state.activeId, "first");
  assert.equal(state.profiles[1]!.modelIdentifier, "pending-second");
  assert.equal(f.get("history-model").value, "pending-first");
  await f.close();
});
test("close flushes valid pending connection, semantic, admission and retention edits before clearing token fields", async () => {
  const f = ui();
  await f.edit("history-model", "closed-chat", "input");
  await f.edit("history-semantic-model", "closed-embedding", "input");
  await f.edit("history-admission-maxAdditional", "17", "input");
  await f.edit("history-retention-limit", "75", "input");
  await f.edit("history-token", "fixture-new-token", "input");
  await f.close();
  const p = readProfiles(f.saved.prefs).profiles[0]!;
  assert.equal(p.modelIdentifier, "closed-chat");
  assert.equal(
    readSemanticSettings(f.saved.prefs).modelIdentifier,
    "closed-embedding",
  );
  assert.equal(readAdmissionLimits(f.saved.prefs).maxAdditional, 17);
  assert.equal(f.credentials.get(p), "fixture-new-token");
  assert.equal(f.get("history-token").value, "");
  const reopened = ui(f.saved, true);
  assert.equal(reopened.get("history-retention-limit").value, "75");
  assert.equal(reopened.get("history-token").value, "");
  await reopened.close();
});
test("blank token fields preserve secrets; auth changes invalidate both persisted identities", async () => {
  const f = ui();
  await f.edit("history-token", "");
  await f.edit("history-semantic-token", "");
  await f.edit("history-auth", "none");
  await f.edit("history-auth", "bearer");
  await f.edit("history-semantic-auth", "none");
  await f.edit("history-semantic-auth", "bearer");
  assert.equal(
    f.credentials.get(readProfiles(f.saved.prefs).profiles[0]!),
    undefined,
  );
  assert.equal(
    f.credentials.get(embeddingProfile(readSemanticSettings(f.saved.prefs))),
    undefined,
  );
  await f.command("history-forget");
  assert.equal(
    f.credentials.get(readProfiles(f.saved.prefs).profiles[0]!),
    undefined,
  );
  assert.equal(
    f.credentials.get(embeddingProfile(readSemanticSettings(f.saved.prefs))),
    undefined,
  );
  await f.close();
});
test("both token fields reject whitespace without replacing saved credentials", async () => {
  const f = ui();
  const original = f.saved.protectedStorage.read();
  for (const field of ["history-token", "history-semantic-token"]) {
    await f.edit(field, " fixture:token ");
    assert.equal(f.get(field).getAttribute("aria-invalid"), "true");
    assert.equal(f.saved.protectedStorage.read(), original);
  }
  await f.close();
});
test("tokens persist exclusively through protected storage and endpoint changes do not reuse old endpoint credentials", async () => {
  const f = ui();
  await f.edit("history-token", "fixture-new-token");
  await f.edit("history-semantic-token", "fixture-new-embedding-token");
  assert.ok(!JSON.stringify([...f.saved.data]).includes("fixture-new-token"));
  assert.ok(
    !JSON.stringify([...f.saved.data]).includes("fixture-new-embedding-token"),
  );
  await f.edit("history-url", "http://127.0.0.1:4444/v1");
  assert.equal(
    f.credentials.get(readProfiles(f.saved.prefs).profiles[0]!),
    undefined,
  );
  await f.edit("history-url", f.saved.first.apiBaseURL);
  assert.equal(
    f.credentials.get(readProfiles(f.saved.prefs).profiles[0]!),
    undefined,
  );
  await f.close();
  const restart = ui(f.saved, true);
  assert.equal(
    restart.credentials.get(
      embeddingProfile(readSemanticSettings(f.saved.prefs)),
    ),
    "fixture-new-embedding-token",
  );
  await restart.close();
});
test("storage and secure-token failures report inline errors without exposing or replacing secrets", async () => {
  const f = ui();
  f.saved.failPrefs();
  await f.edit("history-model", "cannot-save");
  assert.equal(
    readProfiles(f.saved.prefs).profiles[0]!.modelIdentifier,
    "initial-chat",
  );
  assert.equal(f.get("history-model").getAttribute("aria-invalid"), "true");
  f.saved.failPrefs(false);
  await f.edit("history-model", "recovered");
  f.saved.failCredentials();
  await f.edit("history-token", "fixture-new-token");
  assert.equal(
    f.credentials.get(readProfiles(f.saved.prefs).profiles[0]!),
    "fixture-chat-token",
  );
  assert.equal(f.get("history-token").getAttribute("aria-invalid"), "true");
  assert.ok(
    Array.from(f.root.children).every(
      (node) => !node.textContent?.includes("fixture-new-token"),
    ),
  );
  assert.ok(!f.get("history-status").textContent.includes("fixture-new-token"));
  f.saved.failCredentials(false);
  f.get("history-token").value = "";
  await f.close();
});
test("autosaves never contact servers, probe/discover, operate on caches, confirm actions or change active profiles", async (t) => {
  const native = nativeInferenceFixture(() => {
    throw new Error("Unexpected automatic request");
  });
  const globals = globalThis as Record<string, unknown>;
  const oldComponents = globals.Components,
    oldServices = globals.Services;
  globals.Components = native.components;
  globals.Services = native.services;
  t.after(() => {
    globals.Components = oldComponents;
    globals.Services = oldServices;
  });
  const f = ui();
  await f.settle();
  const baseline = f.counts();
  await f.edit("history-model", "changed-chat");
  await f.edit("history-semantic-model", "changed-embedding");
  await f.edit("history-semantic-mode", "plain");
  f.get("history-semantic-enabled").checked = true;
  await f.get("history-semantic-enabled").emit("change");
  await f.edit("history-semantic-cache-preset", "256");
  await f.edit("history-admission-maxCandidates", "100");
  assert.deepEqual(f.counts(), baseline);
  assert.equal(native.opened.length, 0);
  assert.equal(readProfiles(f.saved.prefs).activeId, "first");
  await f.close();
});
test("new/copied profiles autosave without activation and activation remains an explicit action", async () => {
  const f = ui();
  await f.command("history-copy");
  await f.edit("history-name", "Copied connection");
  const state = readProfiles(f.saved.prefs),
    copied = state.profiles.find(
      (p) => p.connectionName === "Copied connection",
    )!;
  assert.ok(copied);
  assert.equal(state.activeId, "first");
  assert.equal(f.credentials.get(copied), undefined);
  await f.command("history-activate");
  assert.equal(readProfiles(f.saved.prefs).activeId, copied.id);
  await f.close();
});
test("private endpoint trust is explicit and an incomplete URL cannot inherit old trust", async () => {
  const f = ui();
  await f.edit("history-url", "http://192.168.1.10:8000/v1");
  assert.equal(
    readProfiles(f.saved.prefs).profiles[0]!.apiBaseURL,
    f.saved.first.apiBaseURL,
  );
  f.get("history-trust").checked = true;
  await f.get("history-trust").emit("change");
  assert.equal(
    readProfiles(f.saved.prefs).profiles[0]!.trustedEndpoint,
    "http://192.168.1.10:8000/v1",
  );
  await f.edit("history-url", "http://192.168.1.", "input");
  assert.equal(f.get("history-trust").checked, false);
  await f.close();
});
test("a running multi-item job retains its captured model, budgets, token and admission settings", async () => {
  const before = ui();
  await before.edit("history-token", "fixture:chat-token");
  await before.close();
  const f = ui(before.saved, true);
  const snapshot = activeConnection(f.host),
    limits = readAdmissionLimits(f.saved.prefs);
  const native = nativeInferenceFixture(
    (request: { body: { model: string }; headers: Record<string, string> }) => {
      assert.equal(request.body.model, "initial-chat");
      assert.equal(request.headers.authorization, "Bearer fixture:chat-token");
      return {
        status: 200,
        body: {
          choices: [
            { finish_reason: "stop", message: { content: '{"ok":true}' } },
          ],
        },
      };
    },
  );
  const batch: Batch = {
    version: 1,
    id: "snapshot-test",
    pluginVersion: "fixture",
    timestamp: "2026-12-27",
    elapsedMs: 0,
    finished: false,
    rejected: [],
    entries: [1, 2].map((id) => ({
      id,
      libraryID: 1,
      key: `ITEM${id}`,
      title: "Synthetic item",
      status: "Queued",
      elapsedMs: 0,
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
      await f.edit("history-model", "future-chat");
      await f.edit("history-maxRequests", "9");
      await f.edit("history-token", "fixture-future-token");
      await f.edit("history-admission-maxAdditional", "19");
    }
    const client = new LocalModelClient(
      snapshot.settings,
      zoteroTransport(snapshot.settings, snapshot.token, native),
    );
    await client.complete(
      [{ role: "user", content: "Return synthetic JSON" }],
      new RequestBudget(snapshot.settings),
      new Cancellation(),
    );
    assert.equal(snapshot.settings.maxRequests, f.saved.first.maxRequests);
    assert.equal(limits.maxAdditional, 32);
    entry.proposal = proposal();
  });
  assert.equal(native.opened.length, 2);
  assert.equal(
    activeConnection(f.host).settings.modelIdentifier,
    "future-chat",
  );
  assert.equal(activeConnection(f.host).token, "fixture-future-token");
  await f.close();
});
test("embedding credentials and settings are captured for the job and change only for later jobs", async (t) => {
  const before = ui();
  await before.edit("history-semantic-token", "fixture:embedding-token");
  await before.close();
  const f = ui(before.saved, true);
  const cache = memoryCache();
  f.host.HistoryAutoTaggerSemantic!.cache = cache;
  const original = readSemanticSettings(f.saved.prefs);
  let limitReads = 0;
  f.host.HistoryAutoTaggerSemantic!.documents!.limitBytes = () => {
    limitReads++;
    return 32 * 1024 * 1024;
  };
  const retrieval = nativeSemanticRetrieval(f.host, original);
  await f.edit("history-semantic-cache-preset", "256");
  await f.edit("history-semantic-model", "future-embedding");
  await f.edit("history-semantic-token", "fixture-future-embedding-token");
  const native = nativeInferenceFixture(
    (request: {
      body: { input: string[]; model: string };
      headers: Record<string, string>;
    }) => {
      assert.equal(request.body.model, original.modelIdentifier);
      assert.equal(
        request.headers.authorization,
        "Bearer fixture:embedding-token",
      );
      return {
        status: 200,
        body: {
          model: original.modelIdentifier,
          data: request.body.input.map((_, index) => ({
            index,
            embedding: [1, 0, 0],
          })),
        },
      };
    },
  );
  const globals = globalThis as Record<string, unknown>;
  const oldComponents = globals.Components,
    oldServices = globals.Services;
  globals.Components = native.components;
  globals.Services = native.services;
  t.after(() => {
    globals.Components = oldComponents;
    globals.Services = oldServices;
  });
  const result = await retrieval.prepare(
    engine,
    [
      {
        id: "title",
        text: "Synthetic historical scope",
        location: "Title",
        kind: "title",
      },
    ],
    new Cancellation(),
  );
  assert.equal(result.diagnostics.status, "success");
  assert.equal(
    limitReads,
    1,
    "A running job retains its captured cache capacity",
  );
  assert.ok(native.opened.length > 0);
  assert.equal(
    readSemanticSettings(f.saved.prefs).modelIdentifier,
    "future-embedding",
  );
  await f.close();
});
test("redundant save/discard controls are absent while consequential actions remain explicit", () => {
  for (const id of [
    "history-save",
    "history-reset",
    "history-semantic-save",
    "history-semantic-save-advanced",
    "history-semantic-reset",
    "history-retention-save",
    "history-admission-save",
  ])
    assert.ok(!markup.includes(`id="${id}"`));
  for (const id of [
    "history-activate",
    "history-test",
    "history-discover",
    "history-semantic-test",
    "history-semantic-discover",
    "history-semantic-rebuild",
    "history-semantic-clear-documents",
    "history-semantic-clear-vocabulary",
  ])
    assert.ok(markup.includes(`id="${id}"`));
});
test("valid pending tokens flush despite unrelated invalid numeric edits", async () => {
  const f = ui();
  await f.edit("history-maxRequests", "", "input");
  await f.edit("history-semantic-expansion-subject", "", "input");
  await f.edit("history-token", "fixture-valid-chat-token", "input");
  await f.edit(
    "history-semantic-token",
    "fixture-valid-embedding-token",
    "input",
  );
  await f.close();
  assert.equal(
    f.credentials.get(readProfiles(f.saved.prefs).profiles[0]!),
    "fixture-valid-chat-token",
  );
  assert.equal(
    f.credentials.get(embeddingProfile(readSemanticSettings(f.saved.prefs))),
    "fixture-valid-embedding-token",
  );
  assert.equal(
    readProfiles(f.saved.prefs).profiles[0]!.maxRequests,
    f.saved.first.maxRequests,
  );
});

test("8C.1.1 LAN HTTP trust and warnings are durable, endpoint-specific and never interrupt a batch", async () => {
  const f = ui();
  await f.edit("history-url", "http://192.168.42.10:8080/v1");
  f.get("history-trust").checked = true;
  await f.get("history-trust").emit("change");
  assert.match(
    f.get("history-network").textContent,
    /HTTP is unencrypted.*Trusting this endpoint does not encrypt/u,
  );
  await f.edit("history-semantic-url", "http://192.168.42.11:8080/v1");
  f.get("history-semantic-trust").checked = true;
  await f.get("history-semantic-trust").emit("change");
  assert.match(
    f.get("history-semantic-network").textContent,
    /HTTP is unencrypted.*Trusting this endpoint does not encrypt/u,
  );
  const counts = f.counts();
  assert.equal(counts.confirmations, 0);
  await f.close();
  const restarted = ui(f.saved, true);
  assert.equal(restarted.get("history-trust").checked, true);
  assert.equal(restarted.get("history-semantic-trust").checked, true);
  // Changing scheme needs a fresh trust decision, including for the same IP.
  await restarted.edit("history-url", "https://192.168.42.10:8080/v1", "input");
  assert.equal(restarted.get("history-trust").checked, false);
  assert.match(
    restarted.get("history-network").textContent,
    /HTTPS requires a trusted certificate/u,
  );
  await restarted.close();
});

test("8C.1.1 failed sensitive autosave shows missing credentials and preserves the original settings", async () => {
  const f = ui();
  f.saved.failPrefs();
  await f.edit("history-url", "http://127.0.0.1:45678/v1");
  assert.equal(
    readProfiles(f.saved.prefs).profiles[0]!.apiBaseURL,
    f.saved.first.apiBaseURL,
  );
  assert.equal(f.credentials.get(f.saved.first), undefined);
  assert.equal(f.get("history-url").getAttribute("aria-invalid"), "true");
  assert.ok(
    Array.from(f.root.children).some((node) =>
      node.textContent?.includes("Removed tokens stay forgotten"),
    ),
  );
  f.saved.failPrefs(false);
  await f.edit("history-url", f.saved.first.apiBaseURL);
  assert.match(
    f.get("history-credential-status").textContent,
    /No saved token/u,
  );
  await f.close();
  const restarted = ui(f.saved, true);
  assert.equal(restarted.credentials.get(f.saved.first), undefined);
  await restarted.close();
});

test("8C.1.1 malformed saved embedding settings remain repairable and cannot revive old tokens", async () => {
  const f = ui();
  f.saved.data.set(SEMANTIC_KEY, "{malformed-synthetic-settings");
  await f.edit("history-semantic-model", "repaired-model");
  const repaired = readSemanticSettings(f.saved.prefs);
  assert.equal(repaired.modelIdentifier, "repaired-model");
  assert.equal(f.credentials.get(embeddingProfile(repaired)), undefined);
  assert.equal(f.credentials.get(f.saved.first), "fixture-chat-token");
  await f.close();
  const restarted = ui(f.saved, true);
  assert.equal(
    restarted.credentials.get(embeddingProfile(repaired)),
    undefined,
  );
  await restarted.close();
});

test("legacy chronology choices are ignored without resetting saved connections", () => {
  const key = "extensions.history-zotero-auto-tagger.connections";
  const profile = newProfile("existing");
  const saved = JSON.stringify({
    version: 1,
    activeId: profile.id,
    profiles: [
      {
        ...profile,
        modelIdentifier: "saved-model",
        chronologyArchitecture: "combined",
      },
    ],
  });
  const decoded = readProfiles({
    get: (name) => (name === key ? saved : undefined),
  });
  assert.equal(decoded.activeId, profile.id);
  assert.equal(decoded.profiles[0]?.modelIdentifier, "saved-model");
  assert.ok(!Object.hasOwn(decoded.profiles[0]!, "chronologyArchitecture"));
});
