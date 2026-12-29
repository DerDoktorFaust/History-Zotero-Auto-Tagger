# Tag operations and model comparison architecture

[All documentation](../index.md)

This page describes the 0.8.19 boundary between saved interpretation and authorized
library modification. Task guides are [Review and safe tag management](../user-guide/review-tags.md)
and [Comparing models](../user-guide/comparing-models.md). Read
[jobs/history](jobs-history.md) for source/configuration freshness and
[integration/storage](integration-storage.md) for persistence formats.

## Proposals, review and provenance

A classification proposal is a retained result, not a set of already-applied
Zotero tags. It contains controlled term IDs, direct/uncertain/inherited states,
evidence and validation provenance, vocabulary identity and coverage. History adds
library/key, job, source, algorithm and observed/configured model identities.
Labels alone cannot establish which proposal, vocabulary or model produced an
assignment. [Classification](classification.md) describes proposal construction.

[ClassificationReview](../../src/review/state.ts) keeps explicit accepted/rejected
decisions separate from model judgments and derives accepted assignments under
vocabulary constraints. Review restores saved decisions and handles implication
relationships; an inherited term is not a new independent model assessment.
[review-window](../../src/zotero/review-window.ts) exposes deliberate acceptance
and application. Saving review state or exporting/copying labels does not itself
authorize mutation.

[acceptValidProposals](../../src/zotero/bulk-review.ts) requires metadata and a
proposal, no significant attention reason and no outdated history. It restores
rejections/acceptances and accepts pending direct rows that do not require review.
It does not override rejections or automatically accept uncertain rows. The
[controller](../../src/zotero/phase4.ts) adds eligibility/current-state checks and
connects **Accept All & Apply Tags** to review persistence and a tag-operation
preview. The user confirms the concrete mutation separately. A completed job can
therefore contain proposals that remain unapplied or ineligible for bulk action.

```mermaid
flowchart TD
  P[Saved classification proposals and provenance] --> R[Review and explicit acceptance]
  P --> C[Compare retained model results]
  C --> S[Select strategy over compatible accepted source terms]
  S --> D[Save derived proposal and accepted review with source references]
  R --> O[Plan tag operation and durable recovery snapshot]
  D --> O
  O --> V[Preview additions, removals, preservation and conflicts]
  V --> U[Explicit confirmation; typed library-clear confirmation when required]
  U --> M[Native per-item transaction and verified tag mutation]
  M --> J[Checkpoint result and ownership in journal]
  J --> H[Application history]
  M -->|Interruption or conflict| I[Preserved intent and completed item records]
  I --> V
  H --> B[Preview conflict-aware undo or snapshot restoration]
  B --> V
```

The recovery loop requires explicit action and a verified resumable operation;
it is not automatic destructive continuation at startup.

## Ownership and operation planning

[TagManager](../../src/application/operations.ts) owns multi-item planning,
execution and recovery. [NativeManagedTags](../../src/zotero/managed-tags.ts)
adapts Zotero item/tag methods, editability, stable identity, notifications and
transactions. The individual review application adapter
[ZoteroTagStore](../../src/zotero/tag-store.ts) and
[TagApplication](../../src/application/service.ts) enforce native snapshots and
accepted-review boundaries as well. The journal does not mutate database tables
directly; authorized tag writes go through Zotero APIs. Snapshot verification can
read native state to detect unrelated changes.

Generated ownership is recorded for additions proven to have been made by the
plugin. Existing matching labels are preserved without being adopted as newly
owned tags. Ownership includes exact tag/type, term/vocabulary identity,
classification and operation references and state stamps. Losing or invalidating
ownership evidence must not convert a manually created vocabulary-looking tag
into a removable generated tag.

| Mode               | Planned behavior                                                                                                                                                                                                         |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `add`              | Add missing accepted tags; preserve existing tags and their types.                                                                                                                                                       |
| `replace`          | Remove obsolete tags with valid plugin ownership, then add missing accepted tags. Comparison replacement can scope removal to source classification IDs. It is not a global vocabulary-label replacement.                |
| `remove_generated` | Remove proven owned assignments in scope, preserving unproven/manual tags.                                                                                                                                               |
| `clear_selected`   | Broadly remove tags on selected parent bibliographic publications, including manual tags, except exact exclusions.                                                                                                       |
| `clear_library`    | Broadly remove tags throughout the explicitly chosen writable library, including child/standalone attachments, notes and annotations; deleted items and other libraries are outside scope. Exact exclusions still apply. |
| `undo`             | Plan the safe inverse of a specific recorded operation against current state.                                                                                                                                            |
| `restore`          | Add missing assignments from a validated portable snapshot in the original library, preserving current tags and type conflicts.                                                                                          |

Planning snapshots the before-state, accepted targets, owned assignments,
add/remove/retained sets and conflicts. Exact exclusions are string matches, not
patterns or a general protected vocabulary class. Changing broad-clear exclusions
invalidates the ready preview and rebuilds/verifies it before execution.
[Tag Management](../../src/zotero/tag-management-window.ts) shows scope, item
categories, counts, preserved tags and conflicts. Broad clearing requires a
verified durable recovery snapshot and confirmation; whole-library clearing
additionally requires explicit library selection and the typed phrase
`CLEAR LIBRARY {library ID}`. Confirmation applies to the previewed operation,
not an unlimited permission to modify future library state.

## Checkpointed mutation and interrupted recovery

[nativeTagJournal](../../src/zotero/tag-journal.ts) serializes atomic temporary-path
writes, reads them back and validates checksums/identities. An operation has
`preparing`, `ready`, `running`, `interrupted`, `completed`,
`completed_with_conflicts` or `cancelled` state. Per-item records hold before/after
intent, ownership, changes and `pending`, `committed`, `conflict` or `ambiguous`
status. Snapshot verification makes the operation ready before any destructive
execution. Failure to read or verify required intent blocks execution.

`execute` accepts verified `ready`, `interrupted` or `cancelled` operations. It
rechecks original library identity/writability, all record scope and each current
item stamp, source and ownership fingerprint. Target guards can also revalidate
classification source attachments and active vocabulary. Changed metadata/tags,
source or provenance after preview causes a conflict rather than a stale write.
Each item runs in its own native transaction, verifies persisted tags/source,
then checkpoints its journal record and ownership. Notifications and sync remain
enabled, and execution yields between groups of items.

The library transaction and local journal write are separate commits. An entire
operation is **not** one all-or-nothing library transaction. A crash can leave
earlier items changed and later items untouched. If native tags match intended
after-state but the commit record was lost, recovery marks the result ambiguous:
matching labels cannot prove the plugin made those additions. Committed records
are not blindly replayed; later tag edits are preserved/reported. Journal or
ownership failure after native mutation requires reconciliation, not an assertion
that no change happened.

`recover` at startup marks running/preparing journal headers interrupted and
performs no tag mutation. The user inspects operation history and explicitly
previews/resumes eligible work. An incomplete/unverified snapshot needs a fresh
preview; cancellation preserves committed changes rather than automatically
undoing them. Corrupt/missing records, inaccessible items, lost library identity
or unavailable provenance can prevent safe continuation.

## Undo, restoration and later edits

`undo` constructs a new journaled operation from one recorded operation's before,
after and ownership evidence. It removes an earlier added tag only when committed
ownership, type and last-operation proof still support doing so. It restores
removed tags where subsequent operations/external touches do not make that unsafe.
Recreated tags, changed types, uncertain post-crash additions, missing/read-only
items and later changes are preserved and reported as conflicts. Undo itself has
a preview and execution checkpoints; it is not time travel to an arbitrary prior
library state.

External tag notifications pass through `externalChanged/reconcileExternal`,
which reconcile observed tags and touched names with recorded ownership. A later
manual edit can invalidate the proof needed for generated-only removal or undo.
Conservative conflict handling can leave work for the researcher to resolve.

Portable snapshot export contains saved item identities and tag/type assignments;
it is sensitive research data. `restore` validates format/version, tag structure,
target library identity/type/group and per-publication library scope. Cross-library
restoration is refused. It plans additions of missing saved assignments rather
than deleting current extra tags or overwriting existing types. Imported snapshots
do not confer newly proven generated ownership. A snapshot without the required
original records, library or readable items cannot guarantee restoration. These
mechanisms recover recorded changes; they do not reconstruct tag states that
were never recorded, and they do not replace a complete Zotero backup.

## Model identity, comparison and consolidation

[modelIdentity/resultIdentity](../../src/comparison/identity.ts) record profile ID,
connection/provider, normalized endpoint, configured model, settings fingerprint
and observed response aliases/revisions/backend fingerprints when supplied.
Unknown model revision remains unknown; a server alias is not verified model
weights. [Alternative selection](../../src/comparison/selection.ts) and controller
`classifyWithAnotherModel` capture a saved alternative connection without changing
the global active connection. Prior compatible results can be reused, and source
jobs are retained instead of overwritten.

[comparison/compareRow](../../src/comparison/model.ts) pairs by library/key and
compares stable assigned term sets: shared, original-only and alternative-only,
with dimension-level and direct/inherited/deterministic distinctions. Agreement
uses shared divided by the union where defined. Missing results are not empty
classification sets. Incomplete/failed results, outdated sources, differing or
unknown vocabulary, metadata/source fingerprints, algorithm or non-model method
settings create explicit limitations. Different model/endpoint identities are
the object of comparison and need not themselves make a pair incompatible.
Completed jobs or inactive paused/interrupted jobs can be inspected; that does
not make every contained row eligible for consolidation.

Qualified read-only differences may remain inspectable even when consolidation
is blocked. Cross-vocabulary terms are namespaced; a same-looking label is not
proof of shared identity. Dimension breakdown requires a compatible vocabulary
engine. Missing pairs and incomplete rows are reported separately, rather than
improving agreement by treating missing work as zero assignments.

`consolidate` requires complete comparable results, the active exact vocabulary
and explicitly accepted source sets. Strategies use original accepted assignments,
alternative accepted assignments, their union (`merge`) or intersection (`shared`).
They preserve per-term source provenance and direct/inherited distinctions.
Explicit rejection conflicts, source validation conflicts or hierarchy/implication
violations block automatic consolidation. The engine cannot silently manufacture
missing assignments to make a chosen set valid.

[ComparisonService](../../src/comparison/service.ts) rechecks the comparison
fingerprint, saves derived results and previews concrete changes through the same
TagManager. Saving consolidation alone need not apply tags. Applying requires
fresh source/vocabulary checks, safe ownership-scoped replacement and explicit
confirmation. Comparison records retain source references, strategy/statistics
and operation ID where applicable. Those references pin source history against
normal pruning/deletion; retry can create separate derived jobs to preserve them.
JSON/CSV exports retain identities, differences and limitations; they are not
share-safe support reports.

Agreement measures overlap between retained model outputs under recorded
conditions. Models can share an error or disagree over legitimate interpretation.
Neither agreement nor consolidation establishes scholarly accuracy, precision or
recall without independent scholarly ground truth.

## Implementation evidence and limits

[Review](../../tests/review.test.ts), [application](../../tests/application.test.ts),
[tag management](../../tests/tag-management-6b.test.ts) and
[tag-management UI](../../tests/tag-management-ui-6b.test.ts) tests exercise
acceptance, ownership, preview/confirmation, crash ambiguity, external edits,
conflict-aware undo and portable restoration. [Model comparison tests](../../tests/multi-model-7d.test.ts)
cover identities, incomplete pairs, compatibility, strategies, retained references,
scoped replacement and derived previews. [Final acceptance regressions](../../tests/final-acceptance.test.ts)
include bulk application safeguards. These source and synthetic/mocked contracts
do not promise universal transactional rollback or newly certify native recovery
on every Zotero version.
