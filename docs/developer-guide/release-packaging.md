# Release packaging and safeguards

[Developer guide](index.md) · [Development and testing](development-testing.md) · [Public-source procedure](../public-source.md)

Version **1.0.0** uses the independent
[source repository](https://github.com/DerDoktorFaust/History-Zotero-Auto-Tagger),
which is public. No automatic publishing workflow
runs. Keep packaging verification separate from native acceptance, provenance
clearance and permission to release.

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

## Future routine release publication

After a public development repository exists, ordinary releases should use its
reviewed current source and agreed candidate metadata. Confirm checks, relevant
native compatibility evidence, licensing, documentation and upgrade implications.
Obtain release authorization for the exact source/tag, destinations and asset paths.
Record the source commit/tag and asset digest, upload only reviewed assets, then
verify the uploaded digest and tag through the destination service. A successful
build is not release permission. Do not change repository visibility, replace
assets, upload local evidence or publish unrelated material as a side effect.

Update the changelog's upcoming status only when publication is authorized and
confirmed. Use the [verified archive and creator metadata](../planning/zenodo-metadata.md)
and [citation file](../../CITATION.cff). Verify release-specific citation metadata and archival records against
the actual release; add a version DOI only after one has been assigned. Follow
[automatic Zenodo archiving and DOI updates](zenodo-archiving.md), including
removing the previous version DOI before tagging a new version. Version 1.0.0
is archived; affiliation does not imply institutional endorsement.

## Publish and verify the Zotero update feed

1. Keep the candidate out of `updates.json` throughout preparation. The initial
   feed has an empty update list. Run a native upgrade test in the guarded
   disposable profile, including an invalid checksum and a check of retained data.
2. After release authorization, manually publish the new version tag and its
   verified production XPI plus `SHA256SUMS` on GitHub Releases. Confirm the
   published tag, asset filename and checksum. Use the exact local XPI that was
   verified for the release.
3. Run the update helper after the versioned asset is anonymously downloadable.

   ```sh
   npm run release:update-manifest -- dist/history-zotero-auto-tagger-1.1.1.xpi 1.1.1
   ```

   The helper verifies the local XPI, downloads the exact version-specific public
   asset, and compares size and SHA-256. It updates the local feed only after a
   match. Existing entries are retained and their checksums are immutable. The
   helper edits a local file and requires no GitHub credentials.
4. Review the feed diff and verify the public-source snapshot. Commit and push
   the feed to `main` with publication authorization. Fetch the raw feed
   anonymously, confirm the version, compatibility and SHA-256, and recheck the
   public asset against that digest. Retry verification if the raw feed is still
   cached. For releases after 1.1.1, confirm that a supported Zotero installation
   running an older update-enabled plugin can see the update. Retain versioned
   assets for advertised entries.

The JSON feed follows [Zotero’s plugin update format](https://www.zotero.org/support/dev/zotero_7_for_developers).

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
