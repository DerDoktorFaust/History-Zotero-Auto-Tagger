# Phase 8C.6 — Final public documentation verification

[Documentation](../index.md) · [Verification ledger](8c2-documentation-plan.md#phase-8c6-verification-ledger--2026-12-29)

Completed 2026-12-29 for development candidate **0.8.19**, classification revision
**8b1.4**, vocabulary **0.2.2**. Documentation content is ready for publication
subject to citation, owner clearance and release gates below. This is not public
release approval or closure of the 8C.5B native-session incident.

## Coverage and accuracy

| Area         | Result                                                                                                                                                                                                                                                                                                                                                               |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| User guides  | F01–F36 covered by the existing feature matrix, 14 task/reference guides and developer guides for F36. Each planned task destination exists and is included. No missing major implemented workflow found.                                                                                                                                                            |
| Settings     | S01–S38 labels all present in the settings reference. Defaults/bounds checked against preferences XHTML, profile/semantic defaults, numeric ranges, admission limits, cache capacity and history preferences. Autosave, independent tokens, running snapshots, resume compatibility and cache effects agree with the implementation after corrections below.         |
| Architecture | A01–A25 covered by ten architecture topics plus developer/release guides. Targeted source inspection confirmed consequential contracts; existing inventories were reused rather than regenerated.                                                                                                                                                                    |
| Workflows    | All eleven A–K recipes present, with prerequisites, entry points, actions, outcomes and limitations. README, getting-started, settings, task guides and troubleshooting agree on unified classification, offline embedding reuse, explicit recovery, status limits, bulk application, broad clears, undo, comparison, vocabulary activation and compatible upgrades. |

Targeted implementation evidence: `Phase4Controller.classify`, `options`,
`generateEmbeddings` and `executeBatch`; `resumeConflict`; `acceptValidProposals`
and the Manager bulk-application callback; profile/semantic settings and credential
reconciliation; `RequestBudget` and the pipeline's embedding-time offset;
`retainedDocumentCache` and exact cache identities. The existing architecture
inventory/source references anchor ingestion, lexical/semantic ranking, admission,
structured adjudication/repair, grounding, chronology/forms, tag journals,
comparison, report projection and build/release descriptions. Diagrams/pseudocode
preserve those boundaries; no algorithm or acceptance phase was reopened.

Defaults remain starting values, not hardware recommendations: 32 MiB document
cache, 8,192 context tokens, 1,400 output tokens, 90-second response wait,
5 classification requests and 240 seconds of classification processing. Output
must be at most half configured context. Embedding requests have their own bounds;
no end-to-end deadline, throughput, RAM requirement or accuracy guarantee is added.

## Corrections made

- Fixed invalid semicolon separators in three recovery sequence-diagram messages.
  All **eleven Mermaid blocks parse with Mermaid 11.12.2** using temporary tools
  outside the project; no project dependency changed. Parsing does not establish
  GitHub-rendered layout, which remains an optional presentation check.
- Corrected S37 and troubleshooting: the current **Ask during single-publication
  classification** label does not describe the unified command's behavior. Even
  one publication and standalone embedding preparation use unattended extraction.
  Interactive EPUB diagnostics can use the large-file confirmation policy. The
  architecture and inventory now disclose this consistently.
- Clarified vocabulary-cache effects: activation rechecks compatibility; unchanged
  term inputs can reuse compatible vectors. Relationship-only changes can alter
  classification identity without requiring new term embeddings.
- Updated stale inventory/current-status wording and phase navigation. Earlier
  phase ledgers remain historical evidence, not current unresolved writing tasks.

**Separate potential software issue:** S37's interface label is misleading under
unified single/batch routing (`src/zotero/phase4.ts`, `src/document/policy.ts`,
`plugin/content/preferences.xhtml`). Documentation now states actual behavior;
no UI or plugin behavior was changed. This is a disclosed usability limitation,
not an inference/classification defect or a documentation publication blocker.

## Navigation, images and privacy

Deterministic checks use the exact public-source map, not workspace enumeration:
all mapped inputs exist; Markdown relative files, anchors, source/schema/license
references and image links resolve; graph traversal from README reaches every
mapped Markdown destination. All eight approved PNGs are explicitly included;
no raw capture, private fixture, original benchmark or private audit evidence is
added. Final counts are recorded in the ledger.

All **eight images** were reopened individually. Labels/content match the
implemented Manager, review, comparison and Explorer surfaces and inventory.
Fictional author/titles, fixture metrics and public vocabulary are readable;
no visible credential, private endpoint/path, actual library structure or unrelated
window was found. Ten embeds have meaningful alt text and accurate captions.
PNG inspection finds only IHDR/IDAT/IEND chunks, with no text/EXIF metadata.
Images show installed **0.8.18**, not native testing of candidate 0.8.19. Synthetic
coverage/metrics and read-only review do not certify model quality or mutation.
Existing capture deferrals are nonessential; no additional capture was made.

All **19 distinct external Markdown destinations** returned pages through web
retrieval, including [Zotero installation](https://www.zotero.org/support/plugins),
[LM Studio server](https://lmstudio.ai/docs/developer/core/server) and
[API documentation](https://lmstudio.ai/docs/developer/openai-compat), license,
provenance and authority references. This checks navigation, not third-party
rights clearance or vendor/version certification. Public repository, release/XPI,
update-service and DOI destinations remain unassigned; no placeholder links or
invented destinations were added. CITATION.cff is reserved for 8C.7, not a live link.

Existing `verifySourceContent` rules pass for every mapped file. Targeted review
of documentation/images found no actual private paths/endpoints, credentials,
private records, extracted research, original benchmark reports or audit payloads.
Public planning records retain sanitized verification summaries. Pattern checks
are limited; image review and source-rights clearance are separate. Guides correctly
distinguish local extraction from remote text requests, HTTP from HTTPS, encrypted
credentials from ordinary profile data, sensitive compact/full reports from the
aggregate share-safe projection, and transport protection from server retention.

## Remaining decisions and publication gates

| Classification                                        | Outstanding item and consequence                                                                                                                                                                      |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Owner decision — publication blocker                  | Confirm authorship/provenance rights and a verified private security-reporting route. Existing license texts alone do not close these decisions.                                                      |
| Owner decision / citation phase — publication blocker | Verify creator/attribution metadata in 8C.7 before formal citation metadata; no guessed identity, ORCID or DOI.                                                                                       |
| Release-dependent information — release gate          | Choose actual public repository, downloads and update policy; final exact source/XPI verification and authorized cutover/release belong to Phase 9A/9. DOI updates follow an assigned archive record. |
| Native verification requirement — open safety gate    | 8C.5B shutdown/postflight and isolation incident remain unresolved. This phase neither investigates nor clears them. Resolve before unconditional native-safety/release acceptance.                   |
| Native verification requirement / known limitation    | Exact tested compatibility matrix and complete cross-version backup/restore are not certified. Publish only the bounded existing claims; any stronger claim needs separate evidence.                  |
| Known limitation requiring disclosure                 | S37 label mismatch, cache eviction/offline identity limits, historical status limits, conflict-aware recovery and operator-controlled model loading/logging remain explicit.                          |
| Nonessential future improvement                       | Additional deferred screenshots and host-rendered Mermaid layout review. Prose and parsed diagram sources remain complete without these; they do not block documentation content readiness.           |

No software tests, plugin build, benchmark, live inference/embedding request,
Zotero/profile access, native test/installation, source snapshot, Git-history/XPI
audit, commit, push, release, migration, visibility change or Zenodo deposit was
performed. Existing unrelated working-tree changes are preserved.

Stop after 8C.6. Next: **8C.7 — Citation Metadata and Academic Attribution**.
