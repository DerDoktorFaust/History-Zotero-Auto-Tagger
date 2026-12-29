# Development roadmap

## Phase 9C complete — original version 1.0 roadmap complete

Completed **2026-12-29**: published Zenodo metadata and all **266** archived
source files verified, concept DOI identified, README badge and academic
citation integrated, CFF updated and the future archival workflow documented.

- Version 1.0.0: [10.5281/zenodo.25764298](https://doi.org/10.5281/zenodo.25764298).
- All versions: [10.5281/zenodo.25764297](https://doi.org/10.5281/zenodo.25764297).
- [Archive and metadata verification](planning/zenodo-metadata.md), including
  the existing record's stale pre-DOI note, absent keywords and MIT-only
  structured license alongside the correct component description/notices.
- [How to Cite](../README.md#how-to-cite) and
  [future GitHub–Zenodo archival workflow](developer-guide/zenodo-archiving.md).

The **original version 1.0 development roadmap is complete**. Existing software
limitations and historical test acceptance limits remain documented; completion
does not claim additional native certification, Software Heritage completion or
correction of the external record's metadata limitations. No rebuild, new
release, tag/asset replacement or private historical archive access is part of
this documentation/citation phase. See [STATUS](../STATUS.md) for validation.

Earlier checkpoints below preserve their original states and are superseded
by this Phase 9C closeout for current publication and DOI status.

## Preserved Phase 9B.2 closeout — v1.0.0 published 2026-12-29

[Version 1.0.0](https://github.com/DerDoktorFaust/History-Zotero-Auto-Tagger/releases/tag/v1.0.0)
is published from verified source commit
`084da88a32a4f9dac9b8369c1056df63dc938a89`. Only repository **1516847322** is
public. Archive **1508005140** remains private with its 26 refs, 25 releases and
25 assets unchanged. Private vulnerability reporting is enabled and verified;
SECURITY.md contains the actual reporting instructions.

The approved production XPI remains **317,119 bytes**, SHA-256
`1d11c8a8c6489e290859a1820f3d9fa64b4858d9f6b6fb850e5ff7c742948437`.
Anonymous XPI/checksum downloads match approved bytes; all **266** public tagged
source files match the verified source manifest. Citation date **2026-12-29**
matches the actual release date. Complete source/history, exact package/content,
metadata and documentation checks pass. The prior 54 focused tests and clean
reproducible build evidence are retained. See [STATUS](../STATUS.md) for the
full outcome and verification limits.

Next: **9C — Zenodo Archiving and DOI Assignment**, under separate authorization.
Zenodo integration has not begun. Algorithm, vocabulary and compatible saved
classifications/embeddings are unchanged; version 1.0 installation/upgrades remain
manual. The published tag and assets are retained without replacement.

The earlier checkpoint below is historical and its pending publication gates are
superseded by this completed release.

## Phase 9B.2 — prepared; owner publication approval pending

Version **1.0.0** metadata, repository links, manual installation/upgrade policy,
security-reporting instructions and [prepared release notes](releases/1.0.0.md)
are ready for the pre-publication checkpoint. The new repository is verified as
**1516847322**, private; archive **1508005140** remains private with its 26 refs,
25 releases and 25 assets. Algorithm **8b1.4**, vocabulary **0.2.2**, plugin ID,
application source, compatible saved work/caches and production protections remain
unchanged. See the current [STATUS](../STATUS.md) for evidence and limitations.

The exact source map now contains **266 files**, adding only the prepared release
notes. Source/history/security checks, approved-image/license consistency,
citation-schema validation, typecheck, lint, formatting and **54 focused tests**
pass. The reproducible 12-member production XPI is **317,119 bytes**, SHA-256
`1d11c8a8c6489e290859a1820f3d9fa64b4858d9f6b6fb850e5ff7c742948437`.
Only version metadata and corrected licensing attribution differ from 9A.2.
No Zotero launch, production-profile access or live model request occurred.

**Stop for explicit owner authorization before any push, visibility change or
release publication.** After approval: finalize the actual citation publication
date/status, reverify affected source, publish only the independent repository,
enable and verify GitHub private vulnerability reporting, finalize SECURITY.md,
verify remote source/tag/download integrity and reconfirm archive preservation.
The private-reporting route is selected but not operationally verified while
the repository remains private. No automatic update service is introduced.

Next phase: **9C — Zenodo Archiving and DOI Assignment**, after authorized release.

## Phase 9B.1 complete — 2026-12-29

The independent sanitized development workspace passes focused build, packaging,
safety and documentation checks. Original source/history/releases/private data are
preserved; **98** local-only research/tool/configuration copies are checksum verified
and excluded before staging. Fresh Git history uses only the **265-file** inclusion
map and the owner-approved public commit identity. See [STATUS](../STATUS.md).

Owner-approved Option A is complete: the original private repository is now
`DerDoktorFaust/History-Zotero-Auto-Tagger-Archive`, retaining ID **1508005140**,
all **26 refs**, **25 releases** and **25 assets**. The independent private
`DerDoktorFaust/History-Zotero-Auto-Tagger` repository has distinct ID **1516847322**
and sanitized history only. The original workspace's remote explicitly targets the
archive, with ordinary pushes blocked locally. The archive remains private unless
the owner explicitly authorizes otherwise. The new workspace is the sole development
workspace; no synchronization is required. The owner accepted a timestamp-only Git
fetch-bookkeeping refresh during preservation checks; source/history/private data
remain unchanged. Public visibility and version 1.0 remain Phase 9B.2 work.

The Phase 9A roadmap and historical verification records below remain preserved.

| Phase              | Status                                           | Scope                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------ | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1–7                | Implemented                                      | Vocabulary, extraction, classification/review, safe tag application, caches, saved history, queues, management and model comparison                                                                                                                                                                                                                                                                                       |
| 8A–8B              | Complete with recorded acceptance limits         | Readiness, unattended extraction and workflow corrections                                                                                                                                                                                                                                                                                                                                                                 |
| 8C.1               | Complete; private evidence                       | Security/publication audit                                                                                                                                                                                                                                                                                                                                                                                                |
| 8C.1.1             | Complete                                         | Technical security remediation, credential lifecycle, diagnostics and package gates                                                                                                                                                                                                                                                                                                                                       |
| 8C.1.2             | Implemented; owner approval closed               | Public-source separation, portable test configuration, component licenses and explicit snapshot procedure; vocabulary licensing/provenance approval recorded in Phase 9A closeout                                                                                                                                                                                                                                         |
| 8C.2               | Complete                                         | [Documentation structure and comprehensive feature/settings/architecture inventory](planning/8c2-documentation-plan.md); coverage matrix, workflows, visuals and verification questions                                                                                                                                                                                                                                   |
| 8C.3               | Complete                                         | Comprehensive User Documentation, divided into scoped writing phases below                                                                                                                                                                                                                                                                                                                                                |
| 8C.3A              | Complete                                         | [Getting started](user-guide/getting-started.md), [model connections](user-guide/connections.md), [privacy and security](user-guide/privacy-security.md); introductory coverage and verification ledger updated                                                                                                                                                                                                           |
| 8C.3B              | Complete                                         | [Classification](user-guide/classifying.md), [embeddings](user-guide/embeddings.md), [batches and history](user-guide/batches-history.md), [review and safe tag management](user-guide/review-tags.md); coverage and verification records updated                                                                                                                                                                         |
| 8C.3C              | Complete                                         | [Comparison](user-guide/comparing-models.md), [vocabulary](user-guide/vocabulary.md), [reports/statistics](user-guide/reports-statistics.md), [settings](user-guide/settings.md), [workflows](user-guide/workflows.md), [troubleshooting](user-guide/troubleshooting.md), [limitations](user-guide/limitations.md); all 14 user pages, S01–S38 and A–K covered                                                            |
| 8C.4               | Complete                                         | Technical Architecture Documentation: component explanations, source/test references and diagrams                                                                                                                                                                                                                                                                                                                         |
| 8C.4A              | Complete                                         | [Overview](architecture/overview.md), [documents/evidence](architecture/documents-evidence.md), [vocabulary/retrieval](architecture/vocabulary-retrieval.md), [classification](architecture/classification.md) and [embeddings/caches](architecture/embeddings-caches.md); five diagrams, source/test references, reciprocal guides and coverage/verification records                                                     |
| 8C.4B              | Complete                                         | [Integration/storage](architecture/integration-storage.md), [jobs/history](architecture/jobs-history.md), [tags/comparison](architecture/tags-comparison.md), [connections/privacy](architecture/connections-privacy.md), [reports/statistics](architecture/reports-statistics.md) and [architecture index](architecture/index.md); all ten topics, A01–A24, diagrams, reciprocal links and verification records complete |
| 8C.5               | Implemented; owner incident acceptance recorded  | Public README, developer guide, contribution/security/changelog material, screenshots and complete documentation navigation; A25 infrastructure coverage                                                                                                                                                                                                                                                                  |
| 8C.5A              | Complete                                         | [Public README](../README.md), [documentation hub](index.md), [developer guides](developer-guide/index.md), contribution/security/changelog policies, A25 coverage and [screenshot checklist](planning/8c5b-screenshot-checklist.md); no captures or publication                                                                                                                                                          |
| 8C.5B              | Implemented; owner incident acceptance recorded  | [Eight native screenshots and inventory](assets/screenshots/README.md), README/five-guide integration, Mermaid source review and [capture deferrals/session limits](planning/8c5b-visual-review.md)                                                                                                                                                                                                                       |
| 8C.6               | Complete                                         | [Final documentation verification](planning/8c6-documentation-verification.md): F01–F36, S01–S38, A01–A25, workflows A–K, navigation, approved images, Mermaid parsing and public-content checks; corrections and remaining gates recorded                                                                                                                                                                                |
| 8C.7 | Complete | Creator identity, CFF and release-specific DOI/date verified; see Phase 9C |
| 9A                 | Complete; ready for Phase 9B                     | Owner vocabulary/licensing approval and incident acceptance recorded; security channel selected, with configuration and release gates assigned to Phase 9B                                                                                                                                                                                                                                                                |
| 9A.1               | Complete                                         | Final sanitized snapshot, focused security/source checks, navigation, citation/license consistency and migration-plan verification; see results below                                                                                                                                                                                                                                                                     |
| 9A.2               | Complete; owner closeout recorded                | Clean-source build, 784 tests (782 pass/two skips), exact/reproducible candidate XPI and guarded 0.8.18 to 0.8.19 native upgrade; evidence and limits preserved                                                                                                                                                                                                                                                           |
| 9B                 | Complete; v1.0.0 published                       | v1.0.0 source/tag, public downloads, citation date, private reporting and archive preservation verified                                                                                                                                                                                                                                                          |
| Final verification | Complete for v1.0.0                       | Final metadata, exact public snapshot, package notices, clean build and checksums                                                                                                                                                                                                                                                                                                                                         |
| 9                  | Complete; independent public source and v1.0.0    | Independent public repository/history, sole development workspace and version 1.0 release                                                                                                                                                                                                                                                                                                                                 |
| 9C — Zenodo / DOI | Complete | Archive contents/metadata verified; both DOIs, citation integration and future workflow documented; external metadata limitations recorded |

## Phase 9A owner closeout — 2026-12-29

**Phase 9A complete — ready for Phase 9B.** The owner approves the existing
vocabulary licensing policy and confirms the reported provenance concerns do not
prevent public distribution, closing the outstanding owner-approval requirement.
Existing attribution/provenance records are preserved; they identify no specific
offending term or established third-party rights issue needing separate resolution.
No further vocabulary audit is requested.

The owner accepts the 8C.5B incident closeout for release purposes, acknowledging
the inadvertent production-profile launch and immediate cessation of activity when
Codex recognized the incorrect profile, with the subsequent successful guarded
9A.2 native verification taken into account. Preserve the factual incident record
and all production-profile protections. Historical non-modification is not
independently proven beyond the available evidence. No further native investigation
is requested.

GitHub private vulnerability reporting is the approved intended security route.
**Phase 9B must configure and verify it and update SECURITY.md before publication**;
it is not yet enabled or verified. Final 1.0.0 metadata, actual repository/download
URLs, approved update policy, citation release date and final source/package
verification also belong to Phase 9B. Zenodo/DOI integration remains subsequent
separately authorized work. No other substantive publication blocker is identified
in the existing records; optional visual improvements and bounded compatibility
claims remain separate.

These decisions supersede earlier pending-owner/incident gates and readiness
verdicts below. Technical evidence and provenance/incident records remain intact.
The migration plan still requires preservation of the private repository/releases,
research/testing data, production protections, plugin identity/compatible state and
one active public development workspace without ongoing synchronization. This
closeout updates STATUS/roadmap only: no tests, rebuild, Zotero access, audit,
native investigation, security configuration or repository migration occurred.
Phase 9B has not been initiated.

## Preserved Phase 9A.2 verification — 2026-12-29

The verdict and gates below describe the pre-closeout state and are superseded
by the owner decisions above; technical results and their limits remain unchanged.

**Verdict: Not ready for release.** Clean-source technical verification passes;
publication clearance and final release metadata remain open. Used the verified
9A.1 snapshot unchanged in isolated staging with independently installed locked
dependencies. No private Git, owner configuration, credentials/research or existing
private build outputs were needed. All manifested source digests remain unchanged.

- Typecheck, lint and formatting pass. Full portable suite ran **once: 784 total,
  782 passed, zero failed, two skipped**: private-Git ignore assertions without
  `.git`, and nested macOS sandbox enforcement blocked by the outer sandbox.
- Current **0.8.19 candidate**, **317,095 bytes**, passes existing exact-member/
  security verification; all **12 members**, manifest/identity, vocabulary and
  license notices agree. Existing packaging tests confirm identical rebuild bytes.
  SHA-256: `55bb1e149b826cfb5f2ab5c96842bc11b2f2aa934a8e4eff4ff280a01305f596`.
  No historical XPI was overwritten or immutable official 1.0 artifact reserved.
- Guarded **AutoTaggerTest 0.8.18 → 0.8.19** installation/startup succeeds with
  unchanged identity. Preferences registration/resource access and installed
  Manager/history/results callbacks pass in native offscreen DOM. **15 saved jobs**,
  queue records, active vocabulary, both embedding caches and **five tag operations**
  remain readable. All **311 managed files**, non-secret settings and opaque
  encrypted credential representation are preserved; no harness credential
  decryption, inference or bibliographic tag mutation occurred.
- Helper/scan settings cleaned up/restored; normal test-process exit, unchanged
  registry/default selection and final no-active-Zotero preflight pass. No GUI
  bundle resolution or production-profile access. Prior 8C.5B incident still
  requires separate safety acceptance; this does not certify historical production
  state. Native visible-window/filepicker layout remains untested. Graphics
  subprocess warnings did not prevent completed smoke checks/clean shutdown.

**Phase 9B remains blocked for execution:** owner rights/vocabulary provenance
clearance, a verified private security-reporting route and prior-incident safety
acceptance remain outstanding. Final 1.0.0 version/citation metadata, actual public
repository/download URLs, approved update policy and actual release date must be
set and exact final source/package checks repeated after those edits. Creator
identity is verified; Zenodo/DOI remains subsequent separately authorized work.
Optional screenshots/rendered diagrams and disclosed S37 usability limits are
distinct from these publication blockers. This development-candidate upgrade does
not certify every future upgrade/downgrade or cross-version restore.

Existing `public-source.md` Phase 9 transition steps serve the planned Phase 9B:
independent public history from explicit source; preserve original private history/
releases, research/testing data and local safety/configuration; preserve plugin
identity/storage compatibility and production protection; verify backups/restoration;
establish one active public workspace and archive the private repository, with no
ongoing synchronization. No repository initialized, transition executed or backup
execution claimed. Detailed results are in STATUS.md; build/native evidence is
retained privately. No renewed audits/evaluation, live inference, feature work,
remote/visibility change, workspace move, commit/push, publication or Zenodo
integration occurred. **Stop after 9A.2.**

## Preserved Phase 9A.1 verification — 2026-12-29

**Complete with recorded publication blockers.** The actual temporary sanitized
snapshot passes existing exact-source/content verification: **265 mapped files**
plus manifest. All application source, portable tests, vocabulary, build inputs,
documentation, eight approved images, licenses/notices and citation files are
included; private history/configuration, research/diagnostics, caches and local
native artifacts are excluded. **42 focused existing security/source tests pass**;
the build-triggering retained-XPI and private-Git ignore tests were excluded.
The existing documentation validator resolves **1,048 relative links/anchors**
across **55 reachable Markdown destinations**. CFF 1.2.0 schema/creator/version
checks and all **124 dependency license inventory rows** agree. Detailed results
are in STATUS.md; temporary manifests/logs remain separate from publication inputs.

**Phase 9A.2 is not cleared for cutover/publication.** Existing provenance/rights
clearance, verified private security-reporting route and 8C.5B native safety
closure remain open in their records; no new technical snapshot blocker was found.
Creator identity is verified, superseding historical pending-identity ledger text.
Q01/Q06/Q12 compatibility/restore limits and the disclosed S37 issue remain;
additional images/rendered diagram layout remain optional.

Release-dependent work: consistent 1.0.0 package/lockfile/manifest/citation metadata;
actual public repository/source/download links and approved update policy;
verified reporting instructions; actual citation release date/repository fields;
final exact source/package/build/checksum and authorized upgrade verification.
Reconcile development-era README, changelog, security, licensing/provenance and
status language. Zenodo/DOI integration follows publication separately; no guessed
URL, release date or DOI is introduced.

The existing transition plan preserves private history/releases, plugin identity
and storage/upgrade contracts, local configurations/harnesses and production-profile
protection. Verified local backups/restoration and guarded native preflight remain
cutover requirements. The public repository becomes the sole active development
repository; the private one becomes an archive, without an ongoing mirror/export
workflow. This phase verifies the plan, not an executed migration or native upgrade.

No full suite, build/install, Zotero access, evaluation/inference, historical audit,
release recreation, repository/remote/visibility change, workspace migration,
publication, commit/push or Zenodo integration occurred. **Stop after 9A.1.**

Classification acceptance work remains closed. Algorithm revision 8b1.4 and
vocabulary 0.2.2 remain unchanged. Public source is an explicit snapshot of the
current private project, not its history. Private reports/evidence and original
releases remain preserved. See [status](../STATUS.md) and [migration plan](public-source.md).
No repository transition, publication, commit, push or release is authorized here.

Documentation content verification is complete. Owner-verified creator metadata
is recorded in [CITATION.cff](../CITATION.cff) and the
[Zenodo plan](planning/zenodo-metadata.md). Owner provenance/licensing approval and
release-purpose incident acceptance are closed as recorded above. GitHub private
vulnerability reporting configuration/verification, public repository/download/update
choices, release-specific citation metadata, final exact source/package verification
and separately authorized cutover belong to Phase 9B. Stronger tested-compatibility
or full cross-version restore claims still require separate evidence. Deferred
screenshots and host-rendered diagram layout are optional improvements.
