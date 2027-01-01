import assert from "node:assert/strict";
import { test } from "node:test";
import { endpoint, PREF_PREFIX, trustedBase } from "../src/llm/settings.ts";
import {
  activeConnection,
  connectionSnapshot,
  deleteProfile,
  duplicateProfile,
  newProfile,
  readProfiles,
  saveProfile,
  selectProfile,
  sessionCredentials,
  writeProfiles,
} from "../src/llm/profiles.ts";
import {
  Cancellation,
  LocalModelClient,
  RequestBudget,
} from "../src/llm/client.ts";
import { probeConnection } from "../src/llm/probe.ts";
import { zoteroTransport } from "../src/zotero/local-transport.ts";
import { nativeInferenceFixture } from "./native-inference-fixture.mjs";

function preferences(initial = new Map<string, unknown>()) {
  return {
    get: (key: string) => initial.get(key),
    set: (key: string, value: unknown) => {
      initial.set(key, value);
    },
  };
}
const schema = {
  type: "object",
  properties: { ok: { type: "boolean" } },
  required: ["ok"],
};
const messages = [
  { role: "user" as const, content: 'Synthetic request: return {"ok":true}.' },
];
const model = { ...newProfile("test"), modelIdentifier: "model-id" };
const chat = {
  status: 200,
  body: {
    choices: [{ finish_reason: "stop", message: { content: '{"ok":true}' } }],
  },
};
const list = {
  status: 200,
  body: {
    data: [{ id: "model-id" }, { id: "model-id", status: { value: "loaded" } }],
  },
};

test("legacy migration is deterministic and keeps endpoint, model, all budgets and thorough mode", () => {
  const legacy = {
    apiBaseURL: "http://localhost:3210/compat/v1/",
    modelIdentifier: "my-loaded-model",
    contextTokens: 10000,
    generationTokens: 1735,
    timeoutSeconds: 72,
    maxRequests: 8,
    maxSeconds: 416,
    thorough: true,
  };
  const values = new Map<string, unknown>(
    Object.entries(legacy).map(([k, v]) => [PREF_PREFIX + k, v]),
  );
  const prefs = preferences(values);
  const migrated = readProfiles(prefs);
  assert.deepEqual(readProfiles(prefs), migrated);
  assert.equal(migrated.profiles.length, 1);
  const selected = activeConnection({ Prefs: prefs }).settings;
  assert.equal(selected.apiBaseURL, "http://127.0.0.1:3210/compat/v1");
  for (const key of Object.keys(legacy) as (keyof typeof legacy)[])
    if (key !== "apiBaseURL") assert.equal(selected[key], legacy[key]);
  assert.equal(values.has(PREF_PREFIX + "connections"), false);
  writeProfiles(prefs, migrated);
  assert.deepEqual(readProfiles(prefs), migrated);
  assert.equal(
    values.get(PREF_PREFIX + "modelIdentifier"),
    legacy.modelIdentifier,
  );
  values.set(PREF_PREFIX + "connections", "not-json");
  assert.throws(() => readProfiles(prefs), /preserved/u);
  assert.equal(values.get(PREF_PREFIX + "connections"), "not-json");
});

test("profiles can be saved, duplicated, activated and deleted with stable persisted selection", () => {
  const prefs = preferences();
  let state = readProfiles(prefs);
  const original = state.activeId;
  const server = {
    ...newProfile("windows", "basalt"),
    connectionName: "Windows workstation",
    modelIdentifier: "alias",
    apiBaseURL: "http://192.168.1.101:8080/v1",
    trustedEndpoint: "http://192.168.1.101:8080/v1",
    auth: "bearer" as const,
  };
  state = saveProfile(state, server);
  assert.equal(state.activeId, original);
  const copy = duplicateProfile(server, "copy");
  assert.equal(copy.modelIdentifier, server.modelIdentifier);
  assert.equal(copy.trustedEndpoint, undefined);
  assert.throws(() => saveProfile(state, copy), /trust/u);
  state = saveProfile(state, { ...copy, trustedEndpoint: server.apiBaseURL });
  state = saveProfile(state, { ...server, connectionName: "Gaming PC" });
  state = selectProfile(state, "windows");
  assert.throws(() => deleteProfile(state, "windows"), /Activate another/u);
  writeProfiles(prefs, deleteProfile(state, "copy"));
  const reloaded = readProfiles(prefs);
  assert.equal(reloaded.activeId, "windows");
  assert.deepEqual(
    reloaded.profiles.map((p) => p.id),
    [original, "windows"],
  );
  assert.equal(reloaded.profiles[1]?.connectionName, "Gaming PC");
});

test("local endpoints allow only literal loopback and explicitly trusted private addresses", () => {
  for (const [input, normalized, lan] of [
    ["HTTP://localhost:1234/v1/", "http://127.0.0.1:1234/v1", false],
    ["http://127.0.0.2:9010", "http://127.0.0.2:9010", false],
    [
      "https://192.168.40.2:443/llm/openai/v1/",
      "https://192.168.40.2/llm/openai/v1",
      true,
    ],
    ["http://172.31.2.5:8080/v1", "http://172.31.2.5:8080/v1", true],
    ["http://10.0.3.8:8080/api", "http://10.0.3.8:8080/api", true],
    ["https://[FD00:0000::7]:8443/v1", "https://[fd00::7]:8443/v1", true],
    ["http://[::1]:1234/v1", "http://[::1]:1234/v1", false],
  ] as const) {
    assert.equal(endpoint(input).base, normalized);
    assert.equal(endpoint(input).lan, lan);
    if (lan) assert.throws(() => trustedBase(input), /trust/u);
    assert.equal(trustedBase(input, normalized), normalized);
  }
  for (const input of [
    "https://8.8.8.8/v1",
    "http://127.1/v1",
    "http://2130706433/v1",
    "http://0177.0.0.1",
    "http://172.32.1.9",
    "http://169.254.169.254",
    "http://100.64.1.1",
    "http://0.0.0.0",
    "http://[::ffff:192.168.1.9]",
    "http://[fe80::1]",
    "http://[2001:4860::8888]",
    "http://server.local",
    "http://@127.0.0.1",
    "http://token@192.168.1.2",
    "http://127.0.0.1?",
    "http://127.0.0.1#",
    "http://127.0.0.1:0",
    "http://127.0.0.1:65536",
    "http://127.0.0.1/v1/models",
    "http://127.0.0.1/v1/chat/completions",
    "http://127.0.0.1/v1/v1",
    "http://127.0.0.1/v1/../other",
    "http://127.0.0.1/%2e%2e",
    "http://127.0.0.1/a//b",
    "http://127.0.0.1\\@public.example",
    "file:///tmp/test",
  ])
    assert.throws(() => endpoint(input), undefined, input);
  assert.throws(
    () => trustedBase("https://10.0.0.1/v2", "https://10.0.0.1/v1"),
    /trust/u,
  );
});

test("credentials are session-only, endpoint-bound, and excluded from preferences and cloned connections", () => {
  const prefs = preferences();
  const p = { ...model, auth: "bearer" as const };
  const credentials = sessionCredentials();
  assert.throws(() => connectionSnapshot(p, credentials), /token/u);
  assert.throws(() => credentials.set(p, "bad\r\nheader"), /Bearer/u);
  credentials.set(p, "fixture-token");
  assert.equal(connectionSnapshot(p, credentials).token, "fixture-token");
  assert.equal(
    credentials.get({ ...p, apiBaseURL: p.apiBaseURL + "/other" }),
    undefined,
  );
  assert.equal(credentials.get(duplicateProfile(p, "cloned")), undefined);
  assert.equal(sessionCredentials().get(p), undefined);
  writeProfiles(
    prefs,
    saveProfile(readProfiles(prefs), {
      ...p,
      token: "fixture-token",
    } as typeof p),
  );
  assert.doesNotMatch(
    String(prefs.get(PREF_PREFIX + "connections")),
    /fixture-token/u,
  );
  credentials.clear();
  assert.equal(credentials.get(p), undefined);
});

test("credential storage and both transport modes enforce the Bearer character set and length limit", () => {
  const profile = { ...model, auth: "bearer" as const };
  const credentials = sessionCredentials();
  for (const token of ["Fixture-09._~+/==", `fixture:${"a".repeat(4088)}`]) {
    credentials.set(profile, token);
    assert.equal(credentials.get(profile), token);
    for (const operation of ["chat", "embeddings"] as const)
      assert.doesNotThrow(() =>
        zoteroTransport(profile, token, undefined, operation),
      );
  }
  for (const token of [
    "",
    "=",
    "fixture=:token",
    " fixture:token",
    "fixture:token ",
    "fixture:\ttoken",
    "fixture:token\n",
    "fixture:token\r",
    "fixture:token\r\nX-Fixture: injected",
    "fixture:\u00a0token",
    "fixture:\0token",
    "fixture:\x7ftoken",
    "fixture:token,other",
    `fixture:${"a".repeat(4089)}`,
  ]) {
    assert.throws(() => credentials.set(profile, token), /valid Bearer/u);
    const reloaded = sessionCredentials({
      read: () =>
        JSON.stringify([[profile.id, { base: profile.apiBaseURL, token }]]),
      write: () => assert.fail("Reading must not change credential storage"),
    });
    assert.equal(reloaded.get(profile), undefined);
    for (const operation of ["chat", "embeddings"] as const)
      assert.throws(
        () => zoteroTransport(profile, token, undefined, operation),
        /Invalid Bearer token/u,
      );
  }
});

test("transport sends Bearer only to the two exact saved API routes and vetoes redirects", async () => {
  const settings = {
    ...model,
    apiBaseURL: "http://192.168.1.2:8080/custom/v1",
    trustedEndpoint: "http://192.168.1.2:8080/custom/v1",
  };
  const native = nativeInferenceFixture(({ method }) =>
    method === "GET"
      ? list
      : { redirect: "https://public.example/v1/chat/completions" },
  );
  const transport = zoteroTransport(settings, "secret-fixture", native);
  const client = new LocalModelClient(settings, transport);
  assert.deepEqual(await client.models(), ["model-id"]);
  await assert.rejects(
    client.complete(
      messages,
      new RequestBudget(settings),
      new Cancellation(),
      schema,
    ),
    /redirect blocked/u,
  );
  for (const url of [
    "http://192.168.1.3:8080/custom/v1/chat/completions",
    "http://192.168.1.2:8080/custom/v2/chat/completions",
    "http://192.168.1.2:8080/custom/v1/chat/completions?override=true",
  ]) {
    await assert.rejects(
      transport(
        "POST",
        url,
        { text: "private test fixture" },
        500,
        new Cancellation(),
      ),
      /destination/u,
    );
  }
  assert.equal(native.opened.length, 2);
  assert.ok(
    native.opened.every(
      (r) =>
        r.headers.authorization === "Bearer secret-fixture" &&
        r.url.startsWith(settings.apiBaseURL + "/"),
    ),
  );
  assert.equal(native.opened[0]!.body, undefined);
  assert.equal(native.opened[1]!.headers["content-type"], "application/json");
});

test("unsafe, offline, refused and cancelled requests never fall back to another endpoint", async () => {
  for (const options of [{ unsafe: true }, { offline: true }]) {
    const native = nativeInferenceFixture(() => chat, options);
    const client = new LocalModelClient(
      model,
      zoteroTransport(model, undefined, native),
    );
    await assert.rejects(client.models(), /direct Gecko|offline/u);
    assert.equal(native.opened.length, 0);
  }
  const refused = nativeInferenceFixture(() => ({ error: 3 }));
  const client = new LocalModelClient(
    model,
    zoteroTransport(model, undefined, refused),
  );
  await assert.rejects(
    client.complete(
      messages,
      new RequestBudget(model),
      new Cancellation(),
      schema,
    ),
    /refused/u,
  );
  assert.equal(refused.opened.length, 1);
  const pending = nativeInferenceFixture(() => undefined);
  const transport = zoteroTransport(model, undefined, pending);
  const cancel = new Cancellation();
  const job = transport("GET", model.apiBaseURL + "/models", null, 500, cancel);
  cancel.cancel();
  await assert.rejects(job, /cancelled/u);
  await assert.rejects(
    transport("GET", model.apiBaseURL + "/models", null, 5, new Cancellation()),
    /timed out/u,
  );
  assert.equal(pending.cancelled.length, 2);
});

test("compatibility probe distinguishes model discovery, authentication and bounded schema fallback", async () => {
  const basalt = {
    ...newProfile("basalt", "basalt"),
    modelIdentifier: "model-id",
  };
  const native = nativeInferenceFixture((req) => {
    if (req.method === "GET")
      return { status: 404, body: { error: "private echo" } };
    assert.equal(req.body.model, "model-id");
    assert.equal(req.body.reasoning_effort, undefined);
    assert.ok(
      req.body.messages.every(
        (m: { content: string }) => !m.content.includes("publication"),
      ),
    );
    return req.body.response_format
      ? { status: 422, body: { error: "schema unsupported" } }
      : chat;
  });
  const result = await probeConnection(
    basalt,
    zoteroTransport(basalt, undefined, native),
    new Cancellation(),
  );
  assert.equal(native.opened.length, 3);
  assert.match(
    result.lines.join("\n"),
    /model listing endpoint not found[\s\S]*Lightweight inference passed[\s\S]*schema fallback used/u,
  );
  const denied = nativeInferenceFixture(() => ({
    status: 401,
    body: { error: "must not echo token" },
  }));
  const failed = await probeConnection(
    model,
    zoteroTransport(model, "mock-key", denied),
    new Cancellation(),
  );
  assert.equal(denied.opened.length, 1);
  assert.match(failed.lines.join("\n"), /Authentication: failed/u);
  assert.doesNotMatch(failed.lines.join("\n"), /must not echo/u);
  const strict = { ...basalt, structuredMode: "schema" as const };
  const strictNative = nativeInferenceFixture(() => ({ status: 422 }));
  const strictClient = new LocalModelClient(
    strict,
    zoteroTransport(strict, undefined, strictNative),
  );
  await assert.rejects(
    strictClient.complete(
      messages,
      new RequestBudget(strict),
      new Cancellation(),
      schema,
    ),
    /422/u,
  );
  assert.equal(strictNative.opened.length, 1);
  const plain = { ...model, structuredMode: "plain" as const };
  const plainNative = nativeInferenceFixture(() => chat);
  await new LocalModelClient(
    plain,
    zoteroTransport(plain, undefined, plainNative),
  ).complete(messages, new RequestBudget(plain), new Cancellation(), schema);
  assert.equal(plainNative.opened[0]!.body.response_format, undefined);
});

test("persistent credential storage survives shutdown/reconstruction and remains endpoint-bound", () => {
  let saved: string | undefined;
  const storage = {
    read: () => saved,
    write: (value: string) => {
      saved = value;
    },
  };
  const profile = { ...model, auth: "bearer" as const };
  let credentials = sessionCredentials(storage);
  credentials.set(profile, "synthetic-persistence-fixture");
  credentials.clear();
  assert.equal(credentials.get(profile), undefined);
  credentials = sessionCredentials(storage);
  assert.equal(credentials.get(profile), "synthetic-persistence-fixture");
  assert.equal(
    credentials.get({ ...profile, apiBaseURL: "http://127.0.0.1:4321/v1" }),
    undefined,
  );
  assert.equal(
    credentials.get({ ...profile, id: "different-profile" }),
    undefined,
  );
  credentials.forget(profile.id);
  assert.equal(sessionCredentials(storage).get(profile), undefined);
});

test("optional budget-driven reasoning control negotiates unsupported parameters without dropping strict schema", async () => {
  const basalt = {
    ...newProfile("reasoning-basalt", "basalt"),
    modelIdentifier: "model-id",
    structuredMode: "schema" as const,
  };
  const native = nativeInferenceFixture((req) => {
    assert.ok(req.body.response_format);
    return req.body.reasoning_effort === "none"
      ? {
          status: 422,
          body: {
            error: {
              param: "reasoning_effort",
              message: "Unsupported reasoning_effort",
            },
          },
        }
      : chat;
  });
  const client = new LocalModelClient(
    basalt,
    zoteroTransport(basalt, undefined, native),
  );
  const budget = new RequestBudget(basalt);
  await client.complete(
    messages,
    budget,
    new Cancellation(),
    schema,
    undefined,
    { disableReasoning: true },
  );
  assert.equal(native.opened.length, 2);
  assert.equal(native.opened[0]!.body.reasoning_effort, "none");
  assert.equal(native.opened[1]!.body.reasoning_effort, undefined);
  assert.ok(native.opened[1]!.body.response_format);
  assert.equal(client.usingSchema, true);
});

test("developer content exports remove private model reasoning while preserving token counts", async () => {
  const { redactModelReasoning } = await import("../src/llm/client.ts");
  const safe = redactModelReasoning({
    choices: [
      {
        message: {
          reasoning_content: "PRIVATE",
          content:
            '<think>PRIVATE</think>{"decisions":[],"reasoning":"PRIVATE"}',
        },
      },
    ],
    usage: { completion_tokens_details: { reasoning_tokens: 42 } },
  });
  assert.ok(!JSON.stringify(safe).includes("PRIVATE"));
  assert.ok(JSON.stringify(safe).includes("reasoning_tokens"));
});
