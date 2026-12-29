# Current project status

## Phase 9C complete — Zenodo verification and academic citation integration

Completed **2026-12-29**. The original version **1.0 development roadmap is
complete**, including public publication, Zenodo verification and citation
integration. Historical checkpoints below retain their original acceptance
limits; this section supersedes their pending Zenodo/DOI status.

- Published software: **History Zotero Auto-Tagger**, version **v1.0.0**, dated
  **2026-12-29**. Creator **Christopher Thomas Goodwin**, Department of History,
  University of Florida, [ORCID 0000-0003-0723-6369](https://orcid.org/0000-0003-0723-6369),
  verified against the public record and both JSON metadata formats.
- Version DOI: [10.5281/zenodo.25764298](https://doi.org/10.5281/zenodo.25764298).
  Concept DOI: [10.5281/zenodo.25764297](https://doi.org/10.5281/zenodo.25764297),
  verified as the all-versions identifier and resolving to the current record.
- Downloaded Zenodo source ZIP: **3,137,247 bytes**, SHA-256
  `736f1734625b2b9b2021444c2e41eae1c144e5cd489995e422f603cea2973489`.
  All **266 archived files** match the tagged source byte for byte and its
  public-source map. Component license texts and notices are present.
- README now provides the concept DOI badge, How to Cite, the version citation
  and published record link. CFF contains the version DOI, verified date,
  creator/ORCID, archive URL, concept identifier and relevant subject keywords.
  [Future archival and DOI updates](docs/developer-guide/zenodo-archiving.md)
  are documented and included in the public-source map.
- [Full verification](docs/planning/zenodo-metadata.md) records the published
  description, licenses and repository association. Zenodo's imported Notes
  still contain a pre-DOI sentence; published keywords are absent; structured
  licensing lists MIT while the description/notices explain component scope.
  These are documented record metadata limitations, not claims of correction.
  No Zenodo record metadata or deposited files were edited in this phase.
- Citation schema, documentation links and the exact current public-source
  snapshot are validated. No plugin build or native tests are required for
  these documentation/citation changes. Tag **v1.0.0** remains at annotated
  object `8fb3c111c7203837122817bf5ae309c7d852f50e`, commit
  `084da88a32a4f9dac9b8369c1056df63dc938a89`. The **317,119-byte** XPI retains
  SHA-256 `1d11c8a8c6489e290859a1820f3d9fa64b4858d9f6b6fb850e5ff7c742948437`.
  No new release, tag change, source functionality change, Zotero access or
  private historical archive access occurred.

## Preserved Phase 9B.2 closeout — v1.0.0 published

Published **2026-12-29 at 17:03:45 UTC**, after explicit owner authorization.

- Public repository: [History Zotero Auto-Tagger](https://github.com/DerDoktorFaust/History-Zotero-Auto-Tagger),
  ID **1516847322**. Only this repository changed visibility. Archive
  **1508005140** remains private; its **26 refs**, **25 releases** and **25 assets**
  match the phase-start inventory exactly. Anonymous archive API access returns
  404. Its local workspace was untouched and no historical release was transferred.
- Release: [History Zotero Auto-Tagger 1.0.0](https://github.com/DerDoktorFaust/History-Zotero-Auto-Tagger/releases/tag/v1.0.0),
  the latest non-draft, non-prerelease release. Annotated tag **v1.0.0** targets
  source commit `084da88a32a4f9dac9b8369c1056df63dc938a89`, verified against
  remote tree `d1ad21d83c654548ecb235d15853bd91d4d3004e`. The published tag and
  assets are retained unchanged; subsequent documentation records this closeout.
- [Production XPI](https://github.com/DerDoktorFaust/History-Zotero-Auto-Tagger/releases/download/v1.0.0/history-zotero-auto-tagger-1.0.0.xpi):
  **317,119 bytes**, **12 exact members**, SHA-256
  `1d11c8a8c6489e290859a1820f3d9fa64b4858d9f6b6fb850e5ff7c742948437`.
  The release also includes [SHA256SUMS](https://github.com/DerDoktorFaust/History-Zotero-Auto-Tagger/releases/download/v1.0.0/SHA256SUMS).
  Both assets were downloaded anonymously with HTTP 200 and matched approved
  local bytes and GitHub's upload digests. The downloaded XPI passes the existing
  exact-member/content gate. No immutable artifact was overwritten.
- The public tagged source archive matches all **266** verified file digests;
  source-manifest SHA-256
  `e0aff7500db8485c0ea337e296f74e2c638db269aa969ec9f62d03c6eb96b665`.
  Complete independent history, exact source/content gates, eight unchanged approved
  screenshots and **124** locked dependency-license records pass. CFF 1.2.0
  metadata validates; the public tag citation date matches the actual publication
  date **2026-12-29**. Final source changes affect documentation/citation only;
  rebuilding retained the exact approved production XPI.
- GitHub private vulnerability reporting is **enabled and verified** through
  authenticated and anonymous API status and the public **Report a vulnerability**
  entry point. Anonymous form access requires GitHub sign-in. No test report was
  submitted. [SECURITY.md](SECURITY.md) describes this verified route without a
  personal email address.
- The pre-publication **54 focused tests**, clean-source build, typecheck, lint,
  formatting and reproducibility checks passed. Affected citation, source/history,
  documentation links, remote tag/source and downloaded artifacts were reverified
  during publication. No full classification evaluation or new native 1.0.0 test
  was run. Plugin ID, algorithm **8b1.4**, vocabulary **0.2.2**, application source
  and compatible state/cache identities remain unchanged. Installation/upgrades
  remain manual. No Zotero launch, production-profile/data access or live model
  request occurred.

**Phase 9B.2 is complete.** Zenodo integration was not initiated. Next phase:
**9C — Zenodo Archiving and DOI Assignment**, requiring separate authorization.

The following pre-publication checkpoint and earlier records preserve their
original states, dates and acceptance limits; their pending publication gates
are superseded by the completed verification above.

## Phase 9B.2 — 1.0.0 prepared; publication authorization required

Prepared **2026-12-29** in the sole active independent workspace. The repository
[DerDoktorFaust/History-Zotero-Auto-Tagger](https://github.com/DerDoktorFaust/History-Zotero-Auto-Tagger)
is verified as ID **1516847322**, still **private**. The original archive is
ID **1508005140**, still **private**, with its **26 refs**, **25 releases** and
**25 assets** preserved. No archive workspace changes or historical release
transfers are part of this phase.

- Package, lockfile, manifest and citation versions agree on **1.0.0**. Source,
  issue/contribution and release instructions use the established repository.
  README, changelog and guides accurately describe a prepared, unpublished release.
  CITATION.cff validates against CFF 1.2.0; the actual `date-released` is deliberately
  deferred until publication. Creator/ORCID and component licenses are retained.
- Plugin ID remains `history-auto-tagger@history-zotero-auto-tagger`, algorithm
  **8b1.4** and vocabulary **0.2.2**. Application source, vocabulary, preferences,
  persistence and guarded launcher are unchanged. Cosmetic software versioning
  does not invalidate classifications or compatible embeddings. Version 1.0
  uses manual XPI installation/upgrades and retains the disabled loopback update URL.
- The explicit source map includes **266 files**: the previous 265 and prepared
  [1.0.0 release notes](docs/releases/1.0.0.md). Exact inventory/content gates and
  complete independent Git-history checks exclude private historical commits,
  owner configuration, local policy overrides, research and diagnostic material.
  All eight approved screenshots remain byte-identical. The **124-package** locked
  license inventory agrees with dependency metadata; rights approval is preserved.
- Typecheck, lint and formatting pass. **54 focused existing tests pass**, covering
  packaging/reproducibility, immutable retention, source/security gates, synthetic
  launcher safeguards, version-independent freshness and offline cache reuse.
  The nested macOS sandbox test initially skipped under the outer execution
  sandbox, then passed separately using synthetic temporary files. No full
  classification evaluation, live inference/embedding request or Zotero launch
  was performed. Production Zotero profiles/data were not accessed.
- Production package: **history-zotero-auto-tagger-1.0.0.xpi**, **317,119 bytes**,
  **12 exact members**, SHA-256
  `1d11c8a8c6489e290859a1820f3d9fa64b4858d9f6b6fb850e5ff7c742948437`.
  It passes the production content gate and reproducibility checks. Relative to
  the verified 9A.2 candidate, only manifest version, the embedded bootstrap
  version label and corrected LICENSING attribution text change. Nine members,
  including vocabulary, preferences, UI assets and other notices, are identical.
  The immutable 0.8.19 artifact remains unchanged. No new native 1.0.0 upgrade
  test is claimed; retained 9A.2 compatibility evidence and limits follow below.

**Publication checkpoint:** no release commit has been pushed, visibility changed,
tag created or GitHub release published. Private verification evidence and the
prepared GitHub release body are excluded from the public source map.

**Remaining publication steps after explicit owner authorization:** set the actual
publication date and finalize status wording; reverify affected source; push and
verify the approved source tree; make only the new repository public; enable and
verify GitHub private vulnerability reporting and update SECURITY.md; create
**v1.0.0** and publish **History Zotero Auto-Tagger 1.0.0** with the verified XPI,
size and checksum; verify public downloads and archive preservation. GitHub's
private-reporting API currently returns 404 for this private repository, so the
route is not claimed operational. No other technical blocker was found in the
focused checks. Stop here for owner publication approval.

Next: **9C — Zenodo Archiving and DOI Assignment**, after authorized publication.
The earlier phase records below are historical and retain their original dates,
versions and acceptance limits.

## Phase 9B.1 — independent private development workspace established

Completed local migration checks on **2026-12-29** for development **0.8.19**.
The owner approved an independent repository at
`DerDoktorFaust/History-Zotero-Auto-Tagger`, initially **private**, and renaming
the original repository to `DerDoktorFaust/History-Zotero-Auto-Tagger-Archive`.
The archive must remain private unless the owner explicitly authorizes otherwise.
The verified local checkpoint preceded the repository transition. The private archive
retains GitHub ID **1508005140**, its **26 branch/tag refs**, **25 releases** and
**25 assets**. The new independent private repository has distinct ID **1516847322**;
its initial history begins with a single sanitized root commit. No fork, mirror,
private historical commit or historical release was imported. The archive workspace
has explicit archive fetch/push URLs and a verified local hook blocking pushes.

This independent workspace is now the sole active development workspace. Consult
the preserved private archive for historical work; no ongoing synchronization is
required. The owner's acceptance of a timestamp-only `.git/FETCH_HEAD` refresh is
recorded privately; its bytes and file identity were unchanged at that checkpoint.
All original source/private-data digests, refs, history and uncommitted documentation
were preserved. Repository-local remote and push-guard changes are intentional.

- Copied the explicit **265-file** sanitized map into an independent workspace,
  without private Git objects, hard links or inherited remotes. The owner approved
  the existing public GitHub noreply commit identity.
- Preserved original tracked files, uncommitted Phase 9A documentation, Git history,
  releases and ignored private data in their original locations. Private migration
  inventories, checksums and a preservation copy of the uncommitted patch are retained
  locally. No original source files were moved, deleted or overwritten.
- Restored **98** checksum-verified local-only files: research fixtures and inputs,
  private native/replay/stress tools, test-launcher configuration, machine safety
  instructions and a historical validator reference. Exclusions were verified before
  copying. Historical evidence/releases and generated artifacts remain in the archive;
  dependency directories were installed independently. No Zotero profile/database or
  saved credential files were copied.
- Offline locked dependency installation, typecheck, lint, formatting and **62 focused
  tests** pass, including packaging reproducibility and synthetic sandbox enforcement.
  Documentation verification resolves **1,048 relative links/anchors** across all
  **55 reachable Markdown destinations**. The full suite and classification evaluation
  were not repeated.
- Production XPI verification passes for **12 exact members**, **317,095 bytes**;
  SHA-256 `55bb1e149b826cfb5f2ab5c96842bc11b2f2aa934a8e4eff4ff280a01305f596`,
  byte-identical to Phase 9A.2. Plugin ID, algorithm and vocabulary remain unchanged.
- Machine policy is locally loaded from an ignored `AGENTS.override.md`. The guarded
  launcher and copied configuration retain production protection; configuration-only
  checks reject missing authorization/configuration and production overlap. No Zotero
  launch, profile access, inference or embedding request occurred.

Public visibility, security-reporting configuration, release-specific metadata,
update-policy approval and final **1.0.0** verification remain Phase 9B.2 work.
No public release, version 1.0 reservation or Zenodo integration is authorized here.
The retained historical verification records and their limitations follow below.

## Phase 9A owner closeout — ready for Phase 9B

**Phase 9A is complete and ready for Phase 9B**, following the owner's closeout
decisions on **2026-12-29**. These decisions supersede the pending owner-approval
and incident-acceptance gates in the preserved verification records below. No
other substantive publication blocker is identified in the existing records;
Phase 9B implementation and final release gates remain as specified below.

- **Vocabulary provenance/licensing approval closed.** The owner confirms the
  reported concerns do not prevent public vocabulary distribution and approves
  the existing licensing policy. Attribution, component licenses and provenance
  documentation are preserved. The existing provenance record identifies no
  specific offending term or established third-party rights issue requiring
  separate resolution. No further vocabulary audit is requested; owner approval
  does not constitute an independent term-by-term originality certification.
- **8C.5B incident accepted for release purposes.** The owner acknowledges that
  the production profile was inadvertently launched, that Codex recognized the
  incorrect profile and immediately stopped further activity, and accepts closeout
  taking account of the successful guarded 9A.2 native verification. The factual
  incident record and all production-profile protections remain intact. Historical
  non-modification has not been independently proven beyond available evidence.
  No further native investigation is requested.
- **Security-reporting channel selected.** GitHub private vulnerability reporting
  is owner-approved as the intended route. Configure it, verify access and update
  SECURITY.md with the actual public repository's reporting instructions during
  Phase 9B. It is not yet configured or verified; this is a Phase 9B requirement
  before publication, rather than an unresolved channel-selection decision.

Phase 9B retains release-dependent 1.0.0 package/lockfile/manifest/citation metadata,
actual public repository/download URLs, approved update policy, citation release
date and final exact source/package verification after those changes. Zenodo/DOI
integration remains subsequent separately authorized work. The existing single
active public workspace plan, private repository/releases/data preservation,
plugin identity/compatible state and production-profile safeguards remain required.
Existing verification limits and optional visual improvements remain recorded.

This closeout changes STATUS and roadmap only. No tests, rebuild, Zotero access,
audit, native investigation, security-feature configuration, repository migration,
commit/push, publication or Zenodo integration was performed. Phase 9B was not
initiated by this closeout.

## Preserved Phase 9A.2 — Final build, packaging and upgrade verification

The verdict and owner gates below record the pre-closeout state; the owner
decisions above supersede them without changing the technical evidence.

Completed **2026-12-29** using the verified 9A.1 snapshot, manifest SHA-256
`bf17e1e087c25073d6e7dd7870a9c342ce5a67ca50478fc888b60079d12d16e5`.
**Verdict: Not ready for release.** Technical candidate checks pass with the native
UI limits below; owner publication gates and final release metadata remain open.
This phase authorizes neither Phase 9B execution nor publication.

- **Clean source:** copied the verified 265-file snapshot into isolated temporary
  staging; verified it before installing dependencies. `npm ci --offline` with the
  existing lockfile/cache and `npm run check`/`build` succeeded. No private Git,
  owner paths, saved Zotero settings, credentials, research files or private build
  outputs were supplied to the build. Dependencies were installed independently,
  without the 9A.1 external dependency link. Every manifested source digest remains
  unchanged after checks/build; generated outputs stay outside publication inputs.
- **Automated checks:** typecheck, lint and formatting pass. The full portable
  suite ran **once: 784 total, 782 passed, zero failed, two skipped**. The Git-ignore
  test intentionally skips without `.git`; the synthetic macOS sandbox test skips
  because the outer execution sandbox prevents nested `sandbox-exec`. The private
  machine-specific native-isolation test is deliberately absent from public source,
  accounting for the difference from the historical 785-test private suite.
- **Package:** newly built **0.8.19 verification candidate**, **317,095 bytes**;
  existing exact-member/content security verification passes for all **12 members**.
  Manifest/package/lockfile versions and plugin ID agree. Vocabulary and four
  license/attribution files match source bytes. Existing gates reject personal
  configuration, secret patterns, research/cache/diagnostic artifacts, native
  harnesses and source maps. Existing packaging tests verify byte reproducibility;
  the explicit build retains identical bytes. No historical XPI was overwritten,
  no historical release reconstructed and no immutable official 1.0 artifact reserved.

Candidate SHA-256:
`55bb1e149b826cfb5f2ab5c96842bc11b2f2aa934a8e4eff4ff280a01305f596`.

**Native upgrade:** the existing guarded installer/launcher and private synthetic
observer infrastructure verified **0.8.18 → 0.8.19** only in AutoTaggerTest. The
observer was adapted locally to remove credential decryption, use a fresh PID gate
and check compatible stores; these private harness changes are excluded from source.
Independent exact-PID lock/database proof preceded observer authorization. The
installed production XPI loaded with the unchanged plugin identity; menu and
preferences registration/resource access passed. Installed Classification Manager,
history/results and support-export callbacks rendered successfully in native
offscreen DOM. **15 saved jobs**, persistent queue records, active vocabulary,
vocabulary/document embedding caches and **five tag-operation records** were readable.
All **311 managed files**, compatible saved settings and the opaque encrypted
credential representation were preserved. No forced reset was observed; credential
values were neither inspected nor decrypted by the harness. **Zero inference
requests**, no classification/embedding generation and no bibliographic tag writes.

Temporary extension-scan settings were restored; the observer/gate was removed.
The verified test process quit normally, launcher postflight confirmed unchanged
registry/default selection, and final guarded preflight confirmed no active Zotero.
No GUI app/bundle resolution or production-profile access was used. This supplies
fresh native/postflight evidence; it does **not** retroactively clear the 8C.5B
production-boundary incident or establish that historical production state was
unchanged. That incident still needs separate safety acceptance.

Verification limits: native callbacks used offscreen DOM, so visible Manager/
preferences-window layout and filepicker interaction were not tested. Zotero logged
graphics subprocess/sandbox warnings but completed the observer and clean shutdown.
The installed upgrade is the current development candidate, not a future final 1.0
package; arbitrary upgrades/downgrades and cross-version restore remain uncertified.

**Phase 9B plan reviewed:** the explicit source tree can seed independent Git
history without private objects; no repository was initialized. Existing
`docs/public-source.md` transition steps preserve the private repository/releases,
research/testing data, protected production boundary, plugin identity and compatible
storage contracts. Verified local backups/restoration precede native work at cutover.
The public workspace becomes the sole development repository; the private one is
an archive, with no ongoing synchronization. No cutover or backup execution is claimed.

**Actual publication blockers:** owner authorship/contribution and vocabulary
wording provenance clearance; designation/verification of a private security-reporting
route; separate acceptance of the prior native incident. **Release-dependent gates:**
consistent 1.0.0 package/lockfile/manifest/citation metadata, public repository and
download URLs, approved update policy/endpoint, real citation release date and final
source/XPI checks after those edits. Creator identity is already verified. Zenodo
and DOI updates follow separately authorized publication. Additional screenshots
and rendered diagrams remain optional; the disclosed S37 label issue remains a
usability limitation. No new substantive technical failure was found.

Evidence: isolated temporary build/check/package logs and checksum; ignored
`local-data/phase9a2` native staging, preservation, observer and postflight records.
Only STATUS/roadmap tracked documentation changed. No repeated comprehensive
security/documentation audit, classification evaluation, live LLM request, feature
development, production Zotero access, repository/remote/visibility change, workspace
relocation, commit/push, release publication or Zenodo integration occurred.
**Stop after Phase 9A.2.**

## Preserved Phase 9A.1 — Final public-source readiness checks

Completed **2026-12-29** for development **0.8.19**, algorithm **8b1.4** and
vocabulary **0.2.2**. The temporary sanitized source candidate passes the focused
checks. **Phase 9A.2 is not cleared for cutover or publication** until the recorded
owner and safety blockers below are resolved. No new technical snapshot blocker
was found; earlier implementation completion does not close retained release gates.

Verification results:

- Existing `source:snapshot` and `source:verify` pass on the actual temporary
  tree: **265 mapped files**, plus `SOURCE-MANIFEST.json`, with exact inventory,
  sizes, SHA-256 digests and public-content checks. Manifests and verification
  evidence are retained separately in temporary storage; no Git was initialized.
- All **112 application source files**, **five plugin assets**, public vocabulary,
  **65 portable test/support files**, seven public scripts, locked build/tool
  configuration, documentation, **eight approved screenshots**, licenses/notices,
  dependency inventory, `CITATION.cff` and planned Zenodo metadata are present.
  Machine-specific native/replay/stress harnesses, including
  `live-isolation.test.ts`, remain deliberately excluded.
- Exact inventory excludes private Git history, credentials/saved configuration,
  research/evaluation data, diagnostic exports, caches, local-only artifacts,
  dependencies and build/distribution outputs. Existing content rules pass with
  their reviewed synthetic test exceptions. Public AGENTS matches the generic
  template; the owner's active safety instructions remain local.
- **42 focused existing security/public-source tests pass** from the snapshot.
  The retained-XPI test that invokes a build and the private-Git ignore test were
  excluded by name. Existing dependencies were resolved outside the snapshot;
  no dependency installation or snapshot inventory contamination was needed.
- Existing documentation validator passes: **55 mapped Markdown destinations**,
  all reachable from README; **1,048 relative links/anchors**, zero errors;
  **ten image embeds / eight approved PNGs**. PNG chunk inspection agrees with
  the approved inventory. Prior pixel, external-link and diagram verification
  evidence is retained; those reviews were not repeated.
- Citation YAML validates against the existing cached **CFF 1.2.0 schema**;
  creator/ORCID, title and development version agree with verified attribution.
  All **124 locked dependency package/version/license records** match the license
  inventory. Package/lockfile component-license expressions and required
  license/notice build inputs agree. Rights clearance remains separate.

Outstanding gates were reconciled against the roadmap, `docs/provenance.md`,
`SECURITY.md`, the Q01–Q12 ledger and 8C.5B/8C.6 verification records:

| Gate                                                             | Disposition                                                                                                                                    |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Authorship/contribution rights and vocabulary wording provenance | Explicitly open in the provenance record; requires owner clearance.                                                                            |
| Private security-reporting route                                 | Unassigned/unverified in SECURITY.md; designate and verify access before publication.                                                          |
| 8C.5B native isolation/shutdown safety closure                   | Pending in status, roadmap and visual review; separate closure required. No native work here.                                                  |
| Creator metadata                                                 | Verified. Historical pending-identity references are superseded by owner-authorized CFF/README/Zenodo metadata; release fields remain pending. |
| Final release artifact                                           | Prior 0.8.19 evidence preserved. Exact 1.0 source/package, clean build, checksums and authorized upgrade verification remain release gates.    |

Release-dependent changes remain: synchronize **1.0.0** in package, lockfile,
manifest and citation; reconcile development/upcoming language in README,
CHANGELOG, SECURITY, licensing/provenance and status records; choose actual public
repository/source/download URLs and manual/automatic update policy. Explicitly
retain or replace the deliberately disabled loopback HTTPS `update_url` under
that policy. Set actual citation release date/repository fields for the authorized
release. Zenodo follows publication under separate authorization; add DOI/archive
metadata only when assigned. No destination, date, reporting address or DOI was
invented.

The migration plan preserves the private repository/history/releases as an archive
without rewriting or recreating them; starts independent public history from the
explicit snapshot; retains plugin ID
`history-auto-tagger@history-zotero-auto-tagger`, preference/storage identities and
compatibility logic; preserves local test configuration, harnesses, research and
machine-specific safety instructions in verified backups for restoration.
Production-profile protection and the guarded fail-closed launcher remain required.
Only the public repository becomes active after authorized cutover; development
stops in the archived private repository, without ongoing mirroring or exports.
These are verified plan requirements, not completed backups/migration/native
upgrade evidence. Compatibility/restore claims retain Q01/Q06/Q12 limits; S37 and
optional screenshot/layout improvements remain disclosed.

Only STATUS and roadmap documentation changed. No historical audit, comprehensive
code review, full suite, classification evaluation, inference/embedding request,
build/install, Zotero access, historical release recreation, repository/remote/
visibility change, migration, commit/push, publication or Zenodo integration
occurred. **Stop after Phase 9A.1.**

## Preserved 0.8.19 development prerelease preparation

The owner authorized commit, push and release of the latest unreleased version
in the existing private repository. Version **0.8.19** was absent from remote
releases and tags; the preceding release was **0.8.14**. The candidate passes
typechecking, lint, formatting and **784 automated tests**, with one skipped
nested-sandbox test. The production XPI passes exact-member verification and
rebuilds to identical retained bytes (317,095 bytes; SHA-256
`55bb1e149b826cfb5f2ab5c96842bc11b2f2aa934a8e4eff4ff280a01305f596`).
This is a development prerelease; public 1.0, repository transition, Zenodo and
the recorded native safety/provenance gates remain separate. No native Zotero
operation was performed during this release preparation.

Owner-verified creator metadata is now recorded in [CITATION.cff](CITATION.cff),
the [README author section](README.md#author) and the
[planned Zenodo metadata](docs/planning/zenodo-metadata.md). Christopher Thomas Goodwin's
name, affiliation and ORCID are authorized for public attribution; the academic
title appears in the README. Institutional affiliation does not imply sponsorship,
ownership or endorsement. Release-specific citation fields and the remaining
publication gates still require their existing release checks.

## Preserved Phase 8C.6 verification status

Phase **8C.6 — Final Public Documentation Verification and Quality Control** is
complete for **0.8.19**, algorithm **8b1.4**, vocabulary **0.2.2**. Documentation
content is ready subject to the remaining citation, owner and release gates.
See the [verification report](docs/planning/8c6-documentation-verification.md) and
[Q01–Q12 ledger](docs/planning/8c2-documentation-plan.md#phase-8c6-verification-ledger--2026-12-29).

F01–F36, S01–S38, A01–A25 and workflows A–K are covered. Local navigation,
public inclusion and existing content checks pass; all eight approved images were
rechecked and all eleven Mermaid diagrams parse. Corrected unattended extraction
guidance, vocabulary-vector reuse and recovery-diagram syntax. The S37 interface
label mismatch is disclosed separately; no plugin behavior changed. Rendered host
layout and additional screenshots remain optional improvements.

Publication gates remain: verified creator/citation metadata (8C.7), owner rights/
provenance clearance, a verified private security-reporting route, actual public
distribution/update choices, final exact source/package verification and separately
authorized cutover/release. **8C.5B native safety closure remains pending**; this
phase performs no native work and does not clear that gate. Compatibility and
cross-version backup claims retain their documented limits.

No software suite, build, benchmark, inference, Zotero/profile access, native
testing/installation/capture, snapshot, commit, push, release, migration, visibility
change or Zenodo deposit occurred. Existing unrelated changes are preserved.
Next: **8C.7 — Citation Metadata and Academic Attribution**. Stop after 8C.6.

## Preserved Phase 8C.5B documentation status

Phase **8C.5B — Public Documentation Screenshots and Visual Presentation** has
implemented its documentation deliverables, with capture deferrals and **native
session safety closure pending**. Development candidate **0.8.19**, algorithm
**8b1.4** and vocabulary **0.2.2** are unchanged; public 1.0 remains unpublished.

- **Eight approved native images**, from installed plugin **0.8.18** / Zotero
  **11.0**, with fictional publications, fixture results and public vocabulary.
- Three images in the [README](README.md); matching illustrations in five user
  guides: classification, batches/history, review/tags, comparison and vocabulary.
- [Screenshot inventory](docs/assets/screenshots/README.md), individual visual
  privacy checks, captions/alt text and exact asset inclusion in the public map.
- Focused Mermaid source review, with terminology, network-payload and
  accepted-proposal clarification; no plugin functionality or architecture change.

[Visual review and deferrals](docs/planning/8c5b-visual-review.md) records uncaptured
connection/semantic settings, cache/preparation controls, native statistics,
mutation/consolidation previews and verified recovery. Those native interfaces
were not isolated by the in-memory capture fixture. Rendered Mermaid layout is
still unverified. No live inference, build, installation, release, commit, push,
repository migration or visibility change occurred.

The capture pass recorded zero inference requests. All 311 plugin-managed test
files, library item/tag/collection counts and non-secret settings passed
preservation checks. Credentials were not inspected by the capture harness.
The shutdown monitor reported a missing test lock and unchanged registry. A
post-quit UI status check returned a different library window outside the verified
test session, and UI interaction stopped immediately. No images from that window
were included. Native safety acceptance and the final no-active-Zotero postflight
remain open; a fully maintained production-access boundary is **not** claimed.

Documentation verification passed: 46 Markdown files, 1,004 relative links, ten
image embeds, five public-source policy tests and a fresh 262-file source snapshot.
Pixel privacy review was separate from source scanning.

At the end of 8C.5B, the next phase was 8C.6 (now completed above). Resolve
native safety closure and review capture deferrals before treating 8C.5B as an
unconditional completion. Remaining publication requirements and owner decisions
are tracked in the [roadmap](docs/roadmap.md).

## Preserved Phase 8C.5A documentation status

Phase **8C.5A — Public README, Documentation Navigation, Developer Guides and
Project Policies** is complete for development version **0.8.19**. Public **1.0**
is upcoming and unpublished. Algorithm **8b1.4**, vocabulary **0.2.2** and plugin
functionality are unchanged. Classification acceptance remains closed.

Completed:

- [Public README](README.md), [documentation hub](docs/index.md) and recommended
  reading routes reaching all 14 user guides, ten architecture topics and index.
- [Developer index](docs/developer-guide/index.md),
  [development/testing](docs/developer-guide/development-testing.md) and
  [release packaging](docs/developer-guide/release-packaging.md), including
  portable synthetic development, native isolation and publication safeguards.
- [Contribution guidelines](CONTRIBUTING.md), [security policy](SECURITY.md) and
  [upcoming 1.0 changelog](CHANGELOG.md). Legacy development/release entry URLs
  remain usable; the vocabulary engine's unique reference material is retained.
- [8C.5B capture checklist](docs/planning/8c5b-screenshot-checklist.md), with eight
  primary compositions and conditional V01–V12 supporting frames. No captures in 8C.5A.

The [feature coverage matrix](docs/planning/8c2-feature-inventory.md#phase-8c5a-coverage-completion--2026-12-29)
and [architecture coverage matrix](docs/planning/8c2-architecture-inventory.md#phase-8c5a-coverage-completion--2026-12-29)
close F36/A25 documentation depth. The
[verification ledger](docs/planning/8c2-documentation-plan.md#phase-8c5a-verification-ledger--2026-12-29)
records navigation, source references, diagram-source and existing public-content
gate checks, with their limits. Eight new public documents are explicitly mapped.

This phase changes documentation and its inclusion map only. Existing unrelated
working-tree changes are preserved. No plugin build, native test or installation,
Zotero/profile access, live classification/embedding request, screenshot,
repository migration/visibility change, archival publication, commit, push or
release occurred. Private historical reports and research material are preserved.

At the end of 8C.5A, the next phase was 8C.5B. Rendered Mermaid layout and
native host/compatibility evidence remain unverified here. Remaining publication
requirements include verified private security-reporting route, creator/citation
metadata (8C.7), owner authorship/provenance clearance, distribution/update choices,
final documentation/snapshot/package verification and separately authorized
Phase 9 cutover/release. Complete backup/restore/cross-version guarantees are not
claimed. See the [roadmap](docs/roadmap.md).

## Preserved Phase 8C.1.2 implementation status

Phase **8C.1.2 — Public-Source Preparation, Privacy Separation and Licensing**
is implemented. Candidate version **0.8.19** adds explicit distribution notices;
algorithm **8b1.4**, vocabulary **0.2.2** and plugin identity are unchanged.

The private repository remains the sole active development project. Historical
implementation reports and the actual collection crosswalk have verified private
local copies, in addition to existing private Git history. Local native harnesses,
research/evaluation data and owner safety instructions remain available, outside
the explicit public-source inclusion map. The public vocabulary is unchanged.
The public source tree is portable and does not require an owner's database path.

Original code is MIT; original vocabulary and public documentation are CC BY 4.0.
Licenses and attribution notices are explicit production XPI members. Authorship
confirmation and possible third-party wording reuse require owner review before
publication; see [provenance](docs/provenance.md). Creator/citation metadata is
reserved for 8C.7. No public-release clearance is asserted.

The guarded native launcher requires explicit local authorization/configuration,
retains fail-closed isolation and has no ordinary-profile fallback. Active local
Codex safety instructions are preserved. Native testing was not performed in this
phase. No Zotero profile/database was read, no application launched and no live
classification or embedding evaluation run.

Verification: focused checks passed (45 passed, one existing nested-sandbox skip).
The full `npm run check` ran once: TypeScript, lint and formatting passed;
784 automated tests passed, none failed and one existing nested-sandbox test
was skipped (785 total). The current production build and a clean staged-source
build with locked dependencies succeeded and their XPIs matched byte for byte.
Explicit source snapshots were deterministically verified and scanned locally. Private preservation
manifests, the phase report and logs are under ignored local-data/source-preparation-8c12.
This path is not a publication input. [Snapshot and migration procedure](docs/public-source.md)
defines exact inclusion, deterministic verification and an independently authorized
Phase 9 cutover to one public development project. No Git history rewrite,
repository/remote/visibility change, publication, commit, push or release occurred.

Closed classification acceptance remains closed. Remaining public-release blockers:
owner provenance decisions, verified citation metadata,
final exact snapshot/package verification and separately authorized Phase 9 migration.
