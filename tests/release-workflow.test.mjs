import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { test } from "node:test";
import { URL } from "node:url";
import { strToU8, zipSync } from "fflate";
import { runRelease } from "../scripts/release.mjs";
import {
  changelogEntry,
  conceptDoi,
  github,
  json,
  repository,
} from "../scripts/release-metadata.mjs";
import {
  pluginId,
  readUpdateEntries,
  updateUrl,
} from "../scripts/update-policy.mjs";
import { productionMembers } from "../scripts/verify-xpi.mjs";

const version = "1.1.4",
  tag = `v${version}`;
const xpi = `history-zotero-auto-tagger-${version}.xpi`;
const ci = "2030-01-03";
const seed = [
  ".gitignore",
  "AGENTS.md",
  "config/public-AGENTS.md",
  "CHANGELOG.md",
  "CITATION.cff",
  "README.md",
  "docs/index.md",
  "docs/user-guide/getting-started.md",
  "docs/releases/1.1.1.md",
  "docs/scholarly-vocabulary.md",
  "package.json",
  "package-lock.json",
  "plugin/manifest.json",
  "vocabulary/scholarly-vocabulary.json",
  "src/history/batch-selection.ts",
  "updates.json",
];
const fmt = (value) => Buffer.from(json(value));
const localValidatorPath = "local-data/release-tools/venv/bin/cffconvert";

function fixture(t) {
  const parent = mkdtempSync(join(tmpdir(), "release-workflow-"));
  t.after(() => rmSync(parent, { recursive: true, force: true }));
  const root = join(parent, "repo"),
    bare = join(parent, "remote");
  for (const path of seed) {
    const target = join(root, path);
    mkdirSync(join(target, ".."), { recursive: true });
    cpSync(new URL(`../${path}`, import.meta.url), target);
  }
  const read = (path) => readFileSync(join(root, path), "utf8");
  const write = (path, text) => writeFileSync(join(root, path), text);
  write(
    "CHANGELOG.md",
    "# Changelog\n\n## Unreleased\n\n- Verify reproducible release assets.\n",
  );
  for (const path of [
    "package.json",
    "package-lock.json",
    "plugin/manifest.json",
  ]) {
    const value = JSON.parse(read(path));
    value.version = "1.1.3";
    if (path === "package-lock.json") value.packages[""].version = "1.1.3";
    write(path, json(value));
  }
  write("updates.json", json({ addons: { [pluginId]: { updates: [] } } }));
  write(
    "config/public-source.json",
    json({
      schema: 1,
      files: Object.fromEntries(
        [...seed, "config/public-source.json"].map((path) => [
          path,
          path === "AGENTS.md" ? "config/public-AGENTS.md" : path,
        ]),
      ),
    }),
  );
  write(
    "CITATION.cff",
    read("CITATION.cff")
      .replace(/^version: .*$/mu, "version: 1.1.3")
      .replace(/^(?:doi|repository-artifact):.*\n/gmu, "")
      .replace(
        /^identifiers:/mu,
        "doi: 10.5281/zenodo.100\nrepository-artifact: https://zenodo.org/records/100\nidentifiers:",
      ),
  );
  const git = (cwd, args, options = {}) =>
    execFileSync("git", args, {
      cwd,
      env: {
        ...process.env,
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_CONFIG_GLOBAL: "/dev/null",
        ...options.env,
      },
      input: options.input,
      stdio: ["pipe", "pipe", "pipe"],
    });
  const local = (...args) => git(root, args).toString().trim();
  const remote = (...args) => git(bare, args).toString().trim();
  git(parent, ["init", "--bare", bare]);
  local("init", "-b", "main");
  local("config", "user.name", "Release Fixture");
  local("config", "user.email", "release-fixture@example.invalid");
  local("config", "commit.gpgsign", "false");
  local("add", ".");
  local("commit", "-m", "Fixture source");
  local("remote", "add", "origin", bare);
  local("push", "origin", "main");
  const base = local("rev-parse", "HEAD");
  const state = {
    uploaded: new Map(),
    calls: [],
    output: [],
    review: [],
    tags: 0,
    creates: 0,
    publishes: 0,
    corruptXpi: false,
    corruptSums: false,
    rawCached: false,
    staleFeedReads: 0,
    simulateVisibilityLag: false,
    staleReleaseReads: [],
    zenodo: [],
    uploadFailure: false,
    failedStep: undefined,
  };

  function run(bin, args, options) {
    state.calls.push([bin, ...args]);
    if (state.failedStep?.(bin, args))
      throw new Error("Synthetic required check failed");
    if (bin === "git") {
      if (args[0] === "remote" && args[1] === "get-url")
        return Buffer.from(github + ".git\n");
      return git(root, args, options);
    }
    if (bin === "gh" && args[0] === "api") {
      const route = args.at(-1).replace(`repos/${repository}`, "");
      if (!route)
        return fmt({
          full_name: repository,
          private: false,
          default_branch: "main",
          permissions: { push: true },
        });
      if (route.startsWith("/releases?")) {
        const visible = state.staleReleaseReads.length
          ? state.staleReleaseReads.shift()
          : state.release;
        return fmt([visible ? [visible] : []]);
      }
      if (route === "/git/refs") {
        assert.ok(args.includes("POST"));
        const ref = args.find((a) => a.startsWith("ref=")).slice(4);
        const sha = args.find((a) => a.startsWith("sha=")).slice(4);
        remote("update-ref", ref, sha, "0".repeat(40));
        state.tags++;
        return fmt({ ref, object: { sha } });
      }
      if (route.startsWith("/releases/assets/"))
        return [...state.uploaded.values()].find(
          ({ id }) => String(id) === route.split("/").at(-1),
        ).bytes;
    }
    if (bin === "gh" && args[0] === "release") {
      assert.equal(args[2], tag);
      assert.deepEqual(args.slice(-2), ["--repo", repository]);
      if (args[1] === "create") {
        assert.ok(args.includes("--verify-tag"));
        assert.ok(args.includes("--draft"));
        assert.equal(state.release, undefined);
        state.creates++;
        state.release = {
          tag_name: tag,
          draft: true,
          prerelease: false,
          assets: [],
          name: args[args.indexOf("--title") + 1],
          body: readFileSync(args[args.indexOf("--notes-file") + 1], "utf8"),
        };
        if (state.simulateVisibilityLag)
          state.staleReleaseReads.push(undefined, {
            ...state.release,
            body: "",
          });
      } else if (args[1] === "upload") {
        for (const path of args.slice(3, -2)) {
          const name = path.split("/").at(-1);
          const bytes = readFileSync(path);
          assert.ok([xpi, "SHA256SUMS"].includes(name));
          assert.ok(!state.uploaded.has(name));
          const asset = {
            id: state.uploaded.size + 1,
            name,
            size: bytes.length,
            state: "uploaded",
          };
          state.uploaded.set(name, { id: asset.id, bytes });
          state.release.assets.push(asset);
          if (state.uploadFailure) {
            state.uploadFailure = false;
            throw new Error("Interrupted upload after first asset");
          }
        }
        if (state.simulateVisibilityLag)
          state.staleReleaseReads.push({ ...state.release, assets: [] });
      } else if (args[1] === "edit") {
        if (state.simulateVisibilityLag)
          state.staleReleaseReads.push({ ...state.release });
        assert.ok(args.includes("--draft=false"));
        assert.equal(state.release.assets.length, 2);
        state.publishes++;
        Object.assign(state.release, {
          draft: false,
          published_at: ci + "T18:00:00Z",
          html_url: github + "/releases/tag/" + tag,
        });
      } else {
        assert.fail(args.join(" "));
      }
      return Buffer.alloc(0);
    }
    if (bin === "npm" && args[1] === "build") {
      const manifest = JSON.parse(
        readFileSync(join(options.cwd, "plugin/manifest.json"), "utf8"),
      );
      assert.equal(manifest.version, version);
      mkdirSync(join(options.cwd, "dist"), { recursive: true });
      writeFileSync(
        join(options.cwd, "dist", xpi),
        zipSync(
          Object.fromEntries(
            productionMembers.map((name) => [
              name,
              strToU8(name === "manifest.json" ? json(manifest) : "fixture"),
            ]),
          ),
        ),
      );
    } else if (bin === "cffconvert" || bin === join(root, localValidatorPath)) {
      const cff = readFileSync(args.at(-1), "utf8");
      assert.match(cff, /version: 1\.1\.4/u);
      assert.ok(cff.includes(conceptDoi));
    } else {
      assert.ok(["npm", "python3"].includes(bin), bin);
    }
    return Buffer.alloc(0);
  }
  async function download(input) {
    const url = new URL(input);
    let bytes;
    if (url.href === updateUrl) {
      const cached = state.rawCached || state.staleFeedReads > 0;
      if (state.staleFeedReads > 0) state.staleFeedReads--;
      bytes = Buffer.from(
        remote("show", cached ? `${base}:updates.json` : "main:updates.json"),
      );
    } else if (url.origin === "https://zenodo.org") {
      assert.equal(url.pathname, "/api/records");
      assert.equal(url.searchParams.get("all_versions"), "true");
      bytes = fmt({ hits: { total: state.zenodo.length, hits: state.zenodo } });
    } else {
      assert.equal(state.release.draft, false);
      const name = url.pathname.split("/").at(-1);
      bytes =
        (name === xpi && state.corruptXpi) ||
        (name === "SHA256SUMS" && state.corruptSums)
          ? Buffer.from("mismatch")
          : state.uploaded.get(name).bytes;
    }
    return { url: url.href, ok: true, arrayBuffer: async () => bytes };
  }
  const invoke = (args, phrase = `publish ${tag}`) =>
    runRelease({
      root,
      args,
      run,
      download,
      wait: async () => {},
      now: () => new Date(ci + "T00:00:00Z"),
      ask: async (prompt) => {
        state.review.push(prompt);
        return phrase;
      },
      print: (line) => state.output.push(line),
    });
  return { root, state, base, read, write, local, remote, invoke };
}

test("release dry-run and canceled review leave refs, working source and remote release untouched", async (t) => {
  const f = fixture(t);
  await f.invoke([version, "--dry-run"]);
  assert.equal(existsSync(join(f.root, "dist")), false);
  assert.equal(f.state.review.length, 0);
  assert.match(f.state.output.join("\n"), /Would prepare v1\.1\.4/u);
  await f.invoke([version], "no");
  assert.equal(f.local("rev-parse", "HEAD"), f.base);
  assert.equal(f.remote("rev-parse", "main"), f.base);
  assert.equal(f.local("status", "--porcelain"), "");
  assert.equal(f.state.release, undefined);
  assert.equal(f.state.tags, 0);
  assert.match(
    f.state.output.join("\n"),
    /Checks passed[\s\S]*SHA-256 of SHA256SUMS/u,
  );
});

test("release fails closed on required checks, preexisting tag and a dirty checkout", async (t) => {
  const f = fixture(t);
  await assert.rejects(
    f.invoke(["1.01.4", "--dry-run"]),
    /stable release version/u,
  );
  f.state.failedStep = (bin, args) => bin === "npm" && args[1] === "check";
  await assert.rejects(f.invoke([version]), /required check failed/u);
  assert.equal(f.state.review.length, 0);
  assert.equal(f.remote("rev-parse", "main"), f.base);
  f.local("commit", "--allow-empty", "-m", "Unpushed change");
  await assert.rejects(f.invoke([version, "--dry-run"]), /out of sync/u);
  f.local("push", "origin", "main");
  f.remote("update-ref", `refs/tags/${tag}`, f.base);
  await assert.rejects(f.invoke([version]), /already exists/u);
  f.write("README.md", f.read("README.md") + "Local edit\n");
  await assert.rejects(f.invoke([version, "--dry-run"]), /local changes/u);
});

test("release validates citation with the checkout's local cffconvert", async (t) => {
  const f = fixture(t);
  const validator = join(f.root, localValidatorPath);
  mkdirSync(join(validator, ".."), { recursive: true });
  writeFileSync(validator, "", { mode: 0o755 });
  await f.invoke([version], "no");
  assert.ok(f.state.calls.some(([bin]) => bin === validator));
  assert.ok(!f.state.calls.some(([bin]) => bin === "cffconvert"));
  assert.equal(f.remote("rev-parse", "main"), f.base);
});

test("release updates an older citation for an already-versioned package", async (t) => {
  const f = fixture(t);
  for (const path of [
    "package.json",
    "package-lock.json",
    "plugin/manifest.json",
  ]) {
    const value = JSON.parse(f.read(path));
    value.version = version;
    if (path === "package-lock.json") value.packages[""].version = version;
    f.write(path, json(value));
  }
  const oldCitation = f.read("CITATION.cff");
  f.local("commit", "-am", "Version the release candidate");
  f.local("push", "origin", "main");

  await f.invoke([version, "--dry-run"]);
  assert.equal(f.read("CITATION.cff"), oldCitation);
  await f.invoke([version]);
  const publishedCitation = f.remote("show", `${tag}:CITATION.cff`);
  assert.match(
    publishedCitation,
    /^version: 1\.1\.4\ndate-released: "2030-01-03"$/mu,
  );
  assert.doesNotMatch(publishedCitation, /^doi:|^repository-artifact:/mu);
  assert.equal(f.state.publishes, 1);
});

test("release tolerates stale GitHub observations without repeating publication writes", async (t) => {
  const f = fixture(t);
  f.state.simulateVisibilityLag = true;
  f.state.staleFeedReads = 2;
  await f.invoke([version]);
  assert.deepEqual(
    [f.state.tags, f.state.creates, f.state.publishes, f.state.uploaded.size],
    [1, 1, 1, 2],
  );
  assert.match(
    f.state.output.join("\n"),
    /verified both public assets and Zotero's update feed/u,
  );
  assert.equal(f.state.staleFeedReads, 0);
  assert.equal(f.state.staleReleaseReads.length, 0);
});

test("a mismatched existing draft is rejected before further uploads", async (t) => {
  const f = fixture(t);
  f.state.uploadFailure = true;
  await assert.rejects(f.invoke([version]), /Interrupted upload/u);
  f.state.release.body += "\nUnreviewed edit.";
  await assert.rejects(f.invoke([version]), /metadata differs/u);
  assert.equal(f.state.release.draft, true);
  assert.equal(f.state.uploaded.size, 1);
  assert.equal(f.state.publishes, 0);
});

test("interrupted upload resumes without overwrites; public asset mismatch prevents Zotero advertising", async (t) => {
  const f = fixture(t);
  f.state.uploadFailure = true;
  await assert.rejects(f.invoke([version]), /Interrupted upload/u);
  const prepared = f.remote("rev-parse", "main");
  assert.notEqual(prepared, f.base);
  const packageText = f.remote("show", `${tag}:package.json`);
  assert.equal(JSON.parse(packageText).version, version);
  assert.equal(
    JSON.parse(f.remote("show", `${tag}:package-lock.json`)).packages[""]
      .version,
    version,
  );
  assert.doesNotMatch(
    f.remote("show", `${tag}:CITATION.cff`),
    /^doi:|^repository-artifact:/mu,
  );
  assert.match(
    f.remote("show", `${tag}:CITATION.cff`),
    new RegExp(conceptDoi, "u"),
  );
  assert.match(
    f.remote("show", `${tag}:CHANGELOG.md`),
    /## 1\.1\.4 — 2030-01-03/u,
  );
  assert.equal(f.state.release.draft, true);
  assert.equal(f.state.uploaded.size, 1);
  f.state.corruptXpi = true;
  await assert.rejects(
    f.invoke([version]),
    /differs from the verified production XPI/u,
  );
  assert.equal(f.remote("rev-parse", "main"), prepared);
  assert.equal(f.state.release.draft, false);
  assert.equal(
    readUpdateEntries(JSON.parse(f.read("updates.json"))).some(
      (row) => row.version === version,
    ),
    false,
  );
  f.state.corruptXpi = false;
  f.state.corruptSums = true;
  await assert.rejects(f.invoke([version]), /Public SHA256SUMS/u);
  assert.equal(f.remote("rev-parse", "main"), prepared);
  f.state.corruptSums = false;
  f.state.rawCached = true;
  await assert.rejects(
    f.invoke([version]),
    /raw public feed has not caught up/u,
  );
  const advertisedHead = f.remote("rev-parse", "main");
  f.state.rawCached = false;
  await f.invoke([version]);
  assert.equal(f.remote("rev-parse", "main"), advertisedHead);
  assert.equal(f.remote("rev-parse", "refs/tags/" + tag), prepared);
  assert.notEqual(f.remote("rev-parse", "main"), prepared);
  assert.deepEqual(
    [f.state.tags, f.state.creates, f.state.publishes, f.state.uploaded.size],
    [1, 1, 1, 2],
  );
  assert.equal(
    readUpdateEntries(JSON.parse(f.read("updates.json"))).at(-1).version,
    version,
  );
  const last = f.remote("rev-parse", "main");
  await f.invoke([version]);
  assert.equal(f.remote("rev-parse", "main"), last);
  assert.equal(f.local("status", "--porcelain"), "");
  assert.match(f.state.output.join("\n"), /already published/u);
});

test("DOI sync waits for Zenodo, binds citations to the exact tag, and is idempotent", async (t) => {
  const f = fixture(t);
  await f.invoke([version]);
  const feedHead = f.remote("rev-parse", "main");
  await f.invoke(["--sync-doi"]);
  assert.match(f.state.output.join("\n"), /Zenodo has not published/u);
  const archive = {
    id: 999,
    doi: "10.5281/zenodo.999",
    conceptdoi: conceptDoi,
    conceptrecid: conceptDoi.split(".").at(-1),
    metadata: {
      version: tag,
      related_identifiers: [
        { identifier: "https://github.com/another/repo/tree/" + tag },
      ],
    },
  };
  f.state.zenodo = [archive];
  await assert.rejects(
    f.invoke(["--sync-doi", "--dry-run"]),
    /expected repository, tag and concept DOI/u,
  );
  archive.metadata.related_identifiers[0].identifier = `${github}/tree/${tag}`;
  await f.invoke(["--sync-doi", "--dry-run"]);
  assert.equal(f.remote("rev-parse", "main"), feedHead);
  await f.invoke(["--sync-doi"], "no");
  assert.equal(f.remote("rev-parse", "main"), feedHead);
  await f.invoke(["--sync-doi"], `sync ${tag}`);
  assert.match(f.read("CITATION.cff"), /^doi: 10\.5281\/zenodo\.999$/mu);
  assert.ok(f.read("CITATION.cff").includes(conceptDoi));
  assert.ok(f.read("README.md").includes("https://doi.org/10.5281/zenodo.999"));
  assert.ok(
    f
      .read(`docs/releases/${version}.md`)
      .includes("https://doi.org/10.5281/zenodo.999"),
  );
  assert.doesNotMatch(f.remote("show", `${tag}:CITATION.cff`), /^doi:/mu);
  const head = f.remote("rev-parse", "main");
  await f.invoke(["--sync-doi"], `sync ${tag}`);
  assert.equal(f.remote("rev-parse", "main"), head);
  assert.equal(f.state.publishes, 1);
});

test("changelog preparation takes new entries and never reuses published notes", () => {
  const previous =
    "# Changelog\n\n## 1.1.3 — Development\n\n- An old change.\n";
  assert.equal(changelogEntry(previous, version).notes, "");
  assert.equal(
    changelogEntry(previous.replace("1.1.3", "1.1.4"), version).notes,
    "- An old change.",
  );
});
