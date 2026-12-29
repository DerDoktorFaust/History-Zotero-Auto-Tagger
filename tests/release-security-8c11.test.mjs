import assert from "node:assert/strict";
import { test } from "node:test";
import { zipSync, unzipSync, strToU8, strFromU8 } from "fflate";
import { readFile } from "node:fs/promises";
import {
  verifyProductionXpi,
  verifyProductionInputs,
  productionMembers,
} from "../scripts/verify-xpi.mjs";
import { Buffer } from "node:buffer";
import { fileURLToPath, URL } from "node:url";
import { execFileSync } from "node:child_process";
import process from "node:process";
import { existsSync } from "node:fs";

const files = Object.fromEntries(
  productionMembers.map((key) => [
    key,
    strToU8(
      key === "manifest.json"
        ? '{"version":"1.2.3"}'
        : "// generic synthetic asset",
    ),
  ]),
);
const archive = (changes = {}) =>
  zipSync({
    ...files,
    ...Object.fromEntries(
      Object.entries(changes).map(([key, value]) => [key, strToU8(value)]),
    ),
  });
test("8C.1.1 production package verifier uses archive bytes, exact members and embedded version", () => {
  assert.equal(verifyProductionXpi(archive(), "1.2.3").members.length, 12);
  assert.throws(
    () => verifyProductionXpi(archive({ "diagnostics.json": "{}" }), "1.2.3"),
    /members/u,
  );
  for (const path of [
    "local-data/configuration.json",
    "cache/vectors.json",
    "research/publication.pdf",
    "tests/native.js",
    "bootstrap.js.map",
    "../private.json",
  ])
    assert.throws(
      () => verifyProductionXpi(archive({ [path]: "private" }), "1.2.3"),
      /members/u,
    );
  assert.throws(() => verifyProductionXpi(archive(), "1.2.4"), /version/u);
  assert.throws(() => verifyProductionXpi(strToU8("not a zip"), "1.2.3"));
});
for (const [category, payload] of [
  ["literal-credential", 'const token="synthetic-private-credential";'],
  [
    "bearer-secret",
    'const headers={Authorization:"Bearer synthetic-header-secret"};',
  ],
  [
    "provider-secret",
    'const value="sk-synthetic123456789012345678901234567890";',
  ],
  ["private-key", '"-----BEGIN PRIVATE KEY-----"'],
  [
    "private-configuration",
    '{"apiBaseURL":"http://192.168.42.10:8080/v1","connectionName":"Private"}',
  ],
  ["private-configuration", '{"apiBaseURL":"http://[fd00::1234]:8080/v1"}'],
  [
    "saved-configuration",
    '{"activeId":"private","profiles":[{"connectionName":"Private"}]}',
  ],
  [
    "saved-configuration",
    '{"encryptedCredentials":"synthetic-encrypted-blob"}',
  ],
  [
    "private-artifact",
    '{"compactDiagnostics":{"publication":{"title":"Synthetic private research"}}}',
  ],
  ["private-artifact", '{"passageVectors":[[1,0,0]]}'],
  ["private-artifact", 'const file="local-data/research-corpus.json";'],
  ["native-harness", 'const file="phase5b-native-loader.json";'],
  ["native-harness", "assertLiveIsolation();"],
  ["personal-path", 'const file="/Users/synthetic/research/article.pdf";'],
  ["personal-path", 'const file="/home/synthetic/research/article.pdf";'],
  ["personal-path", 'const file="C:\\\\Users\\\\Synthetic\\\\file.json";'],
  ["personal-path", 'const file="\\u002fUsers/synthetic/private.json";'],
  ["source-map", "//# sourceMappingURL=data:application/json;base64,e30="],
  ["source-map", 'const metadata={"sourcesContent":["private"]};'],
])
  test(`8C.1.1 package content gate rejects ${category}: ${payload.slice(0, 25)}`, () => {
    for (const member of [
      "bootstrap.js",
      "vocabulary/scholarly-vocabulary.json",
    ])
      assert.throws(
        () => verifyProductionXpi(archive({ [member]: payload }), "1.2.3"),
        (e) => e.message.includes(category) && !e.message.includes(payload),
      );
  });

test("8C.1.1 duplicate ZIP members cannot hide an earlier private payload", () => {
  const bytes = Buffer.from(
    archive({ "extra.js": 'const token="synthetic-private-payload";' }),
  );
  const oldName = Buffer.from("extra.js"),
    newName = Buffer.from("prefs.js");
  let offset = 0;
  while ((offset = bytes.indexOf(oldName, offset)) >= 0) {
    newName.copy(bytes, offset);
    offset += oldName.length;
  }
  assert.throws(() => verifyProductionXpi(bytes, "1.2.3"), /duplicate/u);
});

test("8C.1.1 production import provenance excludes native tests, dependencies and external private files", () => {
  const root = "/synthetic/project";
  assert.doesNotThrow(() =>
    verifyProductionInputs(root, {
      "src/bootstrap.ts": {},
      "src/zotero/preferences.ts": {},
    }),
  );
  for (const input of [
    "tests/live-application.ts",
    "local-data/private.ts",
    "../private.ts",
    "/external/private.ts",
    "node_modules/example/index.js",
  ])
    assert.throws(
      () => verifyProductionInputs(root, { [input]: {} }),
      /allowlist/u,
    );
});

test("8C.1.1 actual retained production XPI passes content safeguards", async () => {
  const pkg = JSON.parse(
    await readFile(new URL("../package.json", import.meta.url), "utf8"),
  );
  // Same production artifact as package.test.mjs; both deterministic builds retain identical bytes.
  execFileSync(process.execPath, ["scripts/build.mjs"]);
  const bytes = await readFile(
    new URL(
      `../dist/history-zotero-auto-tagger-${pkg.version}.xpi`,
      import.meta.url,
    ),
  );
  assert.equal(verifyProductionXpi(bytes, pkg.version).version, pkg.version);
  const contents = unzipSync(bytes);
  assert.match(
    strFromU8(contents["bootstrap.js"]),
    /share-safe-classification-diagnostics/u,
  );
});

test(
  "8C.1.1 targeted ignores protect exports while leaving vocabulary and fixtures trackable",
  { skip: !existsSync(new URL("../.git", import.meta.url)) },
  () => {
    const root = fileURLToPath(new URL("..", import.meta.url));
    for (const path of [
      "share-safe-diagnostics.json",
      "sample-compact-diagnostics-batch.json",
      "sample-full-developer-diagnostics.json",
      "private-configuration-export.json",
      "history-auto-tagger-document-embeddings-v1.json",
      "phase8a-native-loader.json",
      "corpus-exports/report.json",
    ])
      assert.equal(
        execFileSync("git", ["check-ignore", "--no-index", path], {
          cwd: root,
          encoding: "utf8",
        }).trim(),
        path,
      );
    for (const path of [
      "vocabulary/scholarly-vocabulary.json",
      "tests/fixtures/legitimate.json",
    ])
      assert.throws(() =>
        execFileSync("git", ["check-ignore", "--no-index", path], {
          cwd: root,
        }),
      );
  },
);
