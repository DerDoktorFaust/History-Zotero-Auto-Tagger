# Release packaging and safeguards

[Developer guide](index.md) · [Development and testing](development-testing.md) · [Public-source procedure](../public-source.md)

Version **1.0.0** uses the independent
[source repository](https://github.com/DerDoktorFaust/History-Zotero-Auto-Tagger),
which is public. Releases are initiated locally by a maintainer. Keep packaging
verification separate from native acceptance and provenance clearance.

## Version and manifest metadata

Keep `package.json`, the root package metadata in `package-lock.json` and
`plugin/manifest.json` versions consistent. The build checks package/manifest
agreement; reviewers must also verify the lockfile and CITATION.cff. Preserve the plugin ID
`history-auto-tagger@history-zotero-auto-tagger` for compatible upgrades.
The manifest declares Zotero 11.0–11.x; exact native compatibility evidence is a
separate requirement. Review name, description, target runtime and compatibility
alongside the release candidate.

Version 1.1.1 is the first XPI configured for Zotero’s native plugin updater.
Installations through 1.1.0 require a manual upgrade to 1.1.1. Keep the XPI’s
`update_url` pointed at the root `updates.json` on the public repository’s
`main` branch. Maintain the feed independently of tagged releases. Package
metadata remains private for npm.

## Candidate build and explicit inclusion

For an authorized packaging task, install locked tools and run checks first:

```sh
npm ci
npm run check
npm run build
npm run release:verify -- dist/history-zotero-auto-tagger-1.1.1.xpi 1.1.1
```

The verification example matches the prepared release version; substitute the
actual agreed candidate version in both arguments. Production build inputs are
restricted to project `src` TypeScript files. The build assembles an explicit
member map, rather than recursively archiving the workspace:

- Manifest, bootstrap/settings bundles, preferences and review markup/styles.
- Released scholarly vocabulary JSON.
- MIT and CC BY 4.0 license texts, component licensing and third-party notices.

The authoritative exact list is `productionMembers` in
[verify-xpi.mjs](../../scripts/verify-xpi.mjs); build assembly is in
[build.mjs](../../scripts/build.mjs). No node_modules, test harness, private data,
source maps or arbitrary documentation directory belongs in a production XPI.
`build:dev` uses unminified code and inline maps with a separate `-dev.xpi` output;
do not distribute that as the production candidate.

## Determinism and immutable artifacts

Production uses minification, fixed ZIP metadata and sorted member paths. Verify
repeat builds from the same locked inputs produce identical bytes; deterministic
packaging is not proof of rights or software correctness. The retention helper
accepts identical existing bytes and refuses different bytes at a versioned path.
Never delete retained assets, rebuild historical versions to replace originals,
move existing tags or overwrite historical releases. Increment a candidate version
for changed artifact bytes. Preserve original artifacts and recorded digests.

The independent XPI verifier inspects actual ZIP bytes, exact members, version,
size/duplicate limits and forbidden source-map, credential, owner configuration
and harness markers. It also checks the plugin ID, Zotero compatibility and update
URL, and prints the SHA-256 of the inspected XPI. Review notices, production
imports and actual archive contents as well. Pattern
checks do not prove every unknown secret is absent.

## Dependencies, licenses and source verification

Use pinned/locked tools. Review new runtime imports before bundling: production
currently admits project source only, and `legalComments: none` can strip upstream
notices. New dependencies require license/attribution review and deliberate
packaging-policy changes. Maintain [dependency licenses](../dependency-licenses.json),
[component licensing](../../LICENSING.md), [third-party notices](../../THIRD-PARTY-NOTICES.md)
and [provenance](../provenance.md). License metadata is not exhaustive clearance.

Verify public source with the [exact snapshot procedure](../public-source.md).
Use a fresh external temporary destination, inspect the allowlisted source and
content-rule results, verify its deterministic manifest before installing
dependencies, then run clean checks/build and compare the staged production XPI
byte for byte with the candidate. Do not publish a whole-workspace archive or
private Git history. The map replaces owner safety instructions with a generic
policy and excludes local settings, research, native harnesses and private reports.
Review actual staged content locally, including synthetic scanning exceptions;
do not print matched secrets into shared logs. Never force-add excluded data.
The manifest and source verifier complement, rather than replace, manual review.

## Publish a release from the terminal

Use Node.js 24 or later, npm, Python 3, Git, the authenticated [GitHub CLI](https://cli.github.com/),
and [cffconvert](https://github.com/citation-file-format/cffconvert) for CFF 1.2.0
schema validation. The release script uses the checkout's
`local-data/release-tools/venv/bin/cffconvert` if present. Otherwise, it looks
for `cffconvert` on `PATH`. Set it up once, for example with
`pipx install cffconvert==2.0.0`. Run `gh auth login --hostname github.com`
and ensure Git can push to `origin` over your chosen protocol. For HTTPS,
`gh auth setup-git` can configure the credential helper. The account needs
write access to the public project and permission to push to `main`.
Confirm any applicable native compatibility, licensing, and provenance review
before publishing. The release script only uses the portable automated checks.

1. Put user-facing changes under `## Unreleased` at the top of
   [CHANGELOG.md](../../CHANGELOG.md). Commit them with the reviewed source.
   Switch to `main` and synchronize it with `origin/main`.
2. From the repository root, run the preview and then the interactive command,
   substituting the next version when needed.

   ```sh
   npm ci
   npm run release -- 1.1.4 --dry-run
   npm run release -- 1.1.4
   ```

   If the package already carries the candidate version and the update feed
   is behind it, the command can advance `CITATION.cff` from the previous
   version and set the release date. It also accepts a citation already set
   to the candidate version with its release date pending.

   The preview reads the local and remote state without writing files or Git
   refs. The interactive run prepares version metadata and notes in a temporary
   public-source snapshot. It asks for a short summary if the changelog has no
   pending entry. It validates CFF and the generated vocabulary reference, runs
   the complete portable check suite with locked dependencies, builds the
   production XPI and inspects its contents. It reports the exact candidate
   XPI in `dist/` and `SHA256SUMS` in `dist/release-<version>/`.

3. Review the summary and type the exact phrase shown, such as
   `publish v1.1.4`, to authorize publication. A different answer cancels
   before the release commit or any public changes. The reviewed local XPI and
   checksum remain available.

The command pushes the preparation commit, creates a tag for that exact commit,
and creates a GitHub draft. It uploads only the production XPI and checksum file,
then downloads and checks both draft assets before publishing the draft. After
publication it verifies both public assets and publishes the Zotero feed in a
separate commit. GitHub invokes the existing Zenodo integration. Later, use the
[DOI synchronization command](zenodo-archiving.md#synchronize-the-version-doi)
to record the archive in the citation and documentation.

### Resume or troubleshoot

- Rerun `npm run release -- 1.1.4` from the same checkout after an error or
  interruption. Keep the reviewed XPI and the recovery files in
  `dist/release-1.1.4/`. The command requests confirmation again. It verifies
  the saved commit and checksum, continues the existing draft or publication,
  and uploads only missing assets.
- If a process was forcibly terminated, verify it is no longer running before
  removing the empty lock directory with `rmdir dist/.release-lock`. Keep the
  version's recovery files. Use the same procedure for DOI synchronization.
- If an existing tag points elsewhere, an asset differs, or GitHub shows an
  incomplete upload, inspect the release before proceeding. The command stops
  on an unexpected asset. A failed upload can leave a zero-byte placeholder in
  an unpublished draft. After verifying that it is a placeholder from this draft,
  remove only that placeholder in GitHub, then rerun. Published assets and tags
  are immutable.
- If the remote has moved unexpectedly, inspect the reported Git state before
  resuming. The command only fast-forwards the reviewed commits. If a retained
  XPI differs from a new build before publication, use a new version for the new
  bytes. If a CDN is serving stale data after publication, retry the same version
  when the public URLs are ready.
- A missing or failing check stops the process. Install any missing prerequisite
  and rerun. For a stale generated vocabulary reference, run
  `python3 -B scripts/validate_and_render.py`, review the diff, and commit it before
  retrying.

## Publish and verify the Zotero update feed

The release command invokes [the existing update manifest helper](../../scripts/update-manifest.mjs)
after the public checksum file matches the reviewed copy. The helper independently
verifies the local production XPI, downloads the versioned public XPI, and compares
size and SHA-256 before adding the entry. The script preserves existing feed
entries, pushes the reviewed feed commit, then checks the digest in the raw public
feed. The feed follows [Zotero's update format](https://www.zotero.org/support/dev/zotero_7_for_developers).

For manual recovery with explicit release authorization, the helper can check the
exact production artifact and prepare the **local** feed without publishing it:

```sh
npm run release:update-manifest -- dist/history-zotero-auto-tagger-1.1.4.xpi 1.1.4
```

Prefer rerunning the interactive release command when it has a recovery record.
Test native upgrade behavior separately in the guarded disposable profile when
required for the release.

## Version 1.0 publication checkpoint

Phase 9B.1 completed the independent sanitized workspace/history cutover. The
original archive remains private and unchanged; only the independent repository
is eligible for public visibility. The [transition record](../public-source.md)
preserves the identities and source boundary.

Before any push, visibility change, tag or release publication, provide the owner
the exact source tree, package filename/size/SHA-256, focused verification results,
release notes and remaining gates; obtain explicit publication authorization.
The owner authorized the 1.0.0 publication on **2026-12-29**. GitHub private
vulnerability reporting is enabled and its API status/public entry point are
verified; see [SECURITY.md](../../SECURITY.md). The
[release notes](../releases/1.0.0.md) record the version and distribution policy.

After authorization, set the actual publication date in CITATION.cff and finalize
publication wording. GitHub private vulnerability reporting must be enabled and
verified once public visibility permits; update SECURITY.md only after that
verification. Reverify affected source/package inputs before committing/pushing,
tagging v1.0.0 and publishing the release with the verified production XPI and
checksum. Verify the remote tree and downloaded bytes, and reconfirm that the
archive remains private with unchanged refs/releases. Never import historical
refs/releases. Phase 9C is now complete; the
[verification record](../planning/zenodo-metadata.md) documents the published DOI,
archive contents and metadata limitations. The existing tag and XPI are retained.
