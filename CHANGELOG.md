# Changelog

User-visible functionality and upgrade considerations. Version **1.0.0** was
published on **2026-12-29**; historical development artifacts are not promised as
public downloads.

## 1.2.2 — Development

- Accept LM Studio Bearer tokens containing colons in classification and embedding connections.

## 1.2.1 — 2027-01-01

- Keep Zotero responsive during long classification jobs by yielding during
  PDF text processing, evidence preparation, candidate ranking, and diagnostics.
  The Classification Manager reports preparation and ranking progress while jobs run.
- Reuse parsed embedding caches and passage indexes, score repeated lexical
  queries once, and write checkpoints with less JSON copying. Evidence coverage,
  candidate limits, tagging rules, and batch recovery are preserved.

## 1.2.0 — 2027-01-01

- Better recognize geographic names in cited research evidence, including
  the Ruhr. Add historical geography for Tanganyika, the Congo Free State
  and Belgian Congo.
- Recover independently supported decades and centuries when exact dates or
  continuous coverage remain uncertain. Mark works with no substantive
  historical timeframe as not applicable.
- New classifications use revision 8b1.13 and built-in vocabulary 0.2.7.
  Existing classifications can be reviewed and selectively rerun.

## 1.1.5 — 2026-12-31

- Resolve explicit title ranges such as “1945 to the present” against the
  Zotero publication year. Retain verified starting coverage when the endpoint
  is unresolved.

## 1.1.4 — 2026-12-31

- Derive verified calendar tags from unambiguous date and period expressions
  in publication titles. Preserve additional coverage established by contents
  and independently corroborated decades.
- Add a terminal workflow for preparing, verifying and publishing releases,
  plus a separate command to synchronize the Zenodo version DOI after archival.

## 1.1.3 — Development

- Track the Zotero attachment keys used by classifications and embedding
  preparations. Reading, annotating, renaming, syncing and changing unused
  supplements no longer invalidate the recorded source.
- Detect removed or replaced sources and newly available full text for
  metadata-only results. Recover older source keys when saved records identify
  them and retain history with uncertain source identity.

## 1.1.1 — 2026-12-31

- Enable Zotero's native plugin update checks for verified GitHub Releases.
  Install 1.1.1 manually to start receiving compatible updates.
- Same-identity upgrades preserve settings, classification history, vocabulary,
  compatible embeddings and accepted tags.

## 1.1.0 — 2026-12-31

- New classifications use the dedicated chronology request automatically across
  existing connections. Saved results remain available with their original tags.
- Compact Diagnostics exports report success or failure and write complete reports
  before replacing the destination file.
- Calendar classification separates descriptive historical subjects from dated
  scope, recognizes more authorial scope and Unicode decimal numerals, and retains
  independently verified centuries when details remain uncertain. Review and
  compact diagnostics identify partially verified chronology.
- Classification revision 8b1.6 retains the existing vocabulary and 50-year
  inclusive granularity policy. Existing history and tags can be reviewed
  as before, and publications can be reclassified selectively. Including
  configuration changes in batch selection can surface earlier classifications
  for review under the new revision.

## 1.0.0 — 2026-12-29

The public release assembles functionality present in development version
**0.8.19**, classification revision **8b1.4**, with vocabulary **0.2.2**:

- Controlled multidimensional historical classification, including chronology,
  publication forms, scholarly evidence checks and explicit vocabulary inheritance.
- Built-in vocabulary and validated custom vocabulary import/activation, with
  Explorer browsing, definitions and relationship information.
- Lexical retrieval plus optional semantic retrieval, standalone embedding
  preparation and compatible vocabulary/document vector caches.
- Local and explicitly trusted private-network classification/embedding services,
  saved connections, explicit tests and protected saved credentials.
- Bibliographic metadata and multiple locally available PDF/EPUB attachments,
  role-aware source attribution and visible evidence/coverage limitations.
- Persistent batch selection, Classification Manager, checkpoints, explicit
  interruption recovery, retained history and result review.
- Explicit tag application, generated-tag replacement/removal, guarded broad
  operations, recovery records and conflict-aware undo/restore.
- Saved model comparisons and previewed consolidation, classification statistics,
  minimized share-safe support reports and separate private diagnostic exports.
- Public user, architecture and developer documentation, component license notices
  and explicit source/package inclusion safeguards. Eight reviewed screenshots
  and documentation content verification are complete, with recorded acceptance limits.

### Upgrade considerations

Install only a trusted compatible XPI with the same plugin identity. Back up both
library and relevant profile data; Zotero library sync does not cover all plugin
files. Settings, retained vocabularies, history, caches, queues and operation
records live outside the XPI, but arbitrary upgrade/downgrade compatibility is not
certified. Interrupted jobs may require their original configuration/revisions
and available credentials before explicit resume. Model, vocabulary or source
changes can require new vectors or classification; old proposals are not silently
rewritten. Existing Zotero tags are not automatically replaced by installation.
Automatic update distribution remains unconfigured. See
[upgrade instructions](docs/user-guide/getting-started.md#upgrade-and-preserve-your-work)
and [limitations](docs/user-guide/limitations.md).

Package, lockfile, manifest and citation metadata agree on **1.0.0**.
The established repository is
[History-Zotero-Auto-Tagger](https://github.com/DerDoktorFaust/History-Zotero-Auto-Tagger);
see the [release notes](docs/releases/1.0.0.md). Installation and upgrades
remain manual. This milestone preserves the plugin identity, classification
revision, vocabulary and compatible classifications/embedding caches.

Published on **2026-12-29** after explicit owner authorization; citation metadata
uses that actual publication date. GitHub private vulnerability reporting is
enabled and verified. Public XPI/checksum downloads match the approved bytes.
No DOI is assigned.

## 0.8.19 — Development prerelease

- Security remediation since 0.8.14, including credential lifecycle, minimized
  support diagnostics and explicit production package verification.
- Component licensing and notices included in the XPI; deterministic source
  snapshots and portable guarded test configuration.
- Reorganized user, architecture and developer documentation, eight reviewed
  screenshots, and owner-verified Christopher Thomas Goodwin citation metadata.
- Classification revision remains **8b1.4** and vocabulary remains **0.2.2**.

This prerelease is for the existing private repository. Public 1.0, repository
transition and Zenodo publication remain future work. The recorded 8C.5B native
safety closure, owner provenance review and other public-release gates remain open.

The preceding development entry preserves its historical prerelease state.
Phase 9A owner closeout supersedes its pending provenance/incident gates.
