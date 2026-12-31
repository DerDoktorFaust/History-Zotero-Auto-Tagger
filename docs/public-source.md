# Public source snapshot and Phase 9 transition

Phase 9B.1 established an independent development workspace from the explicit source
map. The owner-approved repository destination is
[DerDoktorFaust/History-Zotero-Auto-Tagger](https://github.com/DerDoktorFaust/History-Zotero-Auto-Tagger),
now public with owner authorization (ID **1516847322**).
The original repository is now `DerDoktorFaust/History-Zotero-Auto-Tagger-Archive`
(ID **1508005140**), retaining its unique
identity, private history and original releases. The archive must remain private
unless the owner explicitly authorizes otherwise. Never publish its source archives
or copy its Git objects into the independent repository.

`config/public-source.json` is the exact destination-to-source inclusion map.
Every application source file and reviewed automated test is named individually;
new files require a deliberate map change. Public AGENTS.md comes from the generic
template, while the active owner's AGENTS.md stays in place. Native harnesses,
private reports, crosswalks, saved profiles, caches, evidence and all other files
are omitted. The snapshot command never shells out to Git or walks ignored data.
Synthetic negative-test credentials/paths are intentional test fixtures, not owner
configuration. Content checks complement the exact map; they cannot prove the
absence of every unknown secret or settle source rights.

From the active project, use a fresh directory under temporary storage:

```sh
npm run source:snapshot -- /private/tmp/history-public-candidate
npm run source:verify -- /private/tmp/history-public-candidate
```

The destination must not exist and must be outside the active project. Symlinks,
shared files, unexpected files and traversal paths are rejected. The deterministic
SOURCE-MANIFEST.json lists exact file sizes and SHA-256 digests with no timestamp,
private commit identity or history. Repeat snapshots should have identical manifests.
Inspect actual staged files and scan them locally for secrets/privacy, including
reviewed synthetic test exceptions. Verify source links and licenses. Do not use a
whole-workspace archive, git archive, force-add or a denylist alone.

For final verification, install the locked dependencies in that temporary tree,
run the automated checks and build the current candidate there. Verify pristine
source inventory before dependency installation; node_modules/build/dist are
expected build outputs and must never be folded back into a source snapshot.
Compare the staged production XPI byte for byte with the current workspace build.
Discard only this temporary verification tree when finished, retaining its manifest,
checksums and verification evidence privately. Do not initialize Git there or use
it as a second active development workspace. This does not authorize publication.

## Approved documentation images

Only the eight exact PNG paths and inventory under `docs/assets/screenshots/`
are included. Review each image visually before changing the map; textual source
checks cannot establish pixel privacy. The [inventory](assets/screenshots/README.md)
records synthetic provenance and review results. Raw captures, rejected variants,
private fixture scripts and native logs are excluded; never add a screenshot
folder wholesale. Source snapshot approval does not close native safety acceptance.

## Documentation verification boundary

The [8C.6 report](planning/8c6-documentation-verification.md) records final content,
coverage, navigation and approved-image checks. The exact map includes that report
and the updated inventories/ledger; it still admits only the eight approved PNGs.
No snapshot, build or release verification was repeated in 8C.6. Generate and verify
the final candidate afresh in Phase 9A; documentation readiness does not close
owner rights/citation decisions or the open 8C.5B native safety gate.

## Phase 9 plan — separate authorization required

1. Finish documentation, verified creator/citation details (8C.7), provenance
   decisions and exact source/package verification. Choose the public repository
   location, URLs and manual/update distribution policy explicitly.
2. Preserve the existing private repository and all releases as a frozen archive.
   Preserve ignored research/evidence, local test configuration and machine-specific
   Codex protection in verified backups. Do not rewrite old commits or releases.
3. Generate and review a fresh snapshot. Create an independent public Git history
   from only those files when authorized. Never clone/push private historical refs.
4. Keep the plugin identifier `history-auto-tagger@history-zotero-auto-tagger`.
   Preserve preference names, encrypted credential storage, profile-local data
   formats and compatibility/migration logic. Set package/lockfile/manifest version
   1.0 consistently; verify an upgrade preserves saved history, queues, vocabulary
   choices and settings in the authorized disposable profile.
5. Version 1.0 used manual XPI installation and upgrades with a disabled loopback
   update URL. The [current release procedure](developer-guide/release-packaging.md)
   covers Zotero’s update feed from 1.1.1 onward. Use the established repository for
   releases and the actual publication date for release citation metadata.
6. Make the public project the sole active development project at the authorized
   cutover. Restore verified local-only research/configuration and safety policy
   beside it before native operations or future Codex sessions. Retain the same
   guarded launcher and ordinary check/build/commit/push/manual-release commands.
   Verify safety instructions are loaded and native preflight fails without config.
7. Stop development in the old private project. There is no ongoing synchronization,
   mirrored branch, repeated export loop or dual-repository workflow. Verify the
   public tag/source/XPI before the separately approved 1.0 release and DOI work.

No migration, new repository, remote/visibility change or publication occurs in
Phase 8C.1.2. Local native tooling stays usable in the present private workspace.

## Development after the Phase 9B.1 cutover

Open the independently prepared development workspace recorded in the private
migration report. It is the sole active project. Commit and push normal
source changes there; use the existing check/build and manual release procedures.
The owner explicitly authorized version 1.0.0 source pushes, public visibility and
release publication on **2026-12-29**, after the Phase 9B.2 checkpoint. Future
publication actions remain subject to their own release authorization.

The public `AGENTS.md` remains generic. An ignored `AGENTS.override.md` loads the
owner's machine-specific production and DEVONthink protections for local Codex
sessions. The ignored `local-data/zotero-test.json` and unchanged guarded launcher
retain the authorized test environment. Missing configuration fails closed.
The original test profile and personal model settings stay in place; no profile,
database or saved credentials belong in Git or source snapshots.

Local research inputs and private test tools are separately copied and ignored;
local Git exclusions additionally protect private tools that retain their original
script/test paths. Inspect `git status` and stage deliberate public source changes.
The exact inclusion map governs future source snapshots; new public files require
explicit map entries. Never stage local-only inputs or force-add ignored files.

Consult the original private archive for historical source, releases, evaluation
records and data not copied into active development. Its local push guard prevents
accidental publication of private history. There is no ongoing synchronization or
mirror between repositories. The historical validator copy is reference material;
its old path assumptions require review before future private corpus exercises.
