// macOS-only. Importing this module never reads profiles or launches Zotero.
import { spawn, spawnSync } from "node:child_process";
import {
  readFileSync,
  realpathSync,
  statSync,
  lstatSync,
  readdirSync,
  mkdtempSync,
  rmSync,
} from "node:fs";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath, URL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import process from "node:process";
import console from "node:console";

const root = fileURLToPath(new URL("..", import.meta.url));
export function validateTestPolicy(value) {
  requireSafe(
    value?.authorizedTestEnvironment === true,
    "Explicitly authorized local test environment required",
  );
  const fields = ["home", "registry", "data", "productionData", "executable"];
  for (const key of fields)
    requireSafe(
      typeof value[key] === "string" &&
        isAbsolute(value[key]) &&
        resolve(value[key]) === value[key],
      "Canonical absolute test configuration required",
    );
  requireSafe(
    !overlaps(value.data, value.productionData) &&
      !overlaps(value.registry, value.data) &&
      !overlaps(value.registry, value.productionData),
    "Test, production and registry paths must be separate",
  );
  return Object.freeze(
    Object.fromEntries(fields.map((key) => [key, value[key]])),
  );
}
export function loadTestPolicy(
  path = join(root, "local-data/zotero-test.json"),
) {
  // No profile or database access. No fallback to an ordinary profile or home directory.
  plainPath(path);
  requireSafe(
    statSync(path).isFile() && statSync(path).nlink === 1,
    "Local test configuration must be an unshared regular file",
  );
  return validateTestPolicy(JSON.parse(readFileSync(path, "utf8")));
}
// Existing private harness imports keep working without eager configuration reads.
let configuredPolicy;
export const policy = new Proxy(
  {},
  {
    get(_target, key) {
      configuredPolicy ??= loadTestPolicy();
      return configuredPolicy[key];
    },
  },
);

function requireSafe(condition, message) {
  if (!condition) throw new Error(message);
}

export function parseIni(text) {
  const sections = new Map();
  let section;
  for (const raw of text.split(/\r?\n/u)) {
    const line = raw.trim();
    if (!line || /^[;#]/u.test(line)) continue;
    const heading = /^\[([^\]]+)\]$/u.exec(line);
    if (heading) {
      requireSafe(!sections.has(heading[1]), "Duplicate INI section");
      section = new Map();
      sections.set(heading[1], section);
      continue;
    }
    const entry = /^([^=]+)=(.*)$/u.exec(line);
    requireSafe(section && entry, "Malformed INI file");
    const key = entry[1].trim();
    requireSafe(!section.has(key), "Duplicate INI key");
    section.set(key, entry[2].trim());
  }
  return sections;
}

function profilePath(section, registry) {
  const path = section.get("Path");
  const relative = section.get("IsRelative");
  requireSafe(path && ["0", "1"].includes(relative), "Invalid profile path");
  requireSafe(
    isAbsolute(path) === (relative === "0"),
    "Ambiguous profile path",
  );
  return resolve(registry, path);
}

// Pure: production profile contents are never accessed, even by realpath/stat.
export function inspectRegistry(profilesText, installsText, registry) {
  const sections = parseIni(profilesText);
  const profiles = [...sections].filter(([name]) => /^Profile\d+$/u.test(name));
  const named = (name) => {
    const matches = profiles.filter(([, s]) => s.get("Name") === name);
    requireSafe(matches.length === 1, `Expected exactly one ${name} profile`);
    return matches[0][1];
  };
  const production = named("default");
  const test = named("AutoTaggerTest");
  requireSafe(
    sections.get("General")?.get("StartWithLastProfile") === "1",
    "Startup must use the default profile without a chooser",
  );
  requireSafe(
    production.get("Default") === "1" &&
      profiles.filter(([, s]) => s.get("Default") === "1").length === 1,
    "default is not the unique startup default; abort without repairing it",
  );
  const productionProfile = profilePath(production, registry);
  const testProfile = profilePath(test, registry);
  requireSafe(
    dirname(testProfile) === join(registry, "Profiles"),
    "Test profile must be an existing registered profile under Zotero/Profiles",
  );
  requireSafe(!overlaps(productionProfile, testProfile), "Profiles overlap");
  requireSafe(
    profiles.filter(([, s]) => profilePath(s, registry) === testProfile)
      .length === 1,
    "Test profile path is shared",
  );
  const installs = [...sections].filter(([name]) => name.startsWith("Install"));
  if (installsText !== null) installs.push(...parseIni(installsText));
  for (const [, section] of installs) {
    const selected = section.get("Default");
    requireSafe(
      selected && resolve(registry, selected) === productionProfile,
      "An installation default does not select default",
    );
  }
  return { productionProfile, testProfile };
}

function overlaps(a, b) {
  return a === b || a.startsWith(b + sep) || b.startsWith(a + sep);
}

export function parsePrefs(text) {
  // Parse data only, never evaluate JavaScript from a profile.
  const prefs = new Map();
  let blockComment = false;
  for (const raw of text.split(/\r?\n/u)) {
    const line = raw.trim();
    if (blockComment || line.startsWith("/*")) {
      const end = line.indexOf("*/");
      blockComment = end === -1;
      if (!blockComment)
        requireSafe(
          !line.slice(end + 2).trim(),
          "Code after preference comment",
        );
      continue;
    }
    if (!line || line.startsWith("//")) continue;
    const match = /^user_pref\(("(?:[^"\\]|\\.)*"),\s*(.+)\);$/u.exec(line);
    requireSafe(
      match,
      "Unsupported preference syntax; cannot confirm isolation",
    );
    const key = JSON.parse(match[1]);
    requireSafe(!prefs.has(key), "Duplicate preference");
    prefs.set(key, JSON.parse(match[2]));
  }
  requireSafe(!blockComment, "Unterminated preference comment");
  return prefs;
}

export function verifyPrefs(text, data) {
  const prefs = parsePrefs(text);
  requireSafe(
    prefs.get("extensions.zotero.useDataDir") === true &&
      prefs.get("extensions.zotero.dataDir") === data,
    "Test profile must explicitly select the exact isolated data directory",
  );
  requireSafe(
    !prefs.get("extensions.zotero.sync.server.username") &&
      !prefs.get("extensions.zotero.sync.server.userID"),
    "Test profile must be signed out",
  );
}

function plainPath(path) {
  // Reject links before resolving them, including links in ancestor directories.
  const ancestors = [];
  for (let part = path; part !== dirname(part); part = dirname(part)) {
    ancestors.push(part);
  }
  for (const part of ancestors.reverse()) {
    requireSafe(
      !lstatSync(part).isSymbolicLink(),
      `Symlink in isolated path: ${part}`,
    );
  }
  requireSafe(
    realpathSync(path) === path,
    `Symlink or noncanonical path: ${path}`,
  );
  return path;
}

export function verifyPrivateTree(root) {
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const path = join(root, entry.name);
    const info = lstatSync(path);
    requireSafe(
      !info.isSymbolicLink(),
      `Symlink in writable test tree: ${path}`,
    );
    requireSafe(
      info.isDirectory() || (info.isFile() && info.nlink === 1),
      `Shared or special file in writable test tree: ${path}`,
    );
    if (info.isDirectory()) verifyPrivateTree(path);
  }
}

export function preflight(config = policy) {
  requireSafe(
    !overlaps(config.data, config.productionData),
    "Test and production data overlap",
  );
  plainPath(config.registry);
  const readRegistry = (name) => {
    const path = join(config.registry, name);
    if (name === "installs.ini" && !lstatSync(path, { throwIfNoEntry: false }))
      return null;
    plainPath(path);
    requireSafe(statSync(path).nlink === 1, "Registry file has hard links");
    return readFileSync(path);
  };
  const profilesBytes = readRegistry("profiles.ini");
  const installsBytes = readRegistry("installs.ini");
  const paths = inspectRegistry(
    profilesBytes.toString("utf8"),
    installsBytes?.toString("utf8") ?? null,
    config.registry,
  );
  requireSafe(
    !overlaps(paths.testProfile, config.productionData) &&
      !overlaps(config.data, paths.productionProfile),
    "Test and production paths overlap",
  );
  plainPath(paths.testProfile);
  plainPath(config.data);
  requireSafe(
    statSync(paths.testProfile).isDirectory() &&
      statSync(config.data).isDirectory(),
    "Test directories must already exist",
  );
  const prefs = plainPath(join(paths.testProfile, "prefs.js"));
  requireSafe(statSync(prefs).nlink === 1, "Test preferences have hard links");
  verifyPrefs(readFileSync(prefs, "utf8"), config.data);
  // user.js can override prefs.js on startup. Refuse rather than interpret it.
  requireSafe(
    !lstatSync(join(paths.testProfile, "user.js"), { throwIfNoEntry: false }),
    "user.js overrides prevent confirming isolation",
  );
  const database = plainPath(join(config.data, "zotero.sqlite"));
  requireSafe(
    statSync(database).isFile() && statSync(database).nlink === 1,
    "Test database must be an existing unshared file",
  );
  return { ...paths, profilesBytes, installsBytes };
}

export function unchanged(before, after) {
  requireSafe(
    before.profilesBytes.equals(after.profilesBytes) &&
      (before.installsBytes === null
        ? after.installsBytes === null
        : after.installsBytes !== null &&
          before.installsBytes.equals(after.installsBytes)),
    "Profile registry changed during testing; abort and report, never restore it automatically",
  );
}

export function sandboxPolicy(state, config, temporary) {
  const quoted = (path) => JSON.stringify(path);
  const writable = [state.testProfile, config.data, temporary]
    .map((p) => `(subpath ${quoted(p)})`)
    .join(" ");
  return `(version 1)
(allow default)
(deny file-write* (require-not (require-any ${writable})))
(deny file* (subpath ${quoted(state.productionProfile)}) (subpath ${quoted(config.productionData)}))
(deny file-write* (subpath ${quoted(join(config.registry, "profiles.ini"))}) (subpath ${quoted(join(config.registry, "installs.ini"))}))
(deny signal)
(deny appleevent-send)
`;
}

export function launchArguments(state, config, temporary) {
  return [
    "-p",
    sandboxPolicy(state, config, temporary),
    config.executable,
    "-no-remote",
    "-profile",
    state.testProfile,
  ];
}

function command(executable, args, allowNoMatch = false) {
  const result = spawnSync(executable, args, {
    encoding: "utf8",
    timeout: 10000,
  });
  requireSafe(
    !result.error &&
      !result.stderr &&
      (result.status === 0 ||
        (allowNoMatch && result.status === 1 && !result.stdout)),
    `Cannot verify isolation with ${executable}`,
  );
  return result.stdout;
}

export function assertNoZotero(
  processes = command("/bin/ps", ["-axo", "comm="]),
) {
  requireSafe(
    !processes
      .split("\n")
      .some(
        (line) =>
          /(?:^|\/)zotero(?:-bin)?$/iu.test(line.trim()) ||
          line.includes("/Zotero.app/"),
      ),
    "A Zotero process is already active; leave it untouched and abort",
  );
}

export function launchEnvironment(temporary, config = policy) {
  return {
    HOME: config.home,
    PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
    TMPDIR: temporary,
    MOZ_NO_REMOTE: "1",
    LANG: "en_US.UTF-8",
  };
}

export function verifyOpenFiles(output, pid, state, data) {
  const lines = output.trim().split("\n");
  requireSafe(
    lines.filter((line) => line.startsWith("p")).join() === `p${pid}`,
    "Open files belong to an unexpected process",
  );
  const files = lines
    .filter((line) => line.startsWith("n"))
    .map((line) => line.slice(1));
  requireSafe(
    files.includes(join(state.testProfile, ".parentlock")) &&
      files.includes(join(data, "zotero.sqlite")),
    "Active test profile lock and actual test database are not both open",
  );
  requireSafe(
    !files.some(
      (path) =>
        /\/zotero\.sqlite(?:$|-)/u.test(path) &&
        path !== join(data, "zotero.sqlite") &&
        !path.startsWith(join(data, "zotero.sqlite-")),
    ),
    "Unexpected active Zotero database",
  );
}

export async function main(args = process.argv.slice(2)) {
  requireSafe(
    args.length === 0 || (args.length === 1 && args[0] === "--check"),
    "Usage: node scripts/zotero-test.mjs [--check]; no custom arguments permitted",
  );
  requireSafe(
    process.platform === "darwin",
    "The guarded launcher requires macOS",
  );
  const before = preflight();
  assertNoZotero();
  verifyPrivateTree(before.testProfile);
  verifyPrivateTree(policy.data);
  for (const path of [
    policy.executable,
    "/usr/bin/sandbox-exec",
    "/usr/sbin/lsof",
  ])
    requireSafe(
      statSync(path).isFile(),
      `Missing required executable: ${path}`,
    );
  if (args[0] === "--check") {
    unchanged(before, preflight());
    console.log(
      "Preflight passed; no Zotero process launched. Active isolation is checked only after launch.",
    );
    return;
  }
  const temporary = realpathSync(
    mkdtempSync(join(tmpdir(), "autotagger-session-")),
  );
  let child;
  let exited = false;
  let interrupted = false;
  const onInterrupt = () => {
    interrupted = true;
  };
  process.on("SIGINT", onInterrupt);
  process.on("SIGTERM", onInterrupt);
  try {
    unchanged(before, preflight());
    assertNoZotero();
    child = spawn(
      "/usr/bin/sandbox-exec",
      launchArguments(before, policy, temporary),
      {
        detached: true, // Terminal signals must never be forwarded to any Zotero.
        stdio: ["ignore", "inherit", "inherit"],
        env: launchEnvironment(temporary),
      },
    );
    let exitCode;
    let launchError;
    child.on("error", (error) => {
      launchError = error;
      exited = true;
    });
    child.on("exit", (code) => {
      exitCode = code;
      exited = true;
    });
    let ready = false;
    const deadline = Date.now() + 60000;
    while (!exited) {
      requireSafe(
        !interrupted,
        "Session monitoring interrupted; no Zotero process was signalled. Do not continue testing",
      );
      unchanged(before, preflight());
      const output = command(
        "/usr/sbin/lsof",
        ["-n", "-P", "-a", "-p", String(child.pid), "-Fn"],
        true,
      );
      try {
        verifyOpenFiles(output, child.pid, before, policy.data);
        if (!ready)
          console.log(
            `READY: PID ${child.pid} holds AutoTaggerTest's profile lock and isolated database. Perform live tests only while this monitor remains active. Quit this test instance normally when finished.`,
          );
        ready = true;
      } catch (error) {
        requireSafe(!ready && Date.now() < deadline, error.message);
      }
      await delay(1000);
    }
    if (launchError) throw launchError;
    requireSafe(
      ready && exitCode === 0,
      "Zotero exited without a successful verified test session",
    );
  } finally {
    process.removeListener("SIGINT", onInterrupt);
    process.removeListener("SIGTERM", onInterrupt);
    // Never kill, restart or repair any Zotero process, including on failure.
    if (child && !exited) {
      child.unref();
      console.error(
        "ABORT: stop testing. Zotero was left untouched; close only the test instance manually. Session temporary files retained.",
      );
    } else {
      rmSync(temporary, { recursive: true, force: true });
    }
    unchanged(before, preflight());
    console.log(
      child && !exited
        ? "Registry unchanged at abort. After closing the test instance, run npm run zotero:test:check to complete the post-session check."
        : "After-session check passed: default remains the startup profile and the registry is unchanged.",
    );
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main().catch((error) => {
    console.error(`ABORT: ${error.message}`);
    process.exitCode = 1;
  });
}
