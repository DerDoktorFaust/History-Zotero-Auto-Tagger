import { Buffer } from "node:buffer";
import { URL } from "node:url";
import { releaseAssetUrl } from "./update-policy.mjs";

export const repository = "DerDoktorFaust/History-Zotero-Auto-Tagger";
export const github = `https://github.com/${repository}`;
export const conceptId = "25764297";
export const conceptDoi = `10.5281/zenodo.${conceptId}`;
const citationStart = "<!-- current-release-citation -->";
const citationEnd = "<!-- /current-release-citation -->";

export const json = (value) => JSON.stringify(value, null, 2) + "\n";
export const notesPath = (version) => `docs/releases/${version}.md`;
export const xpiName = (version) => releaseAssetUrl(version).split("/").at(-1);

export function compareVersions(a, b) {
  const left = a.split(".").map(BigInt),
    right = b.split(".").map(BigInt);
  for (let i = 0; i < 3; i++)
    if (left[i] !== right[i]) return left[i] < right[i] ? -1 : 1;
  return 0;
}

export function currentVersion(read) {
  const pkg = JSON.parse(read("package.json"));
  const lock = JSON.parse(read("package-lock.json"));
  const manifest = JSON.parse(read("plugin/manifest.json"));
  if (
    pkg.version !== lock.version ||
    pkg.version !== lock.packages[""].version ||
    pkg.version !== manifest.version ||
    pkg.repository.url !== github + ".git"
  )
    throw new Error(
      "Package, lockfile, manifest or repository metadata disagree.",
    );
  releaseAssetUrl(pkg.version);
  return pkg.version;
}

function replace(text, pattern, replacement) {
  if (!pattern.test(text))
    throw new Error(`Expected release metadata is missing (${pattern}).`);
  return text.replace(pattern, replacement);
}

export function changelogEntry(text, version) {
  const headings = [...text.matchAll(/^## (.+)$/gmu)];
  const eligible = headings.filter((heading) => {
    const title = heading[1].replace(/^\[([^\]]+)\]/u, "$1");
    return /^Unreleased$/iu.test(title) || title.split(/\s/u)[0] === version;
  });
  if (eligible.length > 1 || (eligible.length && eligible[0] !== headings[0]))
    throw new Error(
      "Keep one Unreleased or target-version section at the top of CHANGELOG.md.",
    );
  const heading = eligible[0];
  const end = heading
    ? (headings[1]?.index ?? text.length)
    : (headings[0]?.index ?? text.length);
  return {
    start: heading?.index ?? end,
    end,
    notes: heading
      ? text.slice(heading.index + heading[0].length, end).trim()
      : "",
  };
}

function citationBlock(readme, body) {
  if (!readme.includes(citationStart) && !readme.includes(citationEnd))
    return replace(
      readme,
      /^## How to Cite$/mu,
      () => `## How to Cite\n\n${citationStart}\n${body}\n${citationEnd}`,
    );
  const [prefix, current, ...extra] = readme.split(citationStart);
  const [previous, suffix, ...remaining] = (current ?? "").split(citationEnd);
  if (!previous || suffix === undefined || extra.length || remaining.length)
    throw new Error("Invalid current-release citation block in README.md.");
  return prefix + citationStart + "\n" + body + "\n" + citationEnd + suffix;
}

function currentCitation(version, archive) {
  const release = `[Release v${version}](${github}/releases/tag/v${version})`;
  if (!archive)
    return `Cite ${release} using [CITATION.cff](CITATION.cff). Its version DOI is pending Zenodo archival.`;
  return `For version **${version}**, cite the version DOI:

> Goodwin, Christopher Thomas. ${archive.date.slice(0, 4)}. _History Zotero Auto-Tagger_. Version ${version}.
> Zenodo. <https://doi.org/${archive.doi}>.

Published **${archive.date}**. See the [Zenodo record](${archive.url}),
${release} and [CITATION.cff](CITATION.cff).`;
}

function citation(text, version, date, archive) {
  if (
    !text.includes(`    value: ${conceptDoi}\n`) ||
    !text.includes(`repository-code: ${github}\n`)
  )
    throw new Error(
      "CITATION.cff is missing the project repository or concept DOI.",
    );
  const fields = text.match(/^(?:doi|repository-artifact):.*\n/gmu) ?? [];
  const previous = fields.find((line) => line.startsWith("doi:"));
  if (
    archive &&
    previous &&
    previous.trim().split(/\s+/u).at(-1) !== archive.doi
  )
    throw new Error("CITATION.cff already has a different version DOI.");
  text = text.replace(/^(?:doi|repository-artifact):.*\n/gmu, "");
  return replace(
    text,
    /^version: .+(?:\ndate-released: .+)?$/mu,
    () =>
      `version: ${version}\ndate-released: "${date}"` +
      (archive
        ? `\ndoi: ${archive.doi}\nrepository-artifact: ${archive.url}`
        : ""),
  );
}

export function hasPreparedVersion(read, version) {
  if (currentVersion(read) !== version) return false;
  const citation = read("CITATION.cff");
  const citedVersion = /^version: (\d+\.\d+\.\d+)$/mu.exec(citation)?.[1];
  if (!citedVersion) return false;
  return (
    compareVersions(citedVersion, version) < 0 ||
    (citedVersion === version && !/^date-released:/mu.test(citation))
  );
}

export function prepareMetadata(read, version, date, notes) {
  if (!notes.trim() || Buffer.byteLength(notes) > 24_000)
    throw new Error("Provide a nonempty changelog entry under 24 KB.");
  const old = currentVersion(read);
  if (compareVersions(version, old) <= 0 && !hasPreparedVersion(read, version))
    throw new Error(`The requested version must be newer than ${old}.`);
  const files = {};
  for (const path of [
    "package.json",
    "package-lock.json",
    "plugin/manifest.json",
  ]) {
    const value = JSON.parse(read(path));
    value.version = version;
    if (path === "package-lock.json") value.packages[""].version = version;
    files[path] = json(value);
  }

  const manifest = JSON.parse(files["plugin/manifest.json"]);
  const { strict_min_version: min, strict_max_version: max } =
    manifest.applications.zotero;
  const zotero = `${min}–${max.replace("*", "x")}`;
  const vocabulary = JSON.parse(
    read("vocabulary/scholarly-vocabulary.json"),
  ).vocabulary_version;
  const algorithm = read("src/history/batch-selection.ts").match(
    /export const CLASSIFICATION_REVISION = "([^"]+)"/u,
  )?.[1];
  if (!algorithm || !vocabulary)
    throw new Error("Could not determine algorithm or vocabulary version.");

  const changes = read("CHANGELOG.md");
  const { start, end } = changelogEntry(changes, version);
  files["CHANGELOG.md"] =
    (
      changes.slice(0, start) +
      `## ${version} — ${date}\n\n${notes.trim()}\n\n` +
      changes.slice(end)
    ).trimEnd() + "\n";
  files["CITATION.cff"] = citation(read("CITATION.cff"), version, date);
  const path = notesPath(version);
  const asset = releaseAssetUrl(version);
  const sums = new URL("SHA256SUMS", asset).href;
  files[path] = `# History Zotero Auto-Tagger ${version}

Released **${date}** for Zotero ${zotero}. Algorithm **${algorithm}** and
built-in vocabulary **${vocabulary}**.

Download the [production XPI](${asset}) and [SHA256SUMS](${sums}).
See the [upgrade guide](../user-guide/getting-started.md#upgrade-and-preserve-your-work).

## Changes

${notes.trim()}

## Archive and citation

The version DOI is pending Zenodo archival. See [CITATION.cff](../../CITATION.cff).
`;
  let readme = replace(
    read("README.md"),
    /^\*\*Version [\s\S]*?(?=^\[Get started\])/mu,
    () =>
      `**Version ${version} · algorithm ${algorithm} · vocabulary ${vocabulary}.**
[Source repository](${github}) ·
[GitHub Releases](${github}/releases) ·
[Version ${version} notes](${path})

Published **${date}**. [Download the production XPI](${asset})
and verify its checksum against [SHA256SUMS](${sums}).

`,
  );
  readme = replace(
    readme,
    /history-zotero-auto-tagger-\d+\.\d+\.\d+\.xpi` from GitHub Releases/u,
    () => `${xpiName(version)}\` from GitHub Releases`,
  );
  readme = replace(
    readme,
    /Version \d+\.\d+\.\d+ uses classification\s+revision \*\*[^*]+\*\* and vocabulary \*\*[^*]+\*\*/u,
    () =>
      `Version ${version} uses classification revision **${algorithm}** and vocabulary **${vocabulary}**`,
  );
  files["README.md"] = citationBlock(readme, currentCitation(version));
  files["docs/index.md"] = replace(
    read("docs/index.md"),
    /^These guides describe version [\s\S]*?(?=\n\n)/mu,
    () =>
      `These guides describe version **${version}**, classification revision **${algorithm}** and
built-in vocabulary **${vocabulary}**. See the [version ${version} release notes](releases/${version}.md).`,
  ).replace(
    /^\[Version \d+\.\d+\.\d+ release notes\]\(releases\/[^)]+\)\.$/mu,
    `[Version ${version} release notes](releases/${version}.md).`,
  );
  files["docs/user-guide/getting-started.md"] = replace(
    read("docs/user-guide/getting-started.md"),
    /^This guide describes version \*\*[^*]+\*\*, with classification revision \*\*[^*]+\*\* and\nbuilt-in vocabulary \*\*[^*]+\*\*/mu,
    () => `This guide describes version **${version}**, with classification revision **${algorithm}** and
built-in vocabulary **${vocabulary}**`,
  )
    .replace(
      /history-zotero-auto-tagger-\d+\.\d+\.\d+\.xpi/gu,
      xpiName(version),
    )
    .replace(
      /Version \d+\.\d+\.\d+ uses algorithm \*\*[^*]+\*\* and\nvocabulary \*\*[^*]+\*\*/u,
      `Version ${version} uses algorithm **${algorithm}** and vocabulary **${vocabulary}**`,
    );

  const map = JSON.parse(read("config/public-source.json"));
  if (Object.hasOwn(map.files, path))
    throw new Error(`Release notes already exist for ${version}.`);
  map.files[path] = path;
  map.files = Object.fromEntries(
    Object.keys(map.files)
      .sort()
      .map((key) => [key, map.files[key]]),
  );
  files["config/public-source.json"] = json(map);
  return files;
}

export function doiMetadata(read, version, archive) {
  if (
    currentVersion(read) !== version ||
    !read("CITATION.cff").includes(`\nversion: ${version}\n`)
  )
    throw new Error("Citation does not match the current release version.");
  const path = notesPath(version);
  let readme = citationBlock(
    read("README.md"),
    currentCitation(version, archive),
  );
  if (readme.includes(`**Version ${version} ·`))
    readme = replace(
      readme,
      /^Published \*\*\d{4}-\d\d-\d\d\*\*\.(?= \[Download)/mu,
      `Published **${archive.date}**.`,
    );
  const original = read(path, true);
  const section = `## Archive and citation

[Zenodo version DOI ${archive.doi}](https://doi.org/${archive.doi})
identifies the [tagged source](${github}/tree/v${version}) in the
[concept DOI series](https://doi.org/${conceptDoi}). See [CITATION.cff](../../CITATION.cff).
`;
  const pending =
    /^(## Archive and citation\n\n)The version DOI is pending Zenodo archival\. See \[CITATION\.cff\]\(\.\.\/\.\.\/CITATION\.cff\)\.\n$/mu;
  // Preserve manually documented archive evidence and previously verified DOIs.
  const notes = !original
    ? `# History Zotero Auto-Tagger ${version}

[GitHub release v${version}](${github}/releases/tag/v${version}) ·
[Production XPI](${releaseAssetUrl(version)})

${section}`
    : pending.test(original)
      ? original.replace(pending, section)
      : original.includes(`https://doi.org/${archive.doi}`)
        ? original
        : /^(?:## Archive and citation)$/mu.test(original)
          ? original.replace(/^## Archive and citation$/mu, section.trimEnd())
          : original.trimEnd() + "\n\n" + section;
  const extra = {};
  if (!original) {
    const map = JSON.parse(read("config/public-source.json"));
    map.files[path] = path;
    map.files = Object.fromEntries(
      Object.keys(map.files)
        .sort()
        .map((key) => [key, map.files[key]]),
    );
    extra["config/public-source.json"] = json(map);
  }
  return {
    "CITATION.cff": citation(
      read("CITATION.cff"),
      version,
      archive.date,
      archive,
    ),
    "README.md": readme,
    ...extra,
    [path]: notes.replace(
      /^Released \*\*\d{4}-\d\d-\d\d\*\*/mu,
      `Released **${archive.date}**`,
    ),
  };
}
