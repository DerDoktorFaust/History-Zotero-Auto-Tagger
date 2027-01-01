import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath, URL, URLSearchParams } from "node:url";
import process from "node:process";
import console from "node:console";
import { createSnapshot } from "./public-source.mjs";
import {
  changelogEntry,
  compareVersions,
  conceptDoi,
  conceptId,
  currentVersion,
  hasPreparedVersion,
  doiMetadata,
  github,
  json,
  notesPath,
  prepareMetadata,
  repository,
  xpiName,
} from "./release-metadata.mjs";
import { retainXpi } from "./retain-xpi.mjs";
import { updateManifest } from "./update-manifest.mjs";
import {
  readUpdateEntries,
  releaseAssetUrl,
  updateUrl,
} from "./update-policy.mjs";
import { verifyProductionXpi } from "./verify-xpi.mjs";

const branch = "refs/heads/main";
const feed = "updates.json";
const manifest = "SOURCE-MANIFEST.json";
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const sha = /^[a-f\d]{40}$/u;

// All subprocesses receive separate arguments. Never invoke a shell.
function command(bin, args, options) {
  try {
    return execFileSync(bin, args, {
      maxBuffer: 32 * 1024 * 1024,
      env: {
        ...process.env,
        GH_HOST: "github.com",
        GH_PROMPT_DISABLED: "1",
        GIT_TERMINAL_PROMPT: "0",
        GIT_OPTIONAL_LOCKS: "0",
        ...options.env,
      },
      cwd: options.cwd,
      input: options.input,
      stdio: options.visible ? "inherit" : ["pipe", "pipe", "pipe"],
    });
  } catch (error) {
    const detail =
      error.stderr?.toString().trim() ||
      (bin === "git" && args[0] === "diff"
        ? error.stdout?.toString().trim()
        : undefined);
    throw new Error(
      `${bin} ${args[0]} failed${detail ? ` — ${detail}` : ` (${error.code ?? error.status})`}`,
    );
  }
}

const load = (path) => JSON.parse(readFileSync(path, "utf8"));
const readAt =
  (dir) =>
  (path, optional = false) => {
    try {
      return readFileSync(join(dir, path), "utf8");
    } catch (error) {
      if (optional && error.code === "ENOENT") return undefined;
      throw error;
    }
  };
function temporary(action) {
  const dir = mkdtempSync(join(tmpdir(), "zotero-release-"));
  return Promise.resolve()
    .then(() => action(dir))
    .finally(() => rmSync(dir, { recursive: true, force: true }));
}
function saveState(path, value) {
  const next = path + ".tmp";
  writeFileSync(next, json(value), { mode: 0o600 });
  renameSync(next, path);
}

function context(root, run, wait) {
  const call = (bin, args, opts = {}) => run(bin, args, { cwd: root, ...opts });
  const git = (...args) => call("git", args).toString().trim();
  const api = (route, ...args) =>
    call("gh", ["api", ...args, `repos/${repository}${route}`]);
  const gh = (...args) =>
    call("gh", ["release", ...args, "--repo", repository], { visible: true });
  const current = () => git("rev-parse", "HEAD");
  const remote = (...refs) => {
    const raw = git("ls-remote", "origin", ...refs);
    return new Map(
      raw ? raw.split("\n").map((line) => line.split("\t").reverse()) : [],
    );
  };
  function clean() {
    if (
      realpathSync(git("rev-parse", "--show-toplevel")) !==
        realpathSync(root) ||
      git("symbolic-ref", "--quiet", "HEAD") !== branch
    )
      throw new Error("Run from the repository root on main.");
    if (git("status", "--porcelain=v1", "--untracked-files=all"))
      throw new Error("Commit or set aside local changes before releasing.");
    for (const ref of [
      "MERGE_HEAD",
      "CHERRY_PICK_HEAD",
      "REVERT_HEAD",
      "rebase-merge",
      "rebase-apply",
    ])
      if (existsSync(resolve(root, git("rev-parse", "--git-path", ref))))
        throw new Error(
          "Finish the in-progress Git operation before releasing.",
        );
    const allowed = [
      github,
      github + ".git",
      `git@github.com:${repository}.git`,
      `ssh://git@github.com/${repository}.git`,
    ];
    for (const flags of [[], ["--push"]])
      if (
        !allowed.includes(git("remote", "get-url", "--all", ...flags, "origin"))
      )
        throw new Error(
          "origin must fetch and push to the public project repository.",
        );
  }
  function authenticated() {
    const repo = JSON.parse(api(""));
    if (
      repo.full_name !== repository ||
      repo.private !== false ||
      repo.default_branch !== "main" ||
      !repo.permissions?.push
    )
      throw new Error(
        "Authenticate gh to github.com with write access to the public project and its main branch.",
      );
  }
  function release(tag) {
    // List with authentication so an unpublished draft cannot be mistaken for absence.
    const rows = JSON.parse(
      api("/releases?per_page=100", "--paginate", "--slurp"),
    )
      .flat()
      .filter((row) => row.tag_name === tag);
    if (rows.length > 1)
      throw new Error(`Multiple GitHub releases match ${tag}.`);
    return rows[0];
  }
  const localTag = (tag) =>
    git("for-each-ref", "--format=%(objectname)", `refs/tags/${tag}`);
  return {
    root,
    wait,
    call,
    git,
    api,
    gh,
    current,
    remote,
    clean,
    authenticated,
    release,
    localTag,
  };
}

function synced(ctx, expected = ctx.current()) {
  if (ctx.current() !== expected || ctx.remote(branch).get(branch) !== expected)
    throw new Error(
      "Local main and origin/main must match the expected commit. Synchronize them before continuing.",
    );
}

function releaseRefs(ctx, tag) {
  const ref = `refs/tags/${tag}`;
  const refs = ctx.remote(branch, ref, ref + "^{}");
  return {
    remoteMain: refs.get(branch),
    tagObject: refs.get(ref),
    tagCommit: refs.get(ref + "^{}") ?? refs.get(ref),
    localTag: ctx.localTag(tag),
  };
}
function newRelease(ctx, version, head) {
  const tag = `v${version}`;
  const refs = releaseRefs(ctx, tag);
  if (refs.remoteMain !== head)
    throw new Error("Local main and origin/main are out of sync.");
  if (refs.localTag || refs.tagObject || ctx.release(tag))
    throw new Error(
      `Tag or GitHub release ${tag} already exists. Historical releases are immutable.`,
    );
  const entries = readUpdateEntries(load(join(ctx.root, feed)));
  const current = currentVersion(readAt(ctx.root));
  if (
    (compareVersions(version, current) <= 0 &&
      !hasPreparedVersion(readAt(ctx.root), version)) ||
    entries.some((entry) => compareVersions(version, entry.version) <= 0)
  )
    throw new Error(
      "The version must be ahead of the update feed and either newer than the current package or prepared as an unpublished candidate.",
    );
  const pending = recovery(
    ctx,
    join(releaseDir(ctx.root, current), "publication.json"),
    current,
  );
  if (pending && !pending.completed)
    throw new Error(
      `Finish the pending release first with npm run release -- ${current}.`,
    );
  if (existsSync(join(ctx.root, notesPath(version))))
    throw new Error(
      "Release notes already exist at the requested version's path.",
    );
}

function locked(ctx, action) {
  const dist = join(ctx.root, "dist");
  mkdirSync(dist, { recursive: true });
  if (!lstatSync(dist).isDirectory() || lstatSync(dist).isSymbolicLink())
    throw new Error("Release artifacts require a real dist directory.");
  const lock = join(dist, ".release-lock");
  try {
    mkdirSync(lock);
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    throw new Error(
      "A release operation is locked. See the recovery instructions before removing dist/.release-lock.",
    );
  }
  return Promise.resolve()
    .then(action)
    .finally(() => rmSync(lock, { recursive: true }));
}

async function reviewedSource(ctx, dir, files) {
  const editable = join(dir, "editable"),
    review = join(dir, "review");
  await createSnapshot(ctx.root, editable);
  for (const [path, content] of Object.entries(files))
    writeFileSync(join(editable, path), content);
  const coverage = await createSnapshot(editable, review);
  const policy = load(join(review, "config/public-source.json")).files;
  const staged = ctx
    .call("git", ["ls-files", "--stage", "-z"])
    .toString()
    .split("\0")
    .filter(Boolean);
  if (staged.some((entry) => !/^100(?:644|755) [a-f0-9]{40} 0\t/u.test(entry)))
    throw new Error(
      "The public source tree contains a Git link, submodule or unresolved entry.",
    );
  const tracked = staged.map((entry) => entry.slice(entry.indexOf("\t") + 1));
  const expected = [
    ...new Set(tracked.concat(Object.keys(files), manifest)),
  ].sort();
  const allowed = [...Object.keys(policy), manifest].sort();
  if (json(expected) !== json(allowed))
    throw new Error(
      "The prospective Git tree differs from the explicit public-source allowlist.",
    );
  for (const path of allowed.filter((p) => p !== manifest)) {
    const actual = Object.hasOwn(files, path)
      ? Buffer.from(files[path])
      : readFileSync(join(ctx.root, path));
    if (!actual.equals(readFileSync(join(review, path))))
      throw new Error(`Git and public snapshot content differ for ${path}.`);
  }
  files[manifest] = readAt(review)(manifest);
  return { review, coverage };
}

function validateCitation(ctx, review) {
  const localValidator = join(
    ctx.root,
    "local-data",
    "release-tools",
    "venv",
    "bin",
    "cffconvert",
  );
  ctx.call(
    existsSync(localValidator) ? localValidator : "cffconvert",
    ["--validate", "--infile", join(review, "CITATION.cff")],
    { visible: true },
  );
}

function prepareCommit(ctx, dir, parent, files, message) {
  // Build the reviewed tree in an alternate index. Interruption leaves the real
  // checkout and index clean until the subsequent fast-forward.
  const opts = { env: { GIT_INDEX_FILE: join(dir, "release-index") } };
  const git = (args, input) =>
    ctx
      .call("git", args, { ...opts, input })
      .toString()
      .trim();
  git(["read-tree", parent]);
  for (const [path, content] of Object.entries(files)) {
    const oid = git(["hash-object", "-w", "--stdin"], content);
    git(["update-index", "--add", "--cacheinfo", `100644,${oid},${path}`]);
  }
  git(["diff", "--cached", "--check", parent]);
  return git(["commit-tree", git(["write-tree"]), "-p", parent, "-m", message]);
}

function advanceMain(ctx, parent, commit) {
  ctx.clean();
  if (ctx.git("rev-parse", commit + "^") !== parent)
    throw new Error(
      "Recovery commit does not descend directly from the recorded parent.",
    );
  const head = ctx.current(),
    remote = ctx.remote(branch).get(branch);
  if (![parent, commit].includes(head) || ![parent, commit].includes(remote))
    throw new Error(
      "main moved outside the reviewed release. Stop and inspect the local and remote commits.",
    );
  if (head !== commit) ctx.git("merge", "--ff-only", commit);
  if (remote !== commit)
    ctx.git(
      "push",
      "--no-follow-tags",
      "--recurse-submodules=no",
      "origin",
      `${commit}:${branch}`,
    );
  synced(ctx, commit);
}

function verifyAssets(release, expected) {
  const names = release.assets.map((asset) => asset.name);
  if (
    new Set(names).size !== names.length ||
    names.some((name) => !expected.has(name))
  )
    throw new Error("GitHub release has unexpected or duplicate assets.");
  for (const asset of release.assets) {
    const file = expected.get(asset.name);
    if (
      asset.state !== "uploaded" ||
      asset.size !== file.bytes.length ||
      (asset.digest && asset.digest !== "sha256:" + hash(file.bytes)) ||
      !Number.isSafeInteger(asset.id) ||
      asset.id < 1
    )
      throw new Error(
        `Unexpected asset size, digest or state for ${asset.name}.`,
      );
  }
  return names;
}

// GitHub's read endpoints can briefly lag successful writes. Retry only
// observation; the create, upload, publish and push operations remain single.
async function waitForVisibility(wait, delays, check, message) {
  for (const ms of [0, ...delays]) {
    if (ms) await wait(ms);
    const visible = await check();
    if (visible) return visible;
  }
  throw new Error(message);
}

async function publicBytes(url, download) {
  const response = await download(url, {
    cache: "no-store",
    signal: globalThis.AbortSignal.timeout(60_000),
  });
  if (!response.ok || !response.url.startsWith("https://"))
    throw new Error(
      `Public resource unavailable (HTTP ${response.status}) at ${url}.`,
    );
  return Buffer.from(await response.arrayBuffer());
}

function verifiedLocal(ctx, version, expectedDigest) {
  const path = join(ctx.root, "dist", xpiName(version));
  if (!lstatSync(path).isFile() || lstatSync(path).nlink !== 1)
    throw new Error("The reviewed XPI must be a regular local file.");
  const bytes = readFileSync(path);
  const verified = verifyProductionXpi(bytes, version);
  if (expectedDigest && verified.sha256 !== expectedDigest)
    throw new Error("The local XPI differs from the reviewed artifact.");
  const sums = Buffer.from(`${verified.sha256}  ${xpiName(version)}\n`);
  return { path, bytes, sums, verified };
}

async function publish(ctx, dir, state, statePath, download, print) {
  const { version, commit, parent } = state;
  const tag = `v${version}`,
    ref = `refs/tags/${tag}`;
  const local = verifiedLocal(ctx, version, state.sha256);
  const existingRefs = releaseRefs(ctx, tag);
  if (
    (existingRefs.tagCommit && existingRefs.tagCommit !== commit) ||
    (existingRefs.localTag &&
      ctx.git("rev-parse", ref + "^{commit}") !== commit)
  )
    throw new Error(
      `${tag} points to a different commit. Tags will never be moved.`,
    );
  if (state.feedCommit) {
    const cachedRelease = ctx.release(tag);
    if (
      existingRefs.tagCommit !== commit ||
      !cachedRelease ||
      cachedRelease.draft
    )
      throw new Error(
        "The published release or tag is unavailable. Stop and inspect GitHub.",
      );
  } else {
    advanceMain(ctx, parent, commit);
  }
  if (!existingRefs.tagObject)
    ctx.api(
      "/git/refs",
      "--method",
      "POST",
      "-f",
      `ref=${ref}`,
      "-f",
      `sha=${commit}`,
    );
  if (releaseRefs(ctx, tag).tagCommit !== commit)
    throw new Error("Remote tag verification failed.");

  const notes = ctx.call("git", ["show", `${commit}:${notesPath(version)}`]);
  const title = `History Zotero Auto-Tagger ${version}`;
  const notesFile = join(dir, "release-notes.md");
  const sumsFile = join(dir, "SHA256SUMS");
  writeFileSync(notesFile, notes);
  writeFileSync(sumsFile, local.sums);
  const expected = new Map([
    [xpiName(version), { path: local.path, bytes: local.bytes }],
    ["SHA256SUMS", { path: sumsFile, bytes: local.sums }],
  ]);
  const matchesMetadata = (value) =>
    value?.tag_name === tag &&
    value.name === title &&
    !value.prerelease &&
    typeof value.body === "string" &&
    value.body.trimEnd() === notes.toString().trimEnd();
  const observeRelease = (accept, message) =>
    waitForVisibility(
      ctx.wait,
      [250, 500, 1000, 2000, 4000, 8000],
      () => {
        const value = ctx.release(tag);
        return matchesMetadata(value) && accept(value) ? value : undefined;
      },
      message,
    );
  let release = ctx.release(tag);
  if (!release) {
    ctx.gh(
      "create",
      tag,
      "--verify-tag",
      "--draft",
      "--title",
      title,
      "--notes-file",
      notesFile,
    );
    release = await observeRelease(
      (value) => value.draft,
      "The reviewed draft did not become visible after creation. Rerun the release command to resume.",
    );
  }
  const review = (value) => {
    if (!matchesMetadata(value))
      throw new Error(
        "GitHub release metadata differs from the reviewed draft.",
      );
    return verifyAssets(value, expected);
  };
  const names = review(release);
  if (release.draft) {
    const missing = [...expected]
      .filter(([name]) => !names.includes(name))
      .map(([, file]) => file.path);
    // Verify already-uploaded bytes on resume before adding any missing assets.
    const verifyDraft = (assets) => {
      for (const asset of assets) {
        const bytes = ctx.api(
          `/releases/assets/${asset.id}`,
          "--header",
          "Accept: application/octet-stream",
        );
        if (!bytes.equals(expected.get(asset.name).bytes))
          throw new Error(`Downloaded draft asset differs: ${asset.name}.`);
      }
    };
    verifyDraft(release.assets);
    if (missing.length) {
      ctx.gh("upload", tag, ...missing);
      release = await observeRelease(
        (value) =>
          value.draft && verifyAssets(value, expected).length === expected.size,
        "The reviewed draft and both release assets must be available before publication.",
      );
      verifyDraft(release.assets);
    }
    if (releaseRefs(ctx, tag).tagCommit !== commit)
      throw new Error("Remote tag changed before publication.");
    ctx.gh("edit", tag, "--verify-tag", "--draft=false", "--latest");
    release = await observeRelease(
      (value) =>
        !value.draft &&
        value.published_at &&
        verifyAssets(value, expected).length === expected.size,
      "The verified release did not become visible after publication. Rerun the release command to resume.",
    );
  }
  if (
    review(release).length !== expected.size ||
    release.draft ||
    !release.published_at
  )
    throw new Error(
      "The release is not publicly available with exactly the reviewed assets.",
    );
  const assetUrl = releaseAssetUrl(version);
  if (
    !(await publicBytes(new URL("SHA256SUMS", assetUrl).href, download)).equals(
      local.sums,
    )
  )
    throw new Error(
      "Public SHA256SUMS does not match the reviewed checksum file.",
    );

  const feedPath = join(dir, feed);
  writeFileSync(feedPath, ctx.call("git", ["show", `${commit}:${feed}`]));
  // This existing helper independently validates the XPI and downloads the public asset
  // before it will write an entry. The feed is always an independent commit.
  const verified = await updateManifest(
    feedPath,
    local.bytes,
    version,
    download,
  );
  const feedText = readFileSync(feedPath, "utf8");
  if (!state.feedCommit) {
    synced(ctx, commit);
    const files = { [feed]: feedText };
    await reviewedSource(ctx, dir, files);
    state.feedCommit = prepareCommit(
      ctx,
      dir,
      commit,
      files,
      `Advertise verified Zotero update ${version}`,
    );
    saveState(statePath, state);
  }
  if (
    !ctx
      .call("git", ["show", `${state.feedCommit}:${feed}`])
      .equals(Buffer.from(feedText))
  )
    throw new Error("Recovery feed commit differs from the verified update.");
  advanceMain(ctx, commit, state.feedCommit);
  // Raw GitHub advertises a five-minute cache lifetime. Check the canonical
  // URL Zotero uses through a full cache lifetime before leaving recovery pending.
  await waitForVisibility(
    ctx.wait,
    [1000, 2000, 4000, 8000, 15000, 30000, 60000, 60000, 60000, 60000],
    async () => {
      const publicFeed = JSON.parse(await publicBytes(updateUrl, download));
      return readUpdateEntries(publicFeed).some(
        (entry) =>
          entry.version === version &&
          entry.update_hash === verified.update_hash,
      );
    },
    "The raw public feed has not caught up. Rerun the release command to verify it.",
  );
  state.completed = true;
  saveState(statePath, state);
  print(
    `Published ${release.html_url}; verified both public assets and Zotero's update feed.`,
  );
}

async function zenodoArchive(version, download) {
  const query = new URL("https://zenodo.org/api/records");
  query.search = new URLSearchParams({
    q: `conceptrecid:${conceptId}`,
    all_versions: "true",
    size: "100",
  });
  const tag = `v${version}`;
  const expected = [`/tree/${tag}`, `/releases/tag/${tag}`].map((path) =>
    (github + path).toLowerCase(),
  );
  const linkedTag = (record) =>
    record.metadata?.related_identifiers?.some(
      ({ identifier }) =>
        typeof identifier === "string" &&
        expected.includes(identifier.replace(/\/$/u, "").toLowerCase()),
    );
  const matches = new Map();
  for (let page = 1; ; page++) {
    query.searchParams.set("page", String(page));
    const { hits } = JSON.parse(await publicBytes(query.href, download));
    if (
      !Array.isArray(hits?.hits) ||
      !Number.isSafeInteger(hits.total) ||
      hits.total < 0
    )
      throw new Error("Zenodo returned an unexpected search response.");
    for (const record of hits.hits) {
      if (
        [version, tag].includes(record.metadata?.version) ||
        linkedTag(record)
      )
        matches.set(record.id, record);
    }
    if (page * 100 >= hits.total) break;
    if (!hits.hits.length)
      throw new Error("Zenodo returned incomplete search results.");
  }
  if (matches.size === 0) return undefined;
  if (matches.size !== 1)
    throw new Error("Zenodo returned multiple archives for this version.");
  const [record] = matches.values();
  const id = String(record.id);
  const doi = `10.5281/zenodo.${id}`;
  if (
    !/^\d+$/u.test(id) ||
    id === conceptId ||
    record.conceptdoi !== conceptDoi ||
    String(record.conceptrecid) !== conceptId ||
    record.doi !== doi ||
    ![version, tag].includes(record.metadata?.version) ||
    !linkedTag(record)
  )
    throw new Error(
      "Zenodo record could not be tied to the expected repository, tag and concept DOI.",
    );
  return { doi, url: `https://zenodo.org/records/${id}` };
}

const releaseDir = (root, version) => join(root, "dist", `release-${version}`);
function ensureReleaseDir(dir) {
  mkdirSync(dir, { recursive: true });
  if (!lstatSync(dir).isDirectory() || lstatSync(dir).isSymbolicLink())
    throw new Error("The release recovery directory must be a real directory.");
}
function recovery(ctx, path, version) {
  if (!existsSync(path)) return;
  const value = load(path);
  if (
    value.version !== version ||
    !sha.test(value.parent) ||
    !sha.test(value.commit) ||
    (value.feedCommit !== undefined && !sha.test(value.feedCommit))
  )
    throw new Error("Invalid local release recovery record.");
  if (ctx.git("rev-parse", value.commit + "^") !== value.parent)
    throw new Error("The recovery commit does not match its recorded parent.");
  return value;
}

function showReview(print, version, notes, verification, checksum, coverage) {
  print(`\nRelease v${version}\n\n${notes}\n`);
  print(
    `Checks passed — CFF schema, vocabulary, npm check, reproducible packaging, XPI verification, and ${coverage.files} allowlisted source files.`,
  );
  print(`XPI — ${verification.path} (${verification.verified.bytes} bytes)`);
  print(`SHA256SUMS — ${checksum}\n${verification.sums.toString().trimEnd()}`);
  print(`SHA-256 of SHA256SUMS — ${hash(verification.sums)}`);
}

async function confirm(ask, print, phrase, operation) {
  if (
    (await ask(`${operation}. Type "${phrase}" to confirm: `)).trim() === phrase
  )
    return true;
  print(
    "Canceled. No additional Git commits, tags, or publications were made.",
  );
  return false;
}

async function prepareRelease(ctx, version, ask, print, download, now, dryRun) {
  releaseAssetUrl(version);
  const read = readAt(ctx.root),
    head = ctx.current();
  const dir = releaseDir(ctx.root, version),
    statePath = join(dir, "publication.json");
  let state = recovery(ctx, statePath, version);
  if (state) {
    if (
      typeof state.sha256 !== "string" ||
      !/^[a-f0-9]{64}$/u.test(state.sha256)
    )
      throw new Error("Recovery record has no verified XPI checksum.");
    if (state.completed) {
      print(
        `v${version} is already published and its update feed was verified.`,
      );
      return;
    }
    if (dryRun) {
      const local = verifiedLocal(ctx, version, state.sha256);
      print(
        `Would resume v${version} from reviewed commit ${state.commit}.\nXPI — ${local.path}\n${local.sums.toString().trimEnd()}`,
      );
      return;
    }
    await locked(ctx, () =>
      temporary(async (work) => {
        state = recovery(ctx, statePath, version);
        if (state.completed) return;
        const local = verifiedLocal(ctx, version, state.sha256);
        print(
          `Resume v${version} at ${state.commit}. Earlier validation remains bound to the reviewed source and XPI.\n${local.sums.toString().trimEnd()}`,
        );
        if (
          await confirm(
            ask,
            print,
            `publish v${version}`,
            "Continue the reviewed release",
          )
        )
          await publish(ctx, work, state, statePath, download, print);
      }),
    );
    return;
  }

  newRelease(ctx, version, head);
  const entry = changelogEntry(read("CHANGELOG.md"), version);
  if (dryRun) {
    print(
      `Would prepare v${version} from ${head}; validate citation, vocabulary, public source, tests and XPI; request approval; push main and the tag; verify a two-asset draft and publish it; verify both public assets and publish the Zotero feed.`,
    );
    print(
      entry.notes ||
        "Release notes will be requested because CHANGELOG.md has no Unreleased entries.",
    );
    print(
      `Planned files — dist/${xpiName(version)} and dist/release-${version}/SHA256SUMS`,
    );
    return;
  }

  await locked(ctx, () =>
    temporary(async (work) => {
      ctx.clean();
      newRelease(ctx, version, head);
      if (ctx.current() !== head || existsSync(statePath))
        throw new Error(
          "The checkout or recovery state changed. Rerun the release command.",
        );
      let notes = entry.notes;
      if (!notes) {
        const line = await ask(
          "No Unreleased changelog entry was found. Enter a release summary (blank cancels): ",
        );
        if (!line.trim()) return print("Canceled before preparation.");
        notes = "- " + line.trim();
      }
      const date = now().toISOString().slice(0, 10);
      const files = prepareMetadata(read, version, date, notes);
      const { review, coverage } = await reviewedSource(ctx, work, files);
      validateCitation(ctx, review);
      const reference = join(review, "docs/scholarly-vocabulary.md");
      const rendered = readFileSync(reference);
      ctx.call("python3", ["-B", "scripts/validate_and_render.py"], {
        cwd: review,
        visible: true,
      });
      if (!readFileSync(reference).equals(rendered))
        throw new Error(
          "The generated vocabulary reference is out of date. Regenerate it and commit it before releasing.",
        );
      ctx.call("npm", ["ci"], { cwd: review, visible: true });
      ctx.call("npm", ["run", "check"], { cwd: review, visible: true });
      ctx.call("npm", ["run", "build"], { cwd: review, visible: true });
      const candidate = readFileSync(join(review, "dist", xpiName(version)));
      const digest = verifyProductionXpi(candidate, version).sha256;
      ensureReleaseDir(dir);
      await retainXpi(join(ctx.root, "dist", xpiName(version)), candidate);
      const local = verifiedLocal(ctx, version, digest);
      const sumsPath = join(dir, "SHA256SUMS");
      await retainXpi(sumsPath, local.sums);
      showReview(print, version, notes, local, sumsPath, coverage);
      if (
        !(await confirm(
          ask,
          print,
          `publish v${version}`,
          "Commit, push and publish this release",
        ))
      )
        return;
      ctx.clean();
      if (ctx.current() !== head)
        throw new Error("The checkout changed during validation.");
      newRelease(ctx, version, head);
      const commit = prepareCommit(
        ctx,
        work,
        head,
        files,
        `Release ${version}`,
      );
      state = { version, parent: head, commit, sha256: digest };
      saveState(statePath, state);
      await temporary((next) =>
        publish(ctx, next, state, statePath, download, print),
      );
    }),
  );
}

async function syncDoi(ctx, ask, print, download, dryRun) {
  const read = readAt(ctx.root),
    version = currentVersion(read);
  const dir = releaseDir(ctx.root, version);
  const statePath = join(dir, "citation.json");
  const state = recovery(ctx, statePath, version);
  const tag = `v${version}`;
  const refs = releaseRefs(ctx, tag);
  if (!refs.tagCommit)
    throw new Error(`No published Git tag ${tag} on origin.`);
  if (
    refs.localTag &&
    ctx.git("rev-parse", `refs/tags/${tag}^{commit}`) !== refs.tagCommit
  )
    throw new Error("The local and public tags disagree.");
  const release = ctx.release(tag);
  if (!release || release.draft || release.prerelease || !release.published_at)
    throw new Error(`No stable published GitHub release for ${tag}.`);
  if (!state) synced(ctx);
  const taggedPackage = JSON.parse(
    ctx.call("git", ["show", `${refs.tagCommit}:package.json`]).toString(),
  );
  if (
    taggedPackage.version !== version ||
    taggedPackage.repository?.url !== github + ".git" ||
    ctx
      .call("git", ["merge-base", refs.tagCommit, ctx.current()])
      .toString()
      .trim() !== refs.tagCommit
  )
    throw new Error(
      "The tag does not identify this project's current published source.",
    );
  const archive = await zenodoArchive(version, download);
  if (!archive)
    return print(
      `Zenodo has not published an archive for ${tag}. Rerun release:sync-doi later.`,
    );
  archive.date = new Date(release.published_at).toISOString().slice(0, 10);
  const files = doiMetadata(read, version, archive);
  const changed = Object.entries(files)
    .filter(([path, bytes]) => read(path, true) !== bytes)
    .map(([path]) => path);
  if (!changed.length && (!state || ctx.current() === refs.remoteMain))
    return print(`The citation for ${tag} already uses ${archive.doi}.`);
  print(
    `${dryRun ? "Would record" : "Verified"} ${archive.doi} for ${tag} (concept DOI ${conceptDoi}).\n${archive.url}\nFiles — ${[...Object.keys(files), manifest].join(", ")}`,
  );
  if (dryRun) return;
  await locked(ctx, () =>
    temporary(async (work) => {
      const head = ctx.current();
      if (state) {
        if (state.doi !== archive.doi || state.tagCommit !== refs.tagCommit)
          throw new Error(
            "The verified DOI or tag differs from the pending citation update.",
          );
        if (
          await confirm(
            ask,
            print,
            `sync v${version}`,
            "Push the reviewed citation update",
          )
        )
          advanceMain(ctx, state.parent, state.commit);
        return;
      }
      synced(ctx, head);
      const { review } = await reviewedSource(ctx, work, files);
      validateCitation(ctx, review);
      print(
        `CITATION.cff will record release date ${archive.date}, DOI ${archive.doi}, and repository artifact ${archive.url}. README and the release notes will link to that record.`,
      );
      if (
        !(await confirm(
          ask,
          print,
          `sync v${version}`,
          "Commit and push the verified citation metadata",
        ))
      )
        return;
      ctx.clean();
      synced(ctx, head);
      if (releaseRefs(ctx, tag).tagCommit !== refs.tagCommit)
        throw new Error(
          "The GitHub tag changed while validating citation metadata.",
        );
      ensureReleaseDir(dir);
      const commit = prepareCommit(
        ctx,
        work,
        head,
        files,
        `Record Zenodo DOI for ${tag}`,
      );
      saveState(statePath, {
        version,
        parent: head,
        commit,
        doi: archive.doi,
        tagCommit: refs.tagCommit,
      });
      advanceMain(ctx, head, commit);
      print(`Updated citation metadata for ${tag}.`);
    }),
  );
}

export async function runRelease({
  root,
  args,
  run = command,
  ask,
  print = console.log,
  download = globalThis.fetch,
  wait = delay,
  now = () => new Date(),
}) {
  const flags = args.filter((arg) => arg.startsWith("--"));
  const positionals = args.filter((arg) => !arg.startsWith("--"));
  const syncing = flags.includes("--sync-doi");
  const dryRun = flags.includes("--dry-run");
  if (
    new Set(flags).size !== flags.length ||
    flags.some((flag) => !["--sync-doi", "--dry-run"].includes(flag)) ||
    positionals.length !== (syncing ? 0 : 1)
  )
    throw new Error(
      "Usage: npm run release -- VERSION [--dry-run] or npm run release:sync-doi -- [--dry-run]",
    );
  if (!dryRun && !ask)
    throw new Error(
      "Publication requires an interactive terminal. Use --dry-run to preview.",
    );
  if (!syncing) releaseAssetUrl(positionals[0]);
  const ctx = context(root, run, wait);
  ctx.clean();
  ctx.authenticated();
  if (syncing) await syncDoi(ctx, ask, print, download, dryRun);
  else
    await prepareRelease(
      ctx,
      positionals[0],
      ask,
      print,
      download,
      now,
      dryRun,
    );
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const args = process.argv.slice(2);
  const terminal =
    process.stdin.isTTY && process.stdout.isTTY && !args.includes("--dry-run")
      ? createInterface({ input: process.stdin, output: process.stdout })
      : undefined;
  try {
    await runRelease({
      root: process.cwd(),
      args,
      ask: terminal && ((question) => terminal.question(question)),
    });
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    terminal?.close();
  }
}
