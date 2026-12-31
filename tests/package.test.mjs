import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { unzipSync, strFromU8 } from "fflate";
import { createContext, runInContext } from "node:vm";
import process from "node:process";
import { Buffer } from "node:buffer";
import { readUpdateEntries } from "../scripts/update-policy.mjs";
import { URL } from "node:url";
import { TextDecoder, TextEncoder } from "node:util";
import { preferencesFixture } from "./fixtures/preferences-dom.ts";
import { ReviewTestNode } from "./review-dom.ts";
import { nativeBatchStorage } from "../src/zotero/batch-storage.ts";
import { nativeInferenceFixture } from "./native-inference-fixture.mjs";
import {
  setTimeout,
  clearTimeout,
  setInterval,
  clearInterval,
} from "node:timers";

test("production XPI contains only plugin assets and is byte-reproducible", async (t) => {
  const version = JSON.parse(
    await readFile(new URL("../package.json", import.meta.url)),
  ).version;
  const artifact = new URL(
    `../dist/history-zotero-auto-tagger-${version}.xpi`,
    import.meta.url,
  );
  const build = () => execFileSync(process.execPath, ["scripts/build.mjs"]);
  build();
  const bytes = await readFile(artifact);
  build();
  assert.deepEqual(await readFile(artifact), bytes);
  const files = unzipSync(bytes);
  assert.deepEqual(Object.keys(files).sort(), [
    "LICENSE",
    "LICENSES/CC-BY-4.0.txt",
    "LICENSING.md",
    "THIRD-PARTY-NOTICES.md",
    "bootstrap.js",
    "content/preferences.js",
    "content/preferences.xhtml",
    "content/review.css",
    "content/review.xhtml",
    "manifest.json",
    "prefs.js",
    "vocabulary/scholarly-vocabulary.json",
  ]);
  assert.deepEqual(
    Buffer.from(files["vocabulary/scholarly-vocabulary.json"]),
    await readFile(
      new URL("../vocabulary/scholarly-vocabulary.json", import.meta.url),
    ),
  );
  const manifest = JSON.parse(strFromU8(files["manifest.json"]));
  assert.equal(manifest.applications.zotero.strict_min_version, "11.0");
  assert.equal(manifest.applications.zotero.strict_max_version, "11.*");
  assert.equal(
    manifest.applications.zotero.id,
    "history-auto-tagger@history-zotero-auto-tagger",
  );
  assert.equal(
    manifest.applications.zotero.update_url,
    "https://raw.githubusercontent.com/DerDoktorFaust/History-Zotero-Auto-Tagger/main/updates.json",
  );
  readUpdateEntries(
    JSON.parse(
      await readFile(new URL("../updates.json", import.meta.url), "utf8"),
    ),
  );
  const defaultPrefs = new Map();
  runInContext(
    strFromU8(files["prefs.js"]),
    createContext({
      pref: (name, value) => defaultPrefs.set(name, value),
    }),
  );
  assert.equal(
    defaultPrefs.get("extensions.history-zotero-auto-tagger.apiBaseURL"),
    "http://127.0.0.1:1234/v1",
  );
  assert.equal(
    defaultPrefs.get("extensions.history-zotero-auto-tagger.modelIdentifier"),
    "",
  );
  const markup = strFromU8(files["content/preferences.xhtml"]);
  assert.match(markup, /history-profiles/);
  assert.doesNotMatch(markup, /id="history-save"/);
  assert.match(markup, /save automatically/);
  assert.match(markup, /history-semantic-enabled/);
  assert.match(markup, /history-semantic-rebuild/);
  assert.match(markup, /type="password"/);
  assert.doesNotMatch(markup, /preference=/);

  let reads = 0;
  let registered;
  const reports = [];
  const pub = {
    id: 1,
    libraryID: 1,
    key: "TEST0001",
    itemTypeID: 1,
    isRegularItem: () => true,
    getDisplayTitle: () => "History of Bavaria",
    getField: (field) =>
      field === "title"
        ? "History of Bavaria"
        : field === "abstractNote"
          ? "A study of Bavaria."
          : "",
    getCreatorsJSON: () => [],
    getAttachments: () => [],
    getTags: () => [{ tag: "Germany", type: 0 }],
    loadDataType: async (type) => {
      assert.equal(type, "tags");
    },
    setTags: () => {
      throw new Error("Bibliographic write attempted");
    },
    save: () => {
      throw new Error("Bibliographic write attempted");
    },
  };
  const publications = new Map([[pub.id, pub]]);
  defaultPrefs.set(
    "extensions.history-zotero-auto-tagger.modelIdentifier",
    "mock-local",
  );
  let inferenceCalls = 0;
  let embeddingCalls = 0;
  let switchDuringRun = false;
  let expectSecond = false;
  const prefKey = "extensions.history-zotero-auto-tagger.connections";
  const native = nativeInferenceFixture(({ method, url, body, headers }) => {
    if (url === "http://127.0.0.1:4567/v1/embeddings") {
      embeddingCalls++;
      assert.equal(body.model, "text-embedding-qwen3-embedding-0.6b");
      assert.equal(headers.authorization, undefined);
      return {
        status: 200,
        body: {
          model: body.model,
          data: body.input.map((_, index) => ({ index, embedding: [1, 0, 0] })),
        },
      };
    }
    assert.ok(
      url.startsWith(
        expectSecond
          ? "http://127.0.0.1:4321/compat/v1/"
          : "http://127.0.0.1:1234/v1/",
      ),
    );
    assert.equal(
      headers.authorization,
      expectSecond ? "Bearer second-fixture-token" : undefined,
    );
    if (method === "GET")
      return { status: 200, body: { data: [{ id: "mock-local" }] } };
    inferenceCalls++;
    const req = body;
    assert.equal(req.model, expectSecond ? "mock-second" : "mock-local");
    const schema = req.response_format?.json_schema?.schema;
    let data;
    if (schema?.properties?.ok) data = { ok: true };
    else if (schema?.properties?.scopes) data = { scopes: [] };
    else if (schema?.properties?.concepts) {
      if (switchDuringRun) {
        switchDuringRun = false;
        const state = JSON.parse(defaultPrefs.get(prefKey));
        defaultPrefs.set(
          prefKey,
          JSON.stringify({ ...state, activeId: "second" }),
        );
      }
      data = {
        concepts: [
          { facet: "geography", concept: "Bavaria", uncertain: false },
        ],
        queries: [],
      };
    } else {
      const payload = JSON.parse(req.messages[1].content);
      data = {
        decisions: payload.expectedIds.map((id) => ({
          id,
          score: [
            "geo.bavaria",
            "geo.germany",
            "geo.central-europe",
            "geo.europe",
          ].includes(id)
            ? 3
            : 0,
          rationale: [
            "geo.bavaria",
            "geo.germany",
            "geo.central-europe",
            "geo.europe",
          ].includes(id)
            ? "Substantive geographical focus."
            : "No substantive focus.",
          evidence: [
            "geo.bavaria",
            "geo.germany",
            "geo.central-europe",
            "geo.europe",
          ].includes(id)
            ? ["M-title-1"]
            : [],
        })),
        checks: payload.checkDimensions.map((id) => ({
          id,
          status: "not_applicable",
          rationale: "No substantive focus.",
        })),
      };
    }
    return {
      status: 200,
      body: {
        choices: [
          {
            finish_reason: "stop",
            message: { content: JSON.stringify(data) },
          },
        ],
      },
    };
  });
  native.components.classes["@mozilla.org/security/sdr;1"] = {
    getService: () => ({
      encryptString: (value) => Buffer.from(value).toString("base64"),
      decryptString: (value) => Buffer.from(value, "base64").toString("utf8"),
    }),
  };
  let chromeRegistered = false;
  native.components.classes["@mozilla.org/addons/addon-manager-startup;1"] = {
    getService: () => ({
      registerChrome(uri, entries) {
        assert.equal(uri.spec, "jar:file:///test.xpi!/manifest.json");
        assert.deepEqual(JSON.parse(JSON.stringify(entries)), [
          ["content", "history-auto-tagger", "jar:file:///test.xpi!/content/"],
        ]);
        chromeRegistered = true;
        return {
          destruct() {
            chromeRegistered = false;
          },
        };
      },
    }),
  };
  const context = createContext({
    URL,
    Event: globalThis.Event,
    TextEncoder,
    TextDecoder,
    setTimeout,
    clearTimeout,
    Components: native.components,
    setInterval,
    clearInterval,
    Zotero: {
      Prefs: {
        get: (key) => defaultPrefs.get(key),
        set: (key, value) => defaultPrefs.set(key, value),
      },
      ItemTypes: { getName: () => "book" },
      Items: {
        getAsync: async () => pub,
        get: (id) => publications.get(id),
        getByLibraryAndKey: (_library, key) =>
          [...publications.values()].find((item) => item.key === key),
      },
      File: {
        getResourceAsync: async (uri) => {
          assert.equal(
            uri,
            "jar:file:///test.xpi!/vocabulary/scholarly-vocabulary.json",
          );
          reads++;
          return strFromU8(files["vocabulary/scholarly-vocabulary.json"]);
        },
      },
      PreferencePanes: {
        register: async () => "pane",
        unregister: () => {},
      },
      MenuManager: {
        registerMenu: (options) => {
          registered = options;
          return "menu";
        },
        unregisterMenu: () => true,
      },
      debug: () => {},
      logError: (error) => {
        throw error;
      },
    },
    IOUtils: { stat: async () => ({ type: "regular", size: 1 }) },
    Services: {
      ...native.services,
      prompt: { alert: (_parent, _title, report) => reports.push(report) },
    },
  });
  runInContext(strFromU8(files["bootstrap.js"]), context);
  assert.equal(typeof context.startup, "function");
  assert.equal(typeof context.shutdown, "function");
  t.after(() => context.shutdown());
  await context.startup({
    id: manifest.applications.zotero.id,
    rootURI: "jar:file:///test.xpi!/",
    version,
  });
  assert.equal(reads, 1);
  // Exercise the shipped entry points on a synthetic record with no attachment.
  const ui = preferencesFixture(markup);
  const fields = ui.nodes;
  context.document = {
    ...ui.root.ownerDocument,
    getElementById: (id) => fields.get(id),
  };
  runInContext(strFromU8(files["content/preferences.js"]), context);
  // Exercise the shipped autosave handlers, then the separately explicit test.
  fields.get("history-name").value = "Temporary profile";
  await fields.get("history-name").emit("change");
  fields.get("history-name").value = "LM Studio";
  await fields.get("history-name").emit("change");
  await ui.command("history-test");
  assert.match(reports.join("\n"), /Lightweight inference passed/);
  const state = JSON.parse(defaultPrefs.get(prefKey));
  assert.equal(state.profiles[0].modelIdentifier, "mock-local");
  // The shipped Semantic Retrieval form contacts its independently configured
  // server and saves only its own preference, preserving the active LLM profile.
  const llmStateBeforeSemantic = defaultPrefs.get(prefKey);
  fields.get("history-semantic-url").value = "http://127.0.0.1:4567/v1";
  await fields.get("history-semantic-url").emit("change");
  await ui.command("history-semantic-test");
  assert.equal(embeddingCalls, 1);
  assert.match(
    fields.get("history-semantic-status").textContent,
    /3 dimensions/,
  );
  fields.get("history-semantic-enabled").checked = false;
  await fields.get("history-semantic-enabled").emit("change");
  const semanticConfig = JSON.parse(
    defaultPrefs.get(
      "extensions.history-zotero-auto-tagger.semanticConnection",
    ),
  );
  assert.equal(semanticConfig.apiBaseURL, "http://127.0.0.1:4567/v1");
  assert.equal(semanticConfig.enabled, false);
  assert.deepEqual(semanticConfig.expansion, {
    subject: 3,
    concept: 3,
    method: 3,
    other: 2,
  });
  assert.equal(defaultPrefs.get(prefKey), llmStateBeforeSemantic);
  const second = {
    ...state.profiles[0],
    id: "second",
    connectionName: "Second profile",
    apiBaseURL: "http://127.0.0.1:4321/compat/v1",
    modelIdentifier: "mock-second",
    auth: "bearer",
  };
  context.Zotero.HistoryAutoTaggerCredentials.set(
    second,
    "second-fixture-token",
  );
  defaultPrefs.set(
    prefKey,
    JSON.stringify({ ...state, profiles: [...state.profiles, second] }),
  );
  // Exercise the new native review through the shipped menu and transport.
  const windows = [];
  const parentEvents = new ReviewTestNode("window");
  const parent = {
    closed: false,
    addEventListener: parentEvents.addEventListener.bind(parentEvents),
    removeEventListener: parentEvents.removeEventListener.bind(parentEvents),
    openDialog(url, _name, features) {
      assert.equal(chromeRegistered, true);
      assert.equal(url, "chrome://history-auto-tagger/content/review.xhtml");
      assert.match(features, /dialog=no/);
      const root = new ReviewTestNode("main");
      const events = new ReviewTestNode("window");
      const child = {
        closed: false,
        addEventListener: events.addEventListener.bind(events),
        close() {
          this.closed = true;
          events.fire("unload");
        },
      };
      child.document = {
        getElementById: () => root,
        createElementNS: (_ns, tag) => new ReviewTestNode(tag),
        createTextNode: (text) => {
          const node = new ReviewTestNode("text");
          node.textContent = text;
          return node;
        },
        defaultView: child,
      };
      windows.push({ root, child });
      return child;
    },
  };
  const stored = new Map();
  const storage = nativeBatchStorage("/synthetic", {
    exists: async (path) => stored.has(path),
    readJSON: async (path) => globalThis.structuredClone(stored.get(path)),
    writeJSON: async (path, value) => {
      stored.set(path, globalThis.structuredClone(value));
    },
  });
  context.Zotero.HistoryAutoTaggerBatches = {
    ...storage,
    export: async () => {},
  };
  const until = async (check) => {
    for (let i = 0; i < 200; i++) {
      if (check()) return;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    assert.fail("Packaged classification UI timed out");
  };
  const button = (root, label) =>
    root
      .all()
      .find((node) => node.tagName === "button" && node.textContent === label);
  const classify = async (item) => {
    const previousWindows = windows.length;
    const running = registered.menus[0].onCommand(
      {},
      {
        items: [item],
        menuElem: { ownerDocument: { defaultView: parent } },
      },
    );
    await until(
      () =>
        windows.length > previousWindows &&
        button(windows[previousWindows].root, "Run selected mode")?.disabled ===
          false,
    );
    button(windows[previousWindows].root, "Run selected mode").fire("click");
    await running;
  };
  const review = async (title) => {
    const manager = windows.find(
      ({ root }) => root.className === "classification-manager",
    ).root;
    button(manager, "View results").fire("click");
    await until(() => !!button(manager, title));
    const before = windows.length;
    button(manager, title).fire("click");
    await until(
      () =>
        windows.length > before &&
        windows.at(-1).root.textContent.includes("Accept all valid"),
    );
    return windows.at(-1).root;
  };
  switchDuringRun = true;
  await classify(pub);
  const first = (await storage.list())[0];
  assert.equal(first.entries[0].proposal.source, "metadata-only");
  assert.ok(
    first.entries[0].proposal.result.assignedTermIds.includes("geo.bavaria"),
  );
  assert.ok(
    first.entries[0].proposal.result.assignedTermIds.includes("geo.germany"),
  );
  assert.equal(first.queue.snapshot.inference.connectionName, "LM Studio");
  assert.equal(first.configuration.inference.modelIdentifier, "mock-local");
  assert.equal(switchDuringRun, false);
  expectSecond = true;
  await classify(pub);
  const secondJob = (await storage.list()).find(
    (batch) => batch.id !== first.id,
  );
  assert.equal(
    secondJob.queue.snapshot.inference.connectionName,
    "Second profile",
  );
  assert.equal(
    secondJob.configuration.inference.modelIdentifier,
    "mock-second",
  );
  assert.doesNotMatch(
    JSON.stringify(await storage.list()),
    /second-fixture-token/u,
  );
  assert.doesNotMatch(reports.join("\n"), /second-fixture-token/u);
  assert.doesNotMatch(defaultPrefs.get(prefKey), /second-fixture-token/u);
  assert.equal(
    windows.filter(({ root }) => root.className === "classification-manager")
      .length,
    1,
  );
  const root = await review(pub.getDisplayTitle());
  assert.match(root.textContent, /Geography.*Bavaria/);
  assert.match(root.textContent, /Existing tags \(1\).*Germany/);
  const callsBeforeReview = inferenceCalls;
  const click = (label) =>
    root
      .all()
      .find(
        (node) =>
          node.tagName === "button" &&
          (node.attributes["aria-label"] ?? node.textContent) === label,
      )
      .fire("click");
  click("Accept Bavaria");
  assert.match(root.textContent, /Required by accepted tag/);
  click("Reject Germany");
  assert.match(root.textContent, /Decision unchanged/);
  click("Reset decisions");
  click("Accept all valid");
  assert.equal(inferenceCalls, callsBeforeReview);
  assert.doesNotMatch(root.textContent, /second-fixture-token/);
  const another = {
    ...pub,
    id: 2,
    key: "TEST0002",
    getDisplayTitle: () => "Another publication",
  };
  publications.set(another.id, another);
  await classify(another);
  const anotherRoot = await review(another.getDisplayTitle());
  assert.match(anotherRoot.textContent, /0 accepted/);
  assert.match(root.textContent, /Required by accepted tag/);
  context.shutdown();
  assert.ok(windows.every(({ child }) => child.closed));
  assert.equal(chromeRegistered, false);
  assert.equal(context.Zotero.HistoryAutoTaggerCredentials, undefined);
});
