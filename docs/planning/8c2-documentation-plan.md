# Phase 8C.2 — Public documentation structure and writing plan

Completed planning deliverable, 2026-12-28; current working tree version 0.8.19,
classification revision 8b1.4, vocabulary 0.2.2. This directory contains inventories
and a writing plan, **not finished public user or architecture documentation**.
No runtime changes, model requests, native tests, Zotero installation/access,
builds, screenshot capture, migration, commits, pushes or releases were performed.

## Deliverables and authority

| Deliverable                          | Planning artifact                                                                  |
| ------------------------------------ | ---------------------------------------------------------------------------------- |
| A. User-facing feature inventory     | [Implemented features and interface entry points](8c2-feature-inventory.md)        |
| B. Complete settings inventory       | [Settings, defaults, bounds, interactions and timing](8c2-settings-inventory.md)   |
| C. Architecture inventory            | [Components, source files, tests and relationships](8c2-architecture-inventory.md) |
| D. Proposed structure                | Directory/page map below                                                           |
| E. Coverage matrix                   | F01–F36 in the feature inventory; every row maps user and technical coverage       |
| F. Screenshot/diagram plan           | Workflow and visual specifications below                                           |
| G. Unresolved verification questions | Q01–Q12 below                                                                      |
| H. Writing sequence                  | Phase sequence and completion gates below                                          |

Current TypeScript/UI/manifest/build configuration is authoritative. Existing
public vocabulary/development/release/provenance pages provide context. Current
roadmap/status govern phase order. Historical/private acceptance evidence must
stay private and must not be copied into new guides. The inventories do not
convert source-inspected behavior into newly tested native compatibility.

## Proposed public documentation tree

Paths below are a plan; no empty target pages have been created. Keep task guides
substantial and combine closely related concepts. The user index introduces terms
such as inference, embeddings, controlled vocabulary and proposals in researcher
language before depending on them. Put code/internal schemas in technical pages.

```text
README.md
LICENSE
LICENSES/CC-BY-4.0.txt
LICENSING.md
THIRD-PARTY-NOTICES.md
CHANGELOG.md
CONTRIBUTING.md
SECURITY.md
CITATION.cff
STATUS.md
docs/
  index.md
  user-guide/
    getting-started.md
    connections.md
    classifying.md
    embeddings.md
    batches-history.md
    review-tags.md
    comparing-models.md
    vocabulary.md
    reports-statistics.md
    settings.md
    workflows.md
    troubleshooting.md
    privacy-security.md
    limitations.md
  architecture/
    index.md
    overview.md
    integration-storage.md
    documents-evidence.md
    vocabulary-retrieval.md
    classification.md
    embeddings-caches.md
    jobs-history.md
    tags-comparison.md
    connections-privacy.md
    reports-statistics.md
  developer-guide/
    index.md
    development-testing.md
    release-packaging.md
  assets/
    screenshots/             # later synthetic captures only
    diagrams/                # exported diagrams if needed; prefer text source
  compact-diagnostics-v1.schema.json
  dependency-licenses.json
  provenance.md
  vocabulary-changelog.md
  public-source.md
  roadmap.md
  planning/
    8c2-documentation-plan.md
    8c2-feature-inventory.md
    8c2-settings-inventory.md
    8c2-architecture-inventory.md
```

The README will state status, declared/tested compatibility, installation entry,
what is proposed vs applied, privacy boundaries, licenses and citation, then link
to `docs/index.md`. That index must reach **every public document**, including
the architecture/developer indexes, schema, notices/provenance, vocabulary
changelog, public-source procedure, roadmap/status and a clearly labeled planning
section. Users should not need to navigate historical phase reports to learn a
workflow. Root CHANGELOG/CONTRIBUTING/SECURITY/CITATION links belong in README and
the index once those files actually exist.

Root license files and component notices already exist; this phase does not
choose new licenses or clear provenance. CHANGELOG should describe user-relevant
behavior changes and upgrade implications without private evaluation history.
CONTRIBUTING should link the developer setup, tests and contribution expectations.
SECURITY should link user privacy guidance and a verified reporting route; do not
invent an email address or invite sensitive public issue attachments. CITATION is
reserved for verified creator/version/license/repository metadata in 8C.7; no
invented DOI, ORCID, author identity or release date.

### Page scope and technical cross-links

All paths in this table are proposed relative to `docs/`. Each major user guide
must end with a small “How it works” link group to the corresponding technical
page(s), not a second architecture explanation. Technical pages should reciprocate
with task-guide links. Cross-links become live when pages are written.

| User guide                       | Scope                                                                                                                      | Corresponding architecture                                                                                                  |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| user-guide/getting-started.md    | Install/upgrade, compatibility evidence, server prerequisite, first configuration/classification/review/application        | overview.md; integration-storage.md                                                                                         |
| user-guide/connections.md        | Loopback/private LAN, profiles vs active selection, models/discovery/tests, encrypted auth and server compatibility        | connections-privacy.md                                                                                                      |
| user-guide/classifying.md        | Selection, single/multiple items, metadata/PDF/EPUB/reviews, evidence sampling and dimensions/chronology/types             | documents-evidence.md; classification.md; vocabulary-retrieval.md                                                           |
| user-guide/embeddings.md         | Lexical vs semantic, separate server, standalone preparation, offline reuse, capacity/clear/rebuild                        | embeddings-caches.md; vocabulary-retrieval.md                                                                               |
| user-guide/batches-history.md    | Preflight/skip policy, Manager, progress, pause/cancel/retry/recovery, retained history and column                         | jobs-history.md; integration-storage.md                                                                                     |
| user-guide/review-tags.md        | Proposal review, bulk acceptance, add/replace/remove/clear, exclusions, snapshots, restore/undo and conflicts              | tags-comparison.md                                                                                                          |
| user-guide/comparing-models.md   | Job-specific alternative model, previous identities, limitations, inspect/merge/replace/shared-only                        | tags-comparison.md; jobs-history.md                                                                                         |
| user-guide/vocabulary.md         | Built-in dimensions, Explorer, custom JSON import/validation/activation, hierarchy/relationships and capability limits     | vocabulary-retrieval.md; classification.md                                                                                  |
| user-guide/reports-statistics.md | Local usage/performance, history/results/diagnostic exports, share-safe vs compact/full, missing metrics                   | reports-statistics.md; connections-privacy.md                                                                               |
| user-guide/settings.md           | All S01–S38 plus explicit commands/window options, exact labels/defaults/ranges, effect/timing/cache matrix                | connections-privacy.md; classification.md; embeddings-caches.md; jobs-history.md                                            |
| user-guide/workflows.md          | A–K recipes below, link to task pages instead of repeating complete instructions                                           | overview.md and each recipe's component page                                                                                |
| user-guide/troubleshooting.md    | Symptom → cause/check → recovery → report choice; FAQ integrated here                                                      | connections-privacy.md; documents-evidence.md; classification.md; embeddings-caches.md; jobs-history.md; tags-comparison.md |
| user-guide/privacy-security.md   | What is local/sent, HTTP/TLS/auth, source text/cache/history/recovery/export privacy and remote server retention           | connections-privacy.md; integration-storage.md; reports-statistics.md                                                       |
| user-guide/limitations.md        | Scholarly fallibility, sampled/missing text, unsupported inputs/endpoints, identity uncertainty and compatibility evidence | documents-evidence.md; classification.md; embeddings-caches.md                                                              |

Architecture coverage is consolidated into ten substantive topics plus index.
The component inventory specifies A01–A25 coverage within them. Developer setup,
tests and contributions fit one substantial development/testing page; release
packaging is separate because it has different artifact/provenance gates.

### Existing page disposition

| Current material                                                             | Later treatment                                                                                                                                          |
| ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `docs/plugin-development.md`                                                 | Consolidate into developer-guide/development-testing.md; retain redirect/link stub during transition or update every incoming link before removal        |
| `docs/releasing.md`                                                          | Consolidate into developer-guide/release-packaging.md; retain immutable-artifact and exact snapshot safeguards                                           |
| `docs/scholarly-vocabulary.md`, `docs/vocabulary-engine.md`                  | Incorporate user concepts in vocabulary guide and schema/algorithm details in vocabulary-retrieval architecture; preserve provenance/changelog links     |
| `docs/provenance.md`, `docs/dependency-licenses.json`, root licenses/notices | Retain as authoritative rights/attribution records; unresolved owner review remains explicit                                                             |
| `docs/public-source.md`                                                      | Retain authorized snapshot/future cutover procedure; link from release packaging and index                                                               |
| `docs/compact-diagnostics-v1.schema.json`                                    | Retain schema, link from reports architecture and developer guide                                                                                        |
| `docs/vocabulary-changelog.md`, `docs/roadmap.md`, `STATUS.md`               | Retain separate purposes; don't use phase chronology as a substitute for task documentation                                                              |
| Private historical reports and evaluation/native evidence                    | Remain private; use current implementation and synthetic examples for public writing                                                                     |
| This planning directory                                                      | Keep labeled planning; exclude from “start here” task route. Explicit inclusion map must include any planning pages linked from published status/roadmap |

## Practical workflow plan

Each recipe should state prerequisites, exact entry point, explicit actions,
expected outcome, limitation/failure path and links for the next step. No measured
performance, hardware capacity or accuracy claims should be invented.

| Scenario                                   | Planned recipe and boundaries                                                                                                                                                                                                                                                                                                | Primary feature IDs / pages                                     | Helpful visuals         |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- | ----------------------- |
| A. First installation by a historian       | Install verified XPI in declared Zotero version; configure endpoint/model; optionally test; classify synthetic item; review and apply deliberately                                                                                                                                                                           | F01–F08, F24; getting-started, connections, review-tags         | V01, V02, V04; D01      |
| B. Newly acquired publication              | Select parent/child attachment; inspect readable PDF/EPUB/metadata availability; classify; inspect dimensional/evidence notices; accept/apply                                                                                                                                                                                | F08–F14, F24; classifying                                       | V01, V04; D02           |
| C. Thousands of existing publications      | Select bounded corpus; choose new/changed/all policy; review conservative preflight; manage sequential queue; inspect failures; apply only eligible results. Explain history/cache capacity without promising throughput                                                                                                     | F19–F26, F34; batches-history, review-tags                      | V05, V06, V07; D04      |
| D. Memory-constrained local laptop         | Configure embedding model/cache; Generate embeddings before loading classification model; verify complete compatible caches; unload embedding/load classification server model using server's own UI; classify with semantic enabled. Explain partial retention/fallback and why plugin does not orchestrate model unloading | F15–F19; embeddings, workflows                                  | V03, V08; D03           |
| E. Separate private inference server       | Explicit private IP/base; exact trust; prefer encrypted transport; independent auth/embedding endpoint; test explicit connection and review what leaves computer. Public cloud endpoint is outside current policy                                                                                                            | F03–F06, F16; connections, privacy-security                     | V02, V03; D06           |
| F. Interrupted overnight job               | Reopen Manager saved job; inspect interruption/status; restore compatible vocabulary/configuration and credentials; explicitly recover or retry failed publications. Preserve completed results; source-change warnings can require new classification                                                                       | F20–F23, F34–F35; batches-history, troubleshooting              | V06; D04                |
| G. Compare different LLMs                  | Choose saved alternative without changing active profile; retain prior identity; compare compatible completed sets; distinguish agreement from correctness; preview consolidation or save without applying                                                                                                                   | F27–F28; comparing-models                                       | V09; D05                |
| H. Replace/reorganize existing tags safely | Begin small; distinguish add/replace-proven/remove-generated from broad clears; preview actual changes; select exact tags to preserve; verified recovery snapshot/typed broad confirmation; conflict-aware undo/restore                                                                                                      | F24–F26; review-tags                                            | V07, V10; D05           |
| I. Custom controlled vocabulary            | Prepare schema-compatible synthetic JSON; validate/import; inspect capability warnings in Explorer; explicitly activate; understand historical identity/cache/resume implications; restore built-in if needed                                                                                                                | F12, F29–F30; vocabulary                                        | V11; D02, D03           |
| J. Diagnose unsuccessful classification    | Read outcome/attention reason; check endpoint/auth/model/context/budget/text/semantic fallback; use explicit retry appropriately; inspect aggregate share-safe report first, keep compact/full private unless deliberately reviewed                                                                                          | F06–F07, F09, F16, F32–F35; troubleshooting, reports-statistics | V04, V06, V12; D02, D06 |
| K. Upgrade without losing stored data      | Record version/configuration; back up through normal approved Zotero/profile procedures; install same-identity supported upgrade; reopen history/vocabulary/settings; check queue compatibility. Do not promise arbitrary downgrade/schema compatibility or use reinstall as cache deletion                                  | F01, F18, F21, F23; getting-started, batches-history            | V01; D07                |

## Screenshot plan — no captures in this phase

All later captures must use synthetic titles/authors/tags and disposable test data,
generic loopback/example private-network settings, blank token inputs, no personal
paths/profile names/endpoints, no private history/evaluation rows and no desktop
notifications. Review the entire image before inclusion. Show accessible text
captions/alt text and steps in prose; screenshots are supplemental, not the only
instructions. Verify labels on the target version before capture.

| ID  | Planned capture                                                                                                               | Why it helps / destination                                                                    |
| --- | ----------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| V01 | Installation file selection and plugin enabled/version, plus selected synthetic item context menu (separate frames if needed) | Find installation/first command; getting-started                                              |
| V02 | Connections tab showing edited vs active profile, manually entered model and explicit test result                             | Prevent profile/activation/test confusion; connections                                        |
| V03 | Semantic Retrieval tab showing separate endpoint/model and complete vs missing cache status                                   | Explain optional service and offline prerequisites; embeddings                                |
| V04 | Individual review showing categories, evidence/source limitation, accepted terms and Apply Accepted Tags                      | Distinguish proposals from writes and inspect fallibility; classifying/review-tags            |
| V05 | Batch preflight with synthetic new/changed/retry counts and skip options                                                      | Make selection policy concrete; batches-history                                               |
| V06 | Manager Current Job/Queue/History and interrupted recovery state                                                              | Show progress vs attention, pause/cancel/retry and reopening; batches-history/troubleshooting |
| V07 | Completed Manager Accept All & Apply Tags, eligibility summary and confirmation preview                                       | Show exclusions and explicit bulk action; review-tags                                         |
| V08 | Cache capacity/custom limit, vector counts, status and separate clear/rebuild buttons                                         | Illustrate disk retention vs model memory and reset scope; embeddings/settings                |
| V09 | Comparison original/alternative identity, shared/different assignments and consolidation strategy                             | Explain earlier model provenance and limited comparisons; comparing-models                    |
| V10 | Tag Management preview, exact exclusions, recovery snapshot and conflict-aware undo                                           | Make broad vs owned-only changes visible; review-tags                                         |
| V11 | Explorer hierarchy/detail plus custom import capability message                                                               | Show relationships and explicit activation; vocabulary                                        |
| V12 | Statistics filters and report-export choices using synthetic aggregates                                                       | Distinguish usage/performance from accuracy, support vs private reports; reports-statistics   |

## Diagram plan

Prefer maintainable Mermaid in technical guides, with small accessible captions.
No complex diagrams are necessary for simple button instructions. These are
specifications for later writing, not a claim that diagrams are already rendered.

| ID  | Diagram specification                                                                                                                                                           | Intended pages and boundary                                                                                                                       |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| D01 | System/data-flow overview: Zotero selection → local extraction → lexical/optional semantic → LLM → saved proposal → review → explicit tag operation                             | architecture/overview; link from getting-started. Mark local vs configured server boundaries                                                      |
| D02 | Evidence/decision pipeline: attachment roles → attributable passages → dimensions/candidates → expected-ID adjudication → grounding/retry → chronology/type/hierarchy → outcome | documents-evidence, vocabulary-retrieval, classification; component details as subgraphs, not one unreadable chart                                |
| D03 | Cache/preparation sequence with hit/miss/live compatibility branches and two-stage laptop workflow                                                                              | embeddings-caches; user embeddings. Complete hit avoids embedding server, partial miss/fallback remains visible; classification still needs model |
| D04 | Queue state diagram and checkpoint/recovery sequence: queued/running/paused/interrupted/completed/completed_with_failures/cancelled                                             | jobs-history; distinguish publication status, worker state and explicit resume                                                                    |
| D05 | Proposal/review/comparison → preview → verified journal → mutation → undo/restore conflict checks                                                                               | tags-comparison; user review-tags/comparing-models. Separate proposed tags from actual library changes                                            |
| D06 | Trust/storage/export boundaries: local files + SDR token store; configured inference/embedding server; aggregate support vs private report exports                              | connections-privacy, reports-statistics; no actual endpoint/path/secret                                                                           |
| D07 | Installed plugin vs profile-local preferences/caches/history/catalog/comparisons/journals; upgrade/resume compatibility                                                         | integration-storage; getting-started upgrade section. Do not imply automatic profile-file sync                                                    |
| D08 | Developer verification: source inclusion map → clean staging → checks/build → exact package verification/immutable artifact → authorized publication                            | developer-guide/release-packaging. Distinguish deterministic packaging from source-to-binary verification and publication authorization           |

## Unresolved questions and verification ledger

These questions do not block completing this planning phase. A source-proven
answer should be written directly; only external choices or missing evidence need
owner input. No new inference/native work is authorized by listing a question.

| ID  | Question or limitation to resolve before final prose                                                                         | Existing authority / next verification                                                                                                                                                                                                               |
| --- | ---------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q01 | Which exact Zotero releases, OS/architecture combinations and server versions can be called tested?                          | Manifest declares 11.0–11.\*; public developer guide says native launcher macOS-only. Use sanitized authorized acceptance records or later separately scoped tests; do not infer all-platform testing.                                               |
| Q02 | What public download/repository/release URLs and manual/automatic upgrade policy will 1.0 use?                               | `plugin/manifest.json` update URL is deliberately disabled; `docs/public-source.md` reserves cutover. Owner decision in Phase 9; no provisional download links as live support.                                                                      |
| Q03 | Which creator identities, citation metadata, provenance clearances and private security-reporting route are approved?        | `docs/provenance.md`, `LICENSING.md`, roadmap 8C.7/Phase 9; owner review required. Never invent email/ORCID/DOI.                                                                                                                                     |
| Q04 | How should the settings reference explain default capacity vs practical capacity and memory usage?                           | Default 32 MiB differs from listed presets. Ordinary cache LRU vs bulk retainedDocumentCache refusal is established in code/tests. No RAM/throughput recommendation until evidence exists.                                                           |
| Q05 | How should “Processing time” and “Wait for each response” be described without promising a strict wall-time ceiling?         | Trace `RequestBudget`/pipeline starting-time offset, extraction and embedding bounds. Source establishes separate embedding budget; final prose should explain scope instead of saying “entire operation completes within N seconds.”                |
| Q06 | Which source/configuration changes block resume vs only suggest reclassification, and how does upgrade compatibility differ? | `resumeConflict`, `historyConfiguration`, `HistoryStatusIndex`, algorithm revision and format migrations. Document token reentry, original profile/vocabulary availability and unknown freshness; do not promise arbitrary upgrades/downgrades.      |
| Q07 | How to describe Embedded and historical Tagged status without suggesting a continuously verified result?                     | `history-column.ts` shows Embedded only when no classification takes precedence and recorded preparation matches; saved operations cannot fully observe arbitrary manual tag edits. Separate column display, cache readiness and scholarly accuracy. |
| Q08 | Which diagnostic fields are available with developer diagnostics off, after restart and in legacy jobs?                      | Inspect `compact-schema.ts`, storage sidecars and report builders per field. Current tests cover persistence/availability; do not imply full traces can be reconstructed retrospectively.                                                            |
| Q09 | How much of a custom vocabulary is portable across capability-specific chronology/structural rules?                          | `validation.ts`, `engine.ts`, `catalog.ts`, capabilities and configurable-vocabulary tests. Prepare original synthetic schema example during writing; explicitly show validation vs activation and unsupported capability notices.                   |
| Q10 | Which exact installation/confirmation steps and screenshot labels hold on the supported native UI?                           | Current source labels are inventoried; later authorized disposable-profile visual review needed. This phase captures no screenshots or installation evidence.                                                                                        |
| Q11 | Which operational FAQ answers depend on external model-server UI (load/unload, context allocation, logs, retention)?         | Plugin code establishes only API contract/trust. Later writers should verify cited vendor/version documentation if adding external setup instructions. Do not claim plugin controls server memory or logging.                                        |
| Q12 | What backup/recovery guidance can be promised for custom profile-local files and tag snapshots?                              | Storage adapters/restore guards define formats and conflicts. Verify exact scope and supported upgrade migration in later authorized acceptance; never instruct production-profile experiments or assert library sync backs up plugin files.         |

## Writing sequence and completion gates

| Phase                                       | Recommended deliverable order                                                                                                                                                                         | Completion condition                                                                                                                                                               |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 8C.3 — Comprehensive User Documentation     | User index concepts; getting started/connections/privacy; classification/review; embeddings; batches/history/recovery; comparison/vocabulary; reports/settings; workflows/troubleshooting/limitations | All F01–F35 and S01–S38 addressed, A–K recipes covered, exact labels/defaults checked, limits and privacy explicit; no unsupported test/hardware/model claims                      |
| 8C.4 — Technical Architecture Documentation | Overview/storage first, then evidence/vocabulary/retrieval/classification, embeddings, jobs/history, tag/comparison, transport/privacy/reporting; add D01–D07                                         | A01–A24 source/test maps resolved, schemas/identities/state transitions documented, user↔architecture links complete                                                              |
| 8C.5 — Developer Guide and Public README    | Development/testing, contribution policy, release packaging/D08, user-facing CHANGELOG, verified SECURITY route, root README and all indexes                                                          | A25/F36 covered; old public page consolidation checked; README/index reaches every public file; licenses/provenance linked; no empty placeholder links presented as finished pages |
| 8C.6 — Documentation Verification           | Resolve Q01–Q12 or explicitly record remaining unknowns; cross-check code/UI/defaults, links/source inclusion, synthetic examples, visual captions/accessibility and upgrade wording                  | Coverage matrix closed; authorized captures only; privacy review of actual assets; precise tested vs anticipated compatibility; no reopened classification acceptance              |
| 8C.7 — CITATION.cff                         | Confirm creator identifiers, title, version/date, repository/license; validate citation metadata                                                                                                      | No guessed DOI/ORCID; publication/cutover/DOI remain separately authorized                                                                                                         |
| Final verification / Phase 9 / Zenodo       | Exact public-source/package verification and owner rights decisions before authorized repository transition/1.0; archive and actual DOI updates later                                                 | Follow roadmap/public-source authorization gates; planning/docs do not authorize release                                                                                           |

Within 8C.3, draft task steps first, then settings lookup tables and troubleshooting
using the same source labels. Put architecture explanations in their planned
targets during 8C.4 and replace planned references only as pages exist. Keep one
coverage matrix as the review checklist instead of generating a page for each
button. Subsequent writers must recheck current software changes against this
dated baseline.

## Phase verification record

This phase used deterministic searches and targeted reads of current source/UI,
existing automated tests and public planning/development material. New artifacts
were checked for relative-link/source-reference existence, settings-control and
feature/component coverage, planning/privacy boundaries and consistency with
status/roadmap. No runtime tests or builds are needed for these documentation
changes. Prior phase test counts in STATUS remain attributed to that prior phase.

Final static checks: all 38 preferences input/select labels are covered; F01–F36, S01–S38 and A01–A25 rows are sequential and unique; all 10 planning Markdown links resolve; 172 distinct explicit implementation/test/config references exist. New planning pages and linked status/roadmap destinations are present in the explicit public-source map. The existing source-content gate passes for all seven phase files, and `git diff --check` passes. These checks neither create a source snapshot nor certify a final public release.

## Phase 8C.3A verification ledger — 2026-12-28

Completed public guides: [Getting started](../user-guide/getting-started.md),
[Model connections](../user-guide/connections.md) and
[Privacy and security](../user-guide/privacy-security.md). The
[completion matrix](8c2-feature-inventory.md#phase-8c3a-coverage-completion--2026-12-28)
records introductory coverage without closing later task/reference work.
README supplies the entry route; the complete index remains in 8C.5. Future
architecture destinations are named as planned prose, not broken live links.

Targeted current implementation references used to resolve this phase's questions:

- `src/zotero/phase4.ts`: `classify`, `classifyBatch`, retained review/application
  and saved-job paths; `src/zotero/batch-selection-window.ts` and
  `src/zotero/classification-manager.ts`: preflight/run/results/review labels.
  A single publication follows the same durable batch workflow as larger selections.
- `plugin/content/preferences.xhtml`, `src/zotero/preferences.ts`,
  `src/llm/profiles.ts`, `src/llm/probe.ts`: exact labels, edited versus active
  profiles, duplication, autosave, model-list versus synthetic inference results.
- `src/llm/settings.ts`, `src/zotero/local-transport.ts`: permitted literal
  endpoints, exact LAN trust, direct routing, redirect refusal, native TLS checks.
- `src/semantic/settings.ts`, `src/zotero/semantic-preferences.ts`,
  `src/semantic/document-cache.ts`: separate auth/test/input configuration,
  exact-text vectors, compatibility and explicit cache actions.
- `src/bootstrap.ts`, `src/zotero/batch-storage.ts`,
  `src/classification/evidence.ts`, `src/zotero/metadata.ts`,
  `src/share-safe-report.ts`: encrypted credentials versus research stores,
  captured context, persisted diagnostics and support-report projection.
- `src/classification/pipeline.ts`, `src/llm/client.ts`,
  `src/persistent-queue.ts`: separate embedding budget, classification limits and
  compatible explicit resume. No inference or embedding requests were made.

| Question | 8C.3A resolution / remaining uncertainty                                                                                                                                                                                                                                                           |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q01      | Manifest 11.0–11.\* and macOS-only native tooling distinguished from testing. Exact sanitized Zotero/OS/architecture/server-version evidence remains pending; no new native test claims.                                                                                                           |
| Q02      | Current disabled update service resolved from manifest; manual same-identity XPI upgrade documented. Public URLs and 1.0 update policy remain owner/release decisions.                                                                                                                             |
| Q03      | Still pending verified creator/citation/provenance/security route. No addresses, DOI or identity invented.                                                                                                                                                                                         |
| Q04      | Introductory capacity explanation is not hardware advice. Default/preset/exhaustive cache-capacity reference remains 8C.3B/3C; no practical RAM/throughput figures established.                                                                                                                    |
| Q05      | Resolved at introductory scope: per-response wait, classification request/time limits and separate embedding preparation budget; no strict total wall-time promise. Pipeline offsets embedding time in RequestBudget.                                                                              |
| Q06      | Source resolves persistence versus compatibility: running snapshots stay captured; resume requires compatible execution configuration/vocabulary/revision and current credentials. Arbitrary upgrade/downgrade migration guarantees remain unverified; detailed change matrix belongs in 8C.3B/3C. |
| Q07      | Column mechanics remain for 8C.3B; introductory guides avoid treating historical status as live scholarly/tag/cache verification.                                                                                                                                                                  |
| Q08      | Privacy scope resolved: compact reports remain sensitive without full capture; full traces require prior capture and may persist in sidecars. Exact legacy/restart field availability remains for reports documentation.                                                                           |
| Q09      | Detailed custom-vocabulary portability remains outside 8C.3A. No schema/capability guarantees added.                                                                                                                                                                                               |
| Q10      | Plugin steps/labels verified against current source. Official Zotero drag-XPI installation method checked; exact native host prompts and OS-specific labels await separately authorized visual verification. No screenshots/installations here.                                                    |
| Q11      | LM Studio server startup and OpenAI-compatible base checked against official docs below. No broad vendor tutorial added. Basalt is an implemented preset, not certified server-version compatibility. Actual model loading/context/log retention remain server/operator responsibilities.          |
| Q12      | Local profile files, journals and conflict-checked recovery distinguished from library sync/backup. Complete tested backup/restore procedures and cross-version guarantees remain pending; no destructive profile experiments recommended.                                                         |

Official external instructions checked 2026-12-28:
[Zotero plugin installation](https://www.zotero.org/support/plugins),
[LM Studio API server](https://lmstudio.ai/docs/developer/core/server) and
[LM Studio OpenAI compatibility](https://lmstudio.ai/docs/developer/openai-compat).
Examples are original fictional publications and generic addresses; no owner
profiles, endpoints, credentials, paths or historical evaluation text are reused.

Scope ends at 8C.3A. Next is **8C.3B — Classification, Embeddings, Batch Processing,
Classification History, and Tag Management**. Exhaustive settings remain 8C.3C;
diagrams/screenshots and full architecture/index work remain in designated phases.

8C.3A verification results: 81 relative links/anchors across the eight changed/new
Markdown pages resolve, and their destinations are included in the public-source
map. The existing `verifySourceContent` gate passes for all 222 mapped files,
including the three new guides. The focused existing public-source content-check
test passes (one selected test); no snapshot, build or runtime/plugin tests were
run. `git diff --check` passes. These checks validate documentation integration
and known content rules, not native compatibility or universal anonymization.

## Phase 8C.3B verification ledger — 2026-12-28

Completed guides: [Classification](../user-guide/classifying.md),
[Embeddings](../user-guide/embeddings.md),
[Batches and history](../user-guide/batches-history.md) and
[Review and safe tag management](../user-guide/review-tags.md).
The [completion matrix](8c2-feature-inventory.md#phase-8c3b-coverage-completion--2026-12-28)
updates task coverage. README/getting-started now reach these guides; the explicit
public-source map includes all four. No comprehensive feature re-audit was repeated.

| Topic/question                             | Targeted implementation evidence                                                                                                                                                                              | Resolution / remaining verification                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unified classification; selection/evidence | `src/selection.ts`, `src/zotero/metadata.ts`, `src/zotero/phase4.ts`, `src/document/policy.ts`, `src/document/roles.ts`, `src/classification/presentation.ts`                                                 | One or many publications use preflight/Manager. Parent resolution does not restrict extraction to the selected child. Metadata fields, inferred review/supplement roles, bounded evidence and metadata-only/partial outcomes documented without full-reading or accuracy guarantees.                                                                                                                                                                                                                                                                                                                          |
| Dimensions and scholarly meaning           | Architecture inventory A05, A10, A13–A16; feature inventory F12–F14; `src/classification/presentation.ts`                                                                                                     | All requested dimensions, publication type, chronology/date distinction and inherited relationships explained at task depth. Algorithms remain 8C.4.                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Q04: capacity and retention                | `plugin/content/preferences.xhtml`, `src/semantic/document-cache.ts`, `src/semantic/preembedding.ts`: `retainedDocumentCache`; `src/zotero/phase4.ts`: `generateEmbeddings`                                   | 32 MiB default, presets through 8 GiB, separate vocabulary cache, future-instance limit timing, ordinary LRU versus bulk write refusal resolved. Disk allowance is not model RAM; no empirical corpus size/throughput guidance exists. Full custom bounds remain settings reference.                                                                                                                                                                                                                                                                                                                          |
| Q06: queue compatibility and freshness     | `src/persistent-queue.ts`: `resumeConflict`, `retryFailures`; `src/history/batch-selection.ts`; `src/zotero/phase4.ts`: execution/recovery                                                                    | Revision, vocabulary fingerprint and execution settings gate resume; current credentials required, completed rows retained. Pending/retried sources are read again. Source freshness uses metadata/local attachment stats, not content hashing. Arbitrary cross-version migration remains unverified.                                                                                                                                                                                                                                                                                                         |
| Standalone and offline semantics           | `src/semantic/service.ts`: `prepare`; `src/semantic/document-cache.ts`: `documentVectors`; `src/semantic/preembedding.ts`; `src/zotero/phase4.ts`: `generateEmbeddings`; `src/zotero/semantic-preferences.ts` | Exact Generate/Regenerate commands, separate checkpoints and partial criteria documented. Complete compatible document plus vocabulary hits avoid embedding transport/token initialization. Partial/missing compatibility can require a live probe and fallback. A complete local hit cannot detect an unannounced server-side model swap. No automatic load/unload control claimed.                                                                                                                                                                                                                          |
| Q07: statuses                              | `src/zotero/history-column.ts`: `HistoryStatusIndex.status`; `src/classification/presentation.ts`; `src/zotero/classification-manager.ts`                                                                     | Actual column labels distinguished from internal status unions: failed/canceled work maps to attention, recorded replacement maps to Tagged. Embedded is preparation history, not a live completeness scan. Tagged is not an exhaustive manual-edit audit. Attention presentation and saved incomplete/unresolved outcomes are not identical.                                                                                                                                                                                                                                                                 |
| Bulk review/application                    | `src/zotero/bulk-review.ts`, `src/zotero/classification-manager.ts`, `src/zotero/phase4.ts`: `batchWindow`, `tagManagement`                                                                                   | Exact selected acceptance/application and Accept All & Apply Tags controls verified. Durable completion, attention/freshness/access checks, preserved explicit rejections and uncertainty, saved acceptance before confirmation, additive preview and verified recovery documented.                                                                                                                                                                                                                                                                                                                           |
| Q12: removal/undo/recovery scope           | `src/application/operations.ts`: `plan`, `undo`, `restore`, `reconcileExternal`; `src/zotero/tag-management-window.ts`; `src/zotero/managed-tags.ts`; `src/zotero/phase4.ts`: `tagManagement`                 | Generated-only actions require proven ownership, not matching vocabulary labels. Clear-selected targets parent bibliographic selections; no independent collection-clear command. Whole-library clear includes child/standalone attachments, notes and annotations, excluding deleted items/other libraries; exact library, exclusions, verified preview and typed confirmation required. Undo preserves later/ambiguous changes; portable restore adds missing recorded assignments with type/conflict guards. Complete tested backup/cross-version restoration guarantees remain pending native acceptance. |
| Q08: reports                               | `src/zotero/classification-manager.ts`, `src/zotero/phase4.ts`: export actions; settings/architecture inventory report rows                                                                                   | Export labels/scopes and sensitive compact versus share-safe/full distinctions documented. Full traces cannot be reconstructed without prior capture. Field-by-field legacy/restart availability remains 8C.3C.                                                                                                                                                                                                                                                                                                                                                                                               |
| Q10–Q11: interface/server controls         | `plugin/content/preferences.xhtml`, review/Manager/tag-management UI sources above                                                                                                                            | Plugin labels source-verified; host dialogs/native rendering still need later authorized verification. Server load/unload described generically through operator controls, without unverified vendor-specific steps or guarantees.                                                                                                                                                                                                                                                                                                                                                                            |

Q01–Q03 (exact native compatibility, public distribution and owner metadata/rights),
Q09 (custom vocabulary portability) and the outstanding portions of Q08/Q10/Q12
remain open. Source-verifiable Q04/Q06/Q07 and tag-scope/undo questions are resolved
at this phase's task-guide depth; empirical capacity and native backup evidence
are not invented. No new owner decision is required to complete this writing phase.

Verification uses existing static content rules, relative links/anchors,
implementation-reference existence and whitespace checks. It adds no source
snapshot, model request, native test, Zotero/profile access, installation, build,
screenshot, migration, commit, push or release. The public-source map is the only
non-documentation file changed for this phase's integration. Existing unrelated
working-tree changes remain intact. Planned architecture cross-links are recorded
as prose pending 8C.4, not links to nonexistent pages.

Scope stops at **8C.3B**. Next is **8C.3C — Model Comparison, Vocabulary, Reports,
Statistics, Settings Reference, Recommended Workflows, Troubleshooting and
Limitations**. Architecture, indexes/developer material, screenshots and final
publication verification remain in their designated later phases.

8C.3B static verification results: **158 relative links/anchors across 12 Markdown
pages** resolve and their local destinations are included in the public-source
map; **123 distinct explicit implementation/test/config references** checked in
those pages exist. The existing `verifySourceContent` gate passes for **all 226
mapped files**, including the four new guides. The focused existing public-source
content-check test passes (one selected test). `git diff --check` passes. No source
snapshot or runtime/plugin test suite was run. These checks validate integration
and known content rules, not native behavior or universal anonymization.

## Phase 8C.3C verification ledger — 2026-12-28

Completed: [Comparing models](../user-guide/comparing-models.md),
[Vocabulary](../user-guide/vocabulary.md),
[Reports and statistics](../user-guide/reports-statistics.md),
[Settings](../user-guide/settings.md), [Workflows](../user-guide/workflows.md),
[Troubleshooting](../user-guide/troubleshooting.md) and
[Limitations](../user-guide/limitations.md). Together with 8C.3A/B, all **14** planned
user-guide pages are complete. The [completion matrix](8c2-feature-inventory.md#phase-8c3c-coverage-completion--2026-12-28)
records F01–F35, the F36 user boundary, S01–S38, explicit actions/window controls
and A–K recipes. The original inventory was used without repeating a repository
inventory, security audit or classification evaluation.

| Question | Source resolution and genuinely outstanding work                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q01      | Declared 11.0–11.\* and macOS-only native tooling remain separate from tested compatibility. A sanitized exact Zotero/OS/architecture/server-version matrix still needs authorized evidence/native verification; no new tested claims.                                                                                                                                                                                                                                                                                                                                                                               |
| Q02      | Current manifest disables automatic updates; compatible manual XPI replacement documented. Public URLs and 1.0 distribution/update policy remain owner/release decisions.                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Q03      | Creator/citation metadata, provenance clearance and verified private security-reporting route remain owner decisions (8C.7/Phase 9); no invented contact/DOI/ORCID.                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Q04      | Resolved from settings inventory, semantic settings, cache management/document storage and preembedding retention: 32 MiB default, presets 256 MiB–8 GiB, custom integer 1–8,589,934,591 MiB; practical capacity is hardware-dependent. Future-instance capture, no immediate limit-change eviction, ordinary LRU versus bulk retention refusal documented. No empirical corpus/RAM/throughput advice claimed.                                                                                                                                                                                                       |
| Q05      | Resolved from `src/llm/client.ts` RequestBudget, pipeline and settings ranges: per-request timeout, classification requests/time, output/context and separate embedding budget. Extraction/storage/preparation prevent a strict whole-operation wall-clock promise. No need for native timing measurements to state this boundary.                                                                                                                                                                                                                                                                                   |
| Q06      | Source-verifiable behavior resolved by `src/persistent-queue.ts` resumeConflict, history freshness and phase4 execution: original vocabulary fingerprint, algorithm revision, inference profile/public settings/auth/trust, embedding settings and admission configuration checked; credentials reacquired. Capture/extraction choices alone do not block batch resume. Exact-text vector compatibility, configuration freshness and recovery are distinct. Arbitrary cross-version migration/downgrade compatibility still needs release/native evidence.                                                           |
| Q07      | Source resolved in 8C.3B, reinforced here: Embedded is recorded preparation and historical Tagged is not a continuous audit of manually edited tags. Statistics distinguishes current labels, saved proposals and proven ownership.                                                                                                                                                                                                                                                                                                                                                                                  |
| Q08      | Resolved from `src/compact-report.ts`, `src/classification/compact-diagnostics.ts`, `src/zotero/batch-storage.ts` saveCompact/saveQueue/compactDiagnostics/diagnostics: current compact projections persist separately even with full capture off; successful storage permits restart retrieval. Legacy/unprocessed/missing/malformed/mismatched data is unavailable, not zero. Ordinary history can supply some request/time/cache measures, not missing candidate decisions. Full traces require retained prior capture/sidecars and cannot be reconstructed. No guarantee that every historical field exists.     |
| Q09      | Resolved from `src/vocabulary/types.ts`, `validation.ts`, `engine.ts`, `catalog.ts`: custom schema 1.1.0, known dimensions, relationships/date constraints, capability-specific calendar and structural support. Original minimal JSON passes parser and engine with expected absent-calendar/structural notices. Structural matching uses unique same-dimension definition/scope meaning against reference, not familiar IDs alone. Removing an import hides selection, switches an active import to built-in, and retains historical source resolution; not secure deletion. Validation is not scholarly approval. |
| Q10      | Exact plugin labels checked against current preferences/Manager/comparison/statistics/Explorer source. Host installation prompts and native rendering/accessibility still need later separately authorized verification/screenshots.                                                                                                                                                                                                                                                                                                                                                                                 |
| Q11      | Recipes use only generic server/operator loading, context, logs and retention responsibilities; no new vendor-specific/version-specific instructions or unsupported benchmarks added. External server behavior remains outside the plugin's control and must be checked with the operator/vendor when needed.                                                                                                                                                                                                                                                                                                        |
| Q12      | Implementation boundaries resolved from tag operations/storage and prior 8C.3B evidence: snapshots/journals are limited, conflict-aware recovery; sync is not proof of profile-file backup. Compatible same-identity persistence is distinguished from portability. Complete native backup/restore and cross-version certification remain pending authorized evidence; no destructive recovery experiments.                                                                                                                                                                                                          |

### Targeted source verification and integration

Comparison strategies/labels/eligibility/assigned overlap versus accepted consolidation
were checked in `src/comparison/model.ts`, `selection.ts`, `service.ts`,
`src/zotero/comparison-panel.ts`, `classification-manager.ts` and `phase4.ts`.
Missing results are not empty sets; significant filtering is a unique-term/limitation
rule, not a statistical test. Active exact vocabulary, accepted sources, closure,
rejections, source state and operation preview govern consolidation.

Statistics labels/defaults/scope/export and comparison-summary independence were
checked in `src/statistics/types.ts`, `model.ts`, `export.ts`,
`src/zotero/statistics-window.ts` and `statistics-source.ts`. No operational measure
is described as precision, recall or ground-truth accuracy. Settings tables were
reconciled to all 38 inventory rows, current `plugin/content/preferences.xhtml`,
`src/llm/profiles.ts`, `settings.ts`, `src/semantic/settings.ts`, admission defaults
and existing source evidence. No internal preference knobs are offered to users.

The JSON code block in the vocabulary guide was extracted directly and passed to
existing `parseVocabulary(json, true)` and `VocabularyEngine` with the built-in
reference. Result: one valid original subject term, calendarMapping false,
namedPeriods false, no structural mappings and expected capability notices.
No plugin modification or network/model request was involved.

Earlier user-guide deferred settings references now link to the finished reference;
prior pages also link to relevant advanced guides. New guides link to each other,
existing licensing/provenance and detailed task pages. All seven new pages are in
the explicit public-source inclusion map. Examples use original fictional text and
contain no private vocabulary-development or evaluation reports.

### Architecture handoff — Phase 8C.4

The original page-scope table remains the authoritative cross-link map. Add live
“How it works” links and reciprocal task links only when target pages exist:

| Completed user guide  | Planned architecture destinations (relative to docs/architecture)                                                           |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| comparing-models.md   | tags-comparison.md; jobs-history.md                                                                                         |
| vocabulary.md         | vocabulary-retrieval.md; classification.md                                                                                  |
| reports-statistics.md | reports-statistics.md; connections-privacy.md                                                                               |
| settings.md           | connections-privacy.md; classification.md; embeddings-caches.md; jobs-history.md                                            |
| workflows.md          | overview.md and each recipe's components from the original scope table                                                      |
| troubleshooting.md    | connections-privacy.md; documents-evidence.md; classification.md; embeddings-caches.md; jobs-history.md; tags-comparison.md |
| limitations.md        | documents-evidence.md; classification.md; embeddings-caches.md                                                              |

Next: **8C.4A — Technical Architecture: Document Ingestion, Vocabulary, Retrieval
and Classification**. This phase stops at user documentation. Final index/README
redesign, developer material and screenshots remain in their assigned phases.
No native tests, Zotero/profile access, inference/embedding requests, installation,
build, migration, commit, push or release were performed. Prior working-tree work
is preserved. Source/content checks are not native or universal privacy certification.

8C.3C final verification: **310 relative links/anchors across 19 Markdown pages**
resolve and their local destinations are included in the public-source map. All
**38 inventoried setting labels** occur in the completed reference; all **14**
planned guides are present and mapped. The settings inventory also points to the
finished reference. The original synthetic JSON passes custom parser/engine
validation with the expected capability notices. Existing `verifySourceContent`
passes for **all 233 mapped files**, and the focused existing content-check test
passes (**1 selected test**). `git diff --check` passes. No snapshot, build or
runtime/plugin suite was run. These results establish documentation integration
and known content-rule compliance, not native behavior or universal anonymization.

## Phase 8C.4A verification ledger — 2026-12-28

Completed [overview](../architecture/overview.md),
[documents/evidence](../architecture/documents-evidence.md),
[vocabulary/retrieval](../architecture/vocabulary-retrieval.md),
[classification](../architecture/classification.md) and
[embeddings/caches](../architecture/embeddings-caches.md). The
[architecture completion matrix](8c2-architecture-inventory.md#phase-8c4a-coverage-completion--2026-12-28)
maps A01/A03–A17 at the assigned depth, including explicit 8C.4B boundaries.
This phase used the existing inventories and targeted source/test inspection;
there was no new comprehensive inventory, security audit or classification study.

| Question / component                                    | Source-verifiable resolution in the new pages                                                                                                                                                                                                                                                                                                                   | Evidence boundary                                                                                                                                                                                                                                                               |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A03–A05: ingestion and representativeness               | `resolveSelection`, `publicationMetadata`, `DocumentExtraction`, `inferSourceRole`, `passageSource`, `makePassages`, `selectPassages` establish parent identity, all direct supported attachments, sequential extraction, attribution, metadata-only behavior, per-file scope and packet budgets.                                                               | Complete extraction differs from evidence supplied to inference. Role/heading filters are heuristic; secondary descriptions share corroboration identity. Existing PDF/selection/evidence/multi-attachment tests linked.                                                        |
| A06–A09 / Q09: vocabulary and admission                 | Schema 1.1.0, retained content identity and custom capability checks documented from parser/engine/catalog. Exact lexical postings/phrase formula and pipeline max-score boosts distinguished from cosine scoring and reciprocal-rank fusion. Protected lexical admissions union independent qualified semantic additions, followed by bounded adaptive rounds. | No generic BM25/translation/mean-document-vector algorithm claimed. Full vocabulary vector scoring does not guarantee recall; excluded and admitted-but-unoffered differ. Custom schemas cannot add arbitrary new dimensions; structural capabilities need reference meaning.   |
| A10–A13 / Q05: adjudication contracts and budgets       | Flat required schemas, expected-ID coverage, complete-object truncation recovery, preserved positives, context fitting, candidate deferral, two-offer recovery and bounded recovery allowance checked in pipeline/adjudication/responses/client. Citation sufficiency and method/discipline/genre/identity checks described.                                    | Valid JSON, a score and literal provenance do not prove scholarly accuracy. Model decisions and validation remain separate. Embedding time is offset from classification budget; there is no strict whole-job wall-clock promise.                                               |
| A14: calendar scope                                     | Parser/mapper/fallback code and released JSON checked for BCE/CE, no year zero, principal-frame constraints, eligible dates, continuity, 50-year fine-scope threshold, approximate buffer, supported principal bins and conservative fallbacks.                                                                                                                 | Released CE 00–99 bins (first 1–99) differ from conventional century wording. There are 71 century and 23 decade closed bins plus one open bin. Named-period extents constrain, but cannot manufacture, independently dated scope.                                              |
| A15–A16 / Q07: forms, inheritance and completion        | Parent item-type rules, corroborated structure, tentative role limits, interpretive genre and `implies` closure checked against publication-types/classification/reducer. Coverage/completion and processingPresentation described separately.                                                                                                                  | Broader alone does not authorize propagation. Attached review genre does not describe the parent. Completed/notices/unresolved/incomplete and Needs Attention differ; none certifies accuracy or applied tags.                                                                  |
| A08/A17 / Q04–Q06: vectors, offline reuse and retention | Exact input/configuration keys, vector normalization, anchor comparisons, mutually compatible complete cache hit, live miss checks, additive vocabulary extension, ordinary LRU, native sidecar and retained bulk wrapper documented from semantic/cache/native/preembedding code.                                                                              | A preparation marker is not a vector audit. Source shortcuts use metadata/stats, not file-content hashing. Complete offline hits cannot detect unseen model swaps. Disk capacity does not establish RAM/VRAM or corpus throughput. Full storage/migration details remain 8C.4B. |

Historical problem statements are limited to failure classes visible in current
source comments and regression fixtures (missing fields, incidental dates,
reviewer attribution, fragment peaks, incompatible vectors). No private acceptance
material or undocumented developer intentions were reconstructed. Fictional
publication examples are original; source and test links target public-mapped
files and use named symbols rather than line numbers. Potential improvements
are labeled as future possibilities, not implemented features or commitments.

### Integration and verification results

Five Mermaid sources implement D01, a split D02 (evidence, admission and decision
stages) and D03 (complete hit, missing vectors, live verification and fallback).
Their simple flowchart syntax, node/edge references, labels and subgraph balance
were structurally checked and manually reviewed alongside accompanying prose.
A Mermaid renderer is not installed; rendered layout/host support is not claimed
and remains a presentation check for 8C.6. Markdown is parsed/formatted with the
existing Prettier installation. No screenshots or exported diagram assets were made.

Eight user guides replace deferred links with live technical links: getting-started,
classifying, embeddings, vocabulary, settings, workflows, troubleshooting and
limitations. Technical pages reciprocate with those guides and relevant existing
history/review/privacy guides. README receives only a small availability/link
update, not its planned 8C.5 redesign. The explicit public-source map adds exactly
these five architecture pages; no snapshot or repository migration was generated.

Existing focused pure/mocked regressions passed: **206 tests, 206 passed, zero
failures or skips**, across vocabulary/custom capability, additive retrieval,
adjudication/essential evidence, relevance/multi-source, dedicated/final chronology,
publication/bibliographic forms, attention and document/offline/cache-management
suites. These were existing automated tests, not live classification experiments,
native tests or a new corpus evaluation. The existing public-source content-rule
gate passes for **all 238 mapped files**. Relative-link/inclusion checks and
whitespace checks are recorded below after final integration.

Q04/Q05/Q06/Q07/Q09 are resolved at this architecture scope without inventing
empirical capacity or cross-version guarantees. Q01 (exact native compatibility),
Q02 (public distribution/update choices), Q03 (creator/citation/provenance/security
route), native/rendering parts of Q10 and complete backup/restore/cross-version
parts of Q12 remain open. Prior Q08 report behavior is unchanged; detailed report
architecture is 8C.4B. External server behavior in Q11 remains operator/vendor
responsibility. Future storage/queues/tag operations/connections/privacy/reporting
pages are the next phase, not omissions in the five assigned algorithm pages.

No plugin/source/test functionality, settings, vocabulary or classification
revision changed. No live inference/embedding requests, Zotero/profile access,
native testing, installation, plugin build, screenshots, commits, pushes, releases
or migration occurred. Existing unrelated working-tree changes are preserved.
Stop after 8C.4A; next is **8C.4B — Application Architecture, Storage, Queues,
Tag Operations, Connections, Privacy, Reporting and Statistics**.

Final integration checks: **516 relative links/anchors across 26 Markdown pages**
resolve; their **111 distinct local targets** are explicitly public-mapped. All
five architecture pages pass the installed Markdown parser/formatter check. Five
flowchart sources pass the limited structural checker and manual syntax/readability
review; no rendered layout was verified. The focused existing public-source
content-rule regression also passes (**one test**). `git diff --check` passes.
The 206 algorithm/cache regressions plus this one content-rule test are distinct
from the all-file content scan; none launches Zotero or makes model requests.

## Phase 8C.4B verification ledger — 2026-12-28

Completed [integration/storage](../architecture/integration-storage.md),
[jobs/history](../architecture/jobs-history.md),
[tags/comparison](../architecture/tags-comparison.md),
[connections/privacy](../architecture/connections-privacy.md),
[reports/statistics](../architecture/reports-statistics.md) and the
[architecture index](../architecture/index.md). All **ten topic pages and the
index** are complete for 0.8.19. The
[component completion matrix](8c2-architecture-inventory.md#phase-8c4b-coverage-completion--2026-12-28)
closes A01–A24 alongside 8C.4A; A25 remains 8C.5. Existing feature/settings/architecture
inventories were used without repeating the repository-wide inventory, security
audit or classification evaluation.

| Question / component           | Source-verifiable resolution                                                                                                                                                                                                                                                                                                | Remaining boundary                                                                                                                                                                                                                         |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A01–A02 / Q12: host/storage    | `bootstrap.startup/shutdown`, plugin registration, adapters and runtime profile/resource resolution checked. Catalog, preferences/SDR, vector/LRU, history/queue/results, diagnostic companions, comparisons, journals/ownership and preparation preferences documented with schema/retention/write boundaries.             | No owner paths or private configuration; Zotero library sync is not custom profile-file sync. Full native backup/restore and arbitrary cross-version certification remain open.                                                            |
| A18 / Q06: job states/recovery | `BatchQueue.execute`, `queueSnapshot`, `resumeConflict`, `retryFailures`, `loadPublications/recover` and controller execution/resume checked. Diagram uses actual state names, terminal/failure rules, explicit retry and load reconciliation. Sequence preserves completed result and requeues only unfinished work.       | Startup reconciliation does not restart inference; incompatible revision/vocabulary/settings or missing credentials can block resume. Corrupt manifest differs from a corrupt isolated publication checkpoint.                             |
| A19 / Q07: freshness/status    | `assessFreshness`, source snapshots, history summary and `HistoryStatusIndex.status` checked. Metadata/stat identity, configuration/revision, vector readiness and application truth are distinct.                                                                                                                          | No attachment-content hashing or exhaustive live audit of Embedded/Tagged. Source-change priority and actual emitted labels differ from a declared union of possible statuses.                                                             |
| A20 / Q12: tags/recovery       | Review/bulk rules, `TagManager.plan/execute/recover/undo/restore`, native API adapter/journal, individual durable bridge and confirmation UI checked. Owned removals, broad-clear scope, exact exclusions, typed library phrase, verified snapshots, per-item checkpoints, crash ambiguity and subsequent edits documented. | Per-item native transaction plus local journal is not whole-library atomicity. Undo needs operation/provenance proof; portable restore adds missing saved tags in the original library, preserves conflicts and does not confer ownership. |
| A21: comparison                | Identity, alternative selection, `compareRow`, `consolidate`, service previews and source pins checked. Assigned-set agreement differs from accepted-source consolidation. Missing/failed/incompatible pairs remain qualified, not empty replacements.                                                                      | Alias/revision observations do not identify hidden model weights. Agreement does not measure scholarly correctness; no new evaluation.                                                                                                     |
| A22 / Q06: credentials         | Profiles/semantic settings, preferences autosave, endpoint parser, bootstrap SDR and `sessionCredentials` checked. Durable removal precedes settings writes; failed rollback never revives tokens; startup reconciles orphaned/invalid bindings. Active snapshots and persisted recovery state differ.                      | Captured active tokens can outlive Forget; server revocation is external. Resume requires current bound credentials; complete embedding cache hits retain lazy authorization. No promise all plugin data is encrypted.                     |
| A23 / Q08: trust/privacy       | Direct native transport restrictions, certificate/redirect behavior and `shareSafeDiagnosticReport` inspected. Support report builds a new aggregate allowlist with exact public-model choices and typed bounded values, excluding arbitrary free text/keys and publication rows.                                           | Endpoint authorization does not encrypt HTTP or control server retention. Private compact/full reports differ from minimized support projection; no universal anonymization.                                                               |
| A24 / Q08: reports/statistics  | Compact schema/capture/decoder, alternating companion slots, report generators, bootstrap chunk writer and statistics source/model/export checked. Three types differ in purpose/content/storage/audience. Current tags, saved proposals, proven ownership, activity, coverage and performance are separate.                | Old/missing/mismatched detail is unavailable, never reconstructed by inference. Streaming is generator-specific; output can be incomplete after interruption. Operational metrics are not precision/recall.                                |

### Integration and verification

Five new Mermaid sources implement D04 (state and sequence), D05 (authorized tag
flow), D06 (service/report trust boundaries) and D07 (storage authorities), making
ten diagrams across the ten topics. The state diagram distinguishes saved-state
reconciliation from explicit execution; text explains direct final-result recovery
and terminal headers that reopen after checkpoint damage. Mermaid source checks
and manual comparison with the state unions/transition code are documentation
checks. A renderer is not installed; rendered layout/native host support remains
unverified for the later presentation verification phase.

Deferred architecture references in ten user guides and in the overview/cache
pages now link to completed pages. The index links all ten topics, corresponding
tasks, schema, existing vocabulary/development/release material and traceability.
README only updates availability and the architecture-index link; its redesign
remains 8C.5. The public-source inclusion map adds exactly the six new files.
No snapshot/migration or software build was generated.

Focused existing regression suites: **327 tests passed, zero failures or skips**,
covering plugin/selection, connections/preferences/autosave, queues/history/preflight,
Manager/unified/unattended work, review/application/tag operations/UI, model
comparison, remediated credential/support projection, compact diagnostics and
statistics. These use pure/mocked hosts or temporary synthetic storage; they are
not new native tests, live inference, renewed audit or reopened software acceptance.
Final relative-link/inclusion, content-rule, formatting and diagram-source results
are recorded below after integration.

Q04–Q09 source-verifiable questions are resolved at the assigned architecture depth;
Q12 implementation semantics are resolved with the native portability boundary
retained. Q01 exact native compatibility, Q02 public distribution/update choices,
Q03 creator/citation/provenance/security route, native/visual Q10 and complete
backup/restore/cross-version Q12 remain open. External server Q11 behavior stays
with the operator/vendor. No remaining source-verifiable question is deferred
merely to request owner confirmation; unresolved items need different evidence or
an owner/release decision.

No plugin functionality/refactoring, model/embedding requests, Zotero/profile
access, native testing, installation, build, screenshot, renewed security audit,
repository migration, commit, push or release occurred. Existing unrelated work
is preserved. Stop here; next is **8C.5 — Public README, Developer Documentation,
Screenshots and Documentation Navigation**, including A25 infrastructure depth.

Final 8C.4B integration verification: **775 relative links/anchors across 32
Markdown pages** resolve, including anchors and source/test destinations; all
**173 distinct local targets** are mapped public inputs. All **244 mapped files**
pass existing `verifySourceContent` rules, and the selected existing content-rule
regression passes (**1 test**). Manual review of the new pages found no actual
owner-specific paths/endpoints, credentials, personal configuration, private
historical evaluation data or raw audit evidence. This is the established public
content boundary check, not a new security audit or universal privacy proof.
All **11 architecture files** exist (ten topics plus index), and A01–A24 are mapped
in the completion matrix. Ten diagram sources pass limited grammar/structural
checks (eight flowcharts, one state diagram, one sequence diagram); state names
match `JobState`, participant/node references resolve and subgraphs balance.
Transition/recovery semantics were manually compared with worker/loader code.
No Mermaid renderer was exercised. Existing Prettier formatting and
`git diff --check` pass. No new tests or runtime changes were introduced.

## Phase 8C.5A verification ledger — 2026-12-29

Completed the public README, central documentation index, three developer guides,
CONTRIBUTING, SECURITY and upcoming-1.0 CHANGELOG. Added the
[8C.5B capture checklist](8c5b-screenshot-checklist.md); no screenshots exist yet.
The feature and architecture completion matrices close F36/A25, while the 14 user
guides and ten architecture topics retain their source-verified descriptions.
No comprehensive repository inventory, security audit or classification evaluation
was repeated.

Targeted inspection covered package/lockfile/manifest versions and scripts,
`build.mjs`, `verify-xpi.mjs`, `retain-xpi.mjs`, `public-source.mjs`,
`zotero-test.mjs`, its generic policy and existing pure/mocked test organization.
The developer workflow needs no owner library or machine-specific configuration;
optional native work is explicitly authorized and guarded. Production/development
builds, exact members, immutable retention and future publication are distinguished.
The ordinary future release process is separate from the one-time Phase 9 cutover.
Neither process was performed.

Legacy development/release URLs are retained as concise navigation pages. Unique
vocabulary normalization/scoring/inheritance details, rendered term reference,
changelog, provenance and notices are preserved; stale future-architecture wording
is resolved. All task/architecture pages now link to the documentation hub.
The hub separates planning from task routes and indexes rights, schema, dependency
inventory and supporting policy/configuration references. The inclusion map adds
exactly eight documentation files; no source or plugin functionality changes.

README diagram source presents evidence selection, candidate retrieval, model
adjudication, validation, human review and explicit application as distinct stages.
No compatibility matrix, hardware threshold, model ranking, public download URL,
release date, DOI, ORCID, endorsement or creator identity was invented. Public 1.0
remains upcoming. Citations await 8C.7 verified metadata; current academic guidance
asks users to record exact software/vocabulary versions and methods.

Q02 distribution/update choices and Q03 verified security route, creator/citation
and provenance remain owner/publication requirements. SECURITY states the missing
private reporting route directly and prohibits sensitive public fallback.
Q01 native compatibility, visual/native Q10 and full backup/restore/cross-version
Q12 remain different evidence needs. Report/privacy guidance and external server
responsibilities retain their earlier limits. These are not deferred source
questions that require an owner answer to finish 8C.5A.

Only documentation and its explicit inclusion map changed in this phase. No
plugin build, native testing/installation, Zotero/profile access, inference or
embedding request, capture, fabricated screenshot, private report deletion,
migration/visibility change, Zenodo publication, commit, push or release occurred.
Stop after 8C.5A; next is **8C.5B — Screenshots and Visual Presentation**.

Final integration results: **983 relative links/anchors across 50 distinct
Markdown source files** resolve to **193 distinct mapped local targets**. Graph
traversal from README reaches **all 51 mapped Markdown destinations** (the generic
safety policy supplies both AGENTS.md and its template path), including all 14 user
guides, ten architecture topics/index, developer pages, policies and planning.
Required schema, license texts, notices, dependency inventory and vocabulary
references are reachable. The existing public-content rules pass for **all 252
mapped files**; their focused existing content-rule regression passes (**1 test,
zero failures/skips**). No snapshot was generated. New documents were manually
reviewed for actual owner paths, saved endpoints/configuration, private source
text, secrets and unsupported identity/publication claims; this is a limited
content-boundary check, not a renewed security audit or privacy proof.

**Eleven Mermaid sources** (nine flowcharts, one state diagram and one sequence
diagram) pass the reused limited grammar/structural checker, including node and
participant references, balanced subgraphs and job-state names. The new README
flowchart was manually compared with the comprehensive architecture. No Mermaid
renderer was exercised; layout/host rendering remains a later presentation check.
Package, lockfile and manifest metadata agree on **0.8.19**; manifest compatibility
is **11.0–11.x**. Named source/test links resolve within the inclusion map;
documented commands were checked against package scripts and targeted source,
not executed as builds/native operations. Edited Markdown/configuration passes
locked local Prettier and `git diff --check`. Existing unrelated changes remain
untouched; no new runtime tests or functionality were introduced.

## Phase 8C.5B verification ledger — 2026-12-29

[Eight approved native screenshots and inventory](../assets/screenshots/README.md)
now illustrate the README and five user guides. Individual pixel review and PNG
metadata inspection passed. Assets are explicitly mapped; private captures and
harnesses remain excluded. [Visual review](8c5b-visual-review.md) records Mermaid
source corrections, deferred interfaces, verification limits and the post-capture
native isolation incident. Native safety closure remains pending; there is no
unconditional phase-completion claim. Next phase is 8C.6; stop here.

## Phase 8C.6 verification ledger — 2026-12-29

The [final verification report](8c6-documentation-verification.md) supersedes earlier
writing-stage deferrals. F01–F36, S01–S38, A01–A25 and workflows A–K are covered;
completed pages remain the task authority, not this historical writing plan.
Corrections concern the extraction-policy label/actual routing, vocabulary-vector
reuse, recovery Mermaid syntax and stale phase wording. No runtime behavior changed.

| Question | Final classification and disposition                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Q01      | **Native verification requirement.** Declared 11.0–11.x differs from tested compatibility. Screenshot provenance establishes installed 0.8.18/Zotero 11.0/macOS 27.3.1 presentation only, not candidate/server certification. Exact public matrix needs separately scoped evidence; no stronger claim is made.                                                                                                                                                                             |
| Q02      | **Owner decision / release-dependent information.** Actual repository/download/release/update destinations and policy await Phase 9. Current automatic update endpoint is deliberately disabled; no invented links.                                                                                                                                                                                                                                                                        |
| Q03      | **Owner decision / publication blockers.** Verified creator/citation metadata belongs to 8C.7; provenance clearance and a verified private security-reporting route remain required. DOI is release/archive-dependent, not a guessed placeholder.                                                                                                                                                                                                                                          |
| Q04      | **Resolved; known capacity limitation disclosed.** 32 MiB default versus larger presets, theoretical custom maximum, future-instance capacity capture, ordinary LRU and retained bulk-write refusal are distinguished. No hardware/throughput recommendation.                                                                                                                                                                                                                              |
| Q05      | **Resolved from source.** Individual request waits and classification attempts/deadline are bounded; embedding preparation has a separate budget and elapsed-time offset. Extraction/storage and other overhead prevent a strict end-to-end ceiling.                                                                                                                                                                                                                                       |
| Q06      | **Resolved at implementation depth; native upgrade claims limited.** `resumeConflict` compares revision, exact vocabulary and execution identities/settings; extraction-policy and diagnostics changes alone do not block resume. Current secrets are required as needed; completed rows remain. Arbitrary upgrades/downgrades are not certified.                                                                                                                                          |
| Q07      | **Resolved; known observation limit disclosed.** Embedded is recorded preparation without a higher-priority classification; Tagged is known application state, not a continuous audit of manual changes or every cache vector.                                                                                                                                                                                                                                                             |
| Q08      | **Resolved; known availability limit disclosed.** Current compact capture is independent of optional full traces. Valid matching companions are needed after restart; absent/legacy/pruned detail is unavailable. Full traces cannot be reconstructed later. Share-safe output is an aggregate allowlist, not universal anonymization.                                                                                                                                                     |
| Q09      | **Resolved; capability limits disclosed.** Validation/import and explicit activation differ. Known dimensions, chronology/structural capabilities, exact vocabulary identity and cache/resume consequences are documented; custom JSON is not an arbitrary algorithm extension.                                                                                                                                                                                                            |
| Q10      | **Documentation correction / native verification requirement / optional improvement.** S37's label mismatch and sequence-diagram syntax corrected in prose/source. Eight approved frames rechecked against current controls; capture deferrals and exact host installation prompts remain unverified. The prior native-session incident/postflight remains an open safety gate, not closed by image approval. More screenshots and host-rendered Mermaid layout are optional improvements. |
| Q11      | **Resolved boundary; external behavior remains operator-dependent.** Official server/API pages still resolve. Plugin does not orchestrate model memory or enforce server logs/retention. No new vendor/version/hardware tutorial or recommendation was added.                                                                                                                                                                                                                              |
| Q12      | **Known limitation / native verification requirement.** Local stores, compatible migrations, per-item journal/transaction boundaries and conflict-aware restore are documented. Library sync is not a backup of custom profile files. Complete backup/restore and arbitrary cross-version guarantees need separate evidence.                                                                                                                                                               |

Separate potential software usability issue: S37 still offers “Ask during
single-publication classification” although unified classification and standalone
preparation pass unattended extraction options even for one publication. The
settings/reference/troubleshooting/architecture now state actual behavior. No
plugin/UI fix is included; this disclosed mismatch does not block documentation.

Documentation content is ready subject to the listed owner/citation/release gates;
there is no unconditional publication or native-safety clearance. No software
suite, build, inference, native access/testing/capture, historical Git/XPI audit,
snapshot, migration, commit, push, release or deposit occurred. Next is 8C.7.

Final deterministic results: **263 mapped files** pass existing public-content
rules and exist; **1,035 relative links/anchors** resolve across **54 mapped
Markdown destinations**, all reachable from README (53 distinct Markdown inputs,
because the generic safety template supplies two destinations). All 36 feature,
38 setting and 25 architecture IDs are present; all planned task destinations
exist. All 38 setting labels match current preferences XHTML and the settings
reference. A–K headings are present. **Ten image embeds / eight approved PNGs**
have alt text; PNGs contain only IHDR/IDAT/IEND chunks. **Eleven Mermaid blocks**
parse with temporary Mermaid 11.12.2/jsdom tooling outside the project. Nineteen
external Markdown destinations returned pages; no future public/DOI destination
was invented. Edited Markdown/map formatting and `git diff --check` pass.
