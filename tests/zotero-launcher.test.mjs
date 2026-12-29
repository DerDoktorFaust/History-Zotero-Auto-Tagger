import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { Buffer } from "node:buffer";
import {
  inspectRegistry,
  assertNoZotero,
  launchEnvironment,
  launchArguments,
  parseIni,
  preflight,
  sandboxPolicy,
  unchanged,
  verifyOpenFiles,
  verifyPrefs,
  verifyPrivateTree,
} from "../scripts/zotero-test.mjs";

function fixture(t) {
  const root = realpathSync(
    mkdtempSync(join(tmpdir(), "zotero-guard-fixture-")),
  );
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const config = {
    registry: join(root, "registry"),
    data: join(root, "test-data"),
    productionData: join(root, "production-data"),
    executable: join(root, "fake-zotero"),
  };
  const testProfile = join(config.registry, "Profiles/test.AutoTaggerTest");
  mkdirSync(testProfile, { recursive: true });
  mkdirSync(config.data);
  const profilesText = `[General]
StartWithLastProfile=1
Version=2
[Profile0]
Name=default
IsRelative=1
Path=Profiles/prod.default
Default=1
[Profile1]
Name=AutoTaggerTest
IsRelative=1
Path=Profiles/test.AutoTaggerTest
`;
  const profiles = join(config.registry, "profiles.ini");
  const prefs = `// Mozilla User Preferences\nuser_pref("extensions.zotero.useDataDir", true);\nuser_pref("extensions.zotero.dataDir", ${JSON.stringify(config.data)});\n`;
  writeFileSync(profiles, profilesText);
  writeFileSync(join(testProfile, "prefs.js"), prefs);
  writeFileSync(
    join(config.data, "zotero.sqlite"),
    "fixture, not a real database",
  );
  return { root, config, profiles, profilesText, testProfile, prefs };
}

test("preflight is read-only and does not access the production profile or data", (t) => {
  const f = fixture(t);
  const before = readFileSync(f.profiles);
  const result = preflight(f.config);
  assert.equal(result.testProfile, f.testProfile);
  assert.equal(
    result.productionProfile,
    join(f.config.registry, "Profiles/prod.default"),
  );
  assert.equal(existsSync(result.productionProfile), false);
  assert.equal(existsSync(f.config.productionData), false);
  assert.deepEqual(readFileSync(f.profiles), before);
  unchanged(result, preflight(f.config));
});

test("wrong, absent, duplicate and chooser defaults fail closed", (t) => {
  const f = fixture(t);
  for (const text of [
    f.profilesText.replace("Default=1", "Default=0"),
    f.profilesText.replace("Name=default", "Name=other"),
    f.profilesText + "Default=1\n",
    f.profilesText.replace("StartWithLastProfile=1", "StartWithLastProfile=0"),
    f.profilesText.replace("Name=AutoTaggerTest", "Name=default"),
  ])
    assert.throws(() => inspectRegistry(text, null, f.config.registry));
});

test("installation-specific defaults in both registries must select default", (t) => {
  const f = fixture(t);
  const valid = "[InstallABC]\nDefault=Profiles/prod.default\nLocked=1\n";
  inspectRegistry(
    f.profilesText + valid,
    "[ABC]\nDefault=Profiles/prod.default\n",
    f.config.registry,
  );
  for (const text of [
    valid.replace("prod.default", "test.AutoTaggerTest"),
    "[InstallABC]\nLocked=1\n",
  ]) {
    assert.throws(() =>
      inspectRegistry(f.profilesText + text, null, f.config.registry),
    );
    assert.throws(() =>
      inspectRegistry(f.profilesText, text, f.config.registry),
    );
  }
});

test("ambiguous registry syntax and shared profile paths are rejected", (t) => {
  const f = fixture(t);
  assert.throws(() => parseIni("[A]\nx=1\nx=2\n"));
  assert.throws(() => parseIni("[A]\n[A]\n"));
  assert.throws(() => parseIni("not an ini file"));
  for (const text of [
    f.profilesText.replace(
      "Path=Profiles/test.AutoTaggerTest",
      "Path=Profiles/prod.default",
    ),
    f.profilesText.replace(
      "Path=Profiles/test.AutoTaggerTest",
      "Path=../../elsewhere",
    ),
    f.profilesText +
      "[Profile2]\nName=other\nIsRelative=1\nPath=Profiles/test.AutoTaggerTest\n",
  ])
    assert.throws(() => inspectRegistry(text, null, f.config.registry));
});

test("only explicit exact test data preferences are accepted; code is never evaluated", (t) => {
  const f = fixture(t);
  verifyPrefs(f.prefs, f.config.data);
  verifyPrefs(
    "/* header\ncomment */\n" +
      f.prefs +
      'user_pref("unrelated", "/* literal */");\n',
    f.config.data,
  );
  for (const text of [
    f.prefs.replace("true", "false"),
    f.prefs.replace(f.config.data, f.config.productionData),
    f.prefs.replace(f.config.data, f.config.data + "-other"),
    f.prefs +
      'user_pref("extensions.zotero.sync.server.username", "someone");\n',
    f.prefs + 'user_pref("extensions.zotero.sync.server.userID", 123);\n',
    f.prefs + 'user_pref("extensions.zotero.useDataDir", false);\n',
    f.prefs + 'throw new Error("never execute profile code");\n',
    f.prefs +
      '/* comment */ user_pref("extensions.zotero.useDataDir", false); /* comment */\n',
  ])
    assert.throws(() => verifyPrefs(text, f.config.data));
});

test("startup preference overrides and missing databases abort", (t) => {
  const f = fixture(t);
  const user = join(f.testProfile, "user.js");
  writeFileSync(user, "// Overrides are refused, even when empty");
  assert.throws(() => preflight(f.config), /user.js/u);
  rmSync(user);
  rmSync(join(f.config.data, "zotero.sqlite"));
  assert.throws(() => preflight(f.config));
});

test("symlinks and hard links in writable test trees are refused", (t) => {
  const f = fixture(t);
  const extra = join(f.config.data, "linked");
  symlinkSync(f.config.productionData, extra);
  assert.throws(() => verifyPrivateTree(f.config.data), /Symlink/u);
  rmSync(extra);
  linkSync(join(f.config.data, "zotero.sqlite"), extra);
  assert.throws(() => preflight(f.config), /unshared/u);
  assert.throws(() => verifyPrivateTree(f.config.data), /Shared/u);
});

test("symlinked test preferences and registry files abort before reading targets", (t) => {
  const f = fixture(t);
  const prefs = join(f.testProfile, "prefs.js");
  rmSync(prefs);
  symlinkSync(join(f.config.productionData, "must-not-be-read"), prefs);
  assert.throws(() => preflight(f.config), /Symlink/u);
  rmSync(f.profiles);
  symlinkSync(join(f.root, "absent"), f.profiles);
  assert.throws(() => preflight(f.config), /Symlink/u);
});

test("before/after checks detect any registry change and never repair it", (t) => {
  const f = fixture(t);
  const before = preflight(f.config);
  writeFileSync(f.profiles, f.profilesText + "\n# external change\n");
  assert.throws(() => unchanged(before, preflight(f.config)), /never restore/u);
  assert.match(readFileSync(f.profiles, "utf8"), /external change/u);
});

test("registry comparisons preserve exact bytes, including undecodable comment bytes", (t) => {
  const f = fixture(t);
  writeFileSync(
    f.profiles,
    Buffer.concat([Buffer.from(f.profilesText + "# "), Buffer.from([0xff])]),
  );
  const before = preflight(f.config);
  writeFileSync(
    f.profiles,
    Buffer.concat([Buffer.from(f.profilesText + "# "), Buffer.from([0xfe])]),
  );
  assert.throws(
    () => unchanged(before, preflight(f.config)),
    /registry changed/u,
  );
});

test("dangling optional registry links and startup overrides cannot appear absent", (t) => {
  const f = fixture(t);
  const installs = join(f.config.registry, "installs.ini");
  symlinkSync(join(f.root, "absent"), installs);
  assert.throws(() => preflight(f.config), /Symlink/u);
  rmSync(installs);
  symlinkSync(join(f.root, "absent"), join(f.testProfile, "user.js"));
  assert.throws(() => preflight(f.config), /user.js/u);
});

test("runtime proof requires the owned PID, exact profile lock and exact open database", (t) => {
  const f = fixture(t);
  const state = preflight(f.config);
  const output = `p123\nn${f.testProfile}/.parentlock\nn${f.config.data}/zotero.sqlite\n`;
  verifyOpenFiles(output, 123, state, f.config.data);
  for (const text of [
    "",
    output.replace("p123", "p124"),
    output + "p124\n",
    output.replace(".parentlock", "prefs.js"),
    output.replace("/zotero.sqlite\n", "/zotero.sqlite-wal\n"),
    output + `n${f.config.productionData}/zotero.sqlite\n`,
    output.replace(f.testProfile, f.testProfile + "-other"),
  ])
    assert.throws(() => verifyOpenFiles(text, 123, state, f.config.data));
});

test("launcher passes a fixed absolute profile path, disables remote reuse and restricts writes", (t) => {
  const f = fixture(t);
  const state = preflight(f.config);
  const temporary = join(f.root, "temporary");
  const args = launchArguments(state, f.config, temporary);
  assert.deepEqual(args.slice(2), [
    f.config.executable,
    "-no-remote",
    "-profile",
    f.testProfile,
  ]);
  const sandbox = sandboxPolicy(state, f.config, temporary);
  assert.ok(sandbox.includes(JSON.stringify(state.productionProfile)));
  assert.ok(sandbox.includes(JSON.stringify(f.config.productionData)));
  assert.ok(sandbox.includes("(deny file-write* (require-not"));
  assert.ok(sandbox.includes("(deny signal)"));
  assert.ok(sandbox.includes("(deny appleevent-send)"));
});

test("CLI rejects custom launch flags before consulting any environment", () => {
  const result = spawnSync(
    process.execPath,
    ["scripts/zotero-test.mjs", "--profile", "/unsafe"],
    { encoding: "utf8" },
  );
  assert.equal(result.status, 1);
  assert.match(result.stderr, /no custom arguments/u);
});

test("any existing Zotero session or helper prevents a launch without signalling it", () => {
  assertNoZotero("/sbin/launchd\n/usr/bin/node\n");
  for (const name of [
    "zotero",
    "zotero-bin",
    "/Applications/Zotero.app/Contents/MacOS/zotero",
    "/Applications/Zotero.app/Contents/MacOS/plugin-container",
    "/Applications/Zotero Beta.app/Contents/MacOS/zotero",
  ])
    assert.throws(
      () => assertNoZotero(`/sbin/launchd\n${name}\n`),
      /leave it untouched/u,
    );
});

test("launch environment is an allowlist excluding profile, restart and injection overrides", () => {
  const environment = launchEnvironment("/private/tmp/synthetic-session", {
    home: "/synthetic/home",
  });
  assert.deepEqual(Object.keys(environment).sort(), [
    "HOME",
    "LANG",
    "MOZ_NO_REMOTE",
    "PATH",
    "TMPDIR",
  ]);
  assert.equal(environment.MOZ_NO_REMOTE, "1");
  assert.equal(environment.TMPDIR, "/private/tmp/synthetic-session");
});

test(
  "macOS sandbox enforces production and registry restrictions on synthetic files",
  { skip: process.platform !== "darwin" },
  (t) => {
    const f = fixture(t);
    const state = preflight(f.config);
    const temporary = join(f.root, "temporary");
    mkdirSync(temporary);
    mkdirSync(f.config.productionData);
    mkdirSync(state.productionProfile);
    const sentinel = join(f.config.productionData, "sentinel");
    const profileSentinel = join(state.productionProfile, "prefs.js");
    writeFileSync(sentinel, "production fixture");
    writeFileSync(profileSentinel, "production profile fixture");
    const code = `
    import assert from 'node:assert/strict';
    import { readFileSync, writeFileSync, renameSync, rmSync, symlinkSync, linkSync } from 'node:fs';
    const [data, profile, registry, tmp, test] = JSON.parse(process.argv[1]);
    writeFileSync(test + '/allowed', 'test fixture');
    writeFileSync(tmp + '/allowed', 'temporary fixture');
    for (const path of [data, profile]) {
      assert.throws(() => readFileSync(path));
      assert.throws(() => writeFileSync(path, 'forbidden'));
      assert.throws(() => rmSync(path));
    }
    assert.throws(() => writeFileSync(registry, 'forbidden'));
    assert.throws(() => renameSync(tmp + '/allowed', registry));
    assert.throws(() => rmSync(registry));
    assert.throws(() => writeFileSync(tmp + '/../outside', 'forbidden'));
    assert.throws(() => writeFileSync(registry + '/../installs.ini', 'forbidden'));
    symlinkSync(data, test + '/production-alias');
    assert.throws(() => readFileSync(test + '/production-alias'));
    assert.throws(() => writeFileSync(test + '/production-alias', 'forbidden'));
    assert.throws(() => linkSync(data, test + '/production-hard-link'));
    console.log('sandbox fixture probe passed');
  `;
    const result = spawnSync(
      "/usr/bin/sandbox-exec",
      [
        "-p",
        sandboxPolicy(state, f.config, temporary),
        process.execPath,
        "--input-type=module",
        "-e",
        code,
        JSON.stringify([
          sentinel,
          profileSentinel,
          f.profiles,
          temporary,
          f.config.data,
        ]),
      ],
      { encoding: "utf8", timeout: 10000 },
    );
    if (result.stderr?.includes("sandbox_apply: Operation not permitted")) {
      t.skip(
        "Outer execution sandbox prevents nesting sandbox-exec; no Zotero was involved",
      );
      return;
    }
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /sandbox fixture probe passed/u);
    assert.equal(readFileSync(sentinel, "utf8"), "production fixture");
    assert.equal(
      readFileSync(profileSentinel, "utf8"),
      "production profile fixture",
    );
    assert.equal(readFileSync(f.profiles, "utf8"), f.profilesText);
  },
);
