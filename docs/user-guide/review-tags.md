# Review and safe tag management

[All documentation](../index.md)

[Classifying publications](classifying.md) · [Batches and history](batches-history.md) · [Privacy and recovery](privacy-security.md)

This guide describes development version **0.8.19**. A **proposal** is a suggested
classification. **Acceptance** records your review decision. **Application** writes
accepted labels into Zotero's tags. Neither classification nor acceptance alone
changes Zotero tags.

## Review an individual publication

1. Open the Classification Manager's results, select exactly one publication with
   a proposal and choose **Review selected results**. For retained jobs, open
   **History → Open results** first. Reopening does not run inference.
2. Read evidence/coverage notices, proposed categories, explanations and source
   references. Inspect inherited terms and their supporting narrower assignments;
   they are not independent observations. Search proposals as needed.
3. Use **Accept** or **Reject** on individual terms, or **Accept category** and
   **Reject category** for a category. **Accept all valid** accepts eligible terms;
   uncertain proposals still require attention. Explicit rejections and pending
   judgments are distinct from accepted terms. **Reset** or **Reset decisions** lets you reconsider
   decisions; check the accepted summary afterward.
4. Choose **Apply Accepted Tags**. Inspect exact additions, already-present accepted
   tags and unresolved terms. Choose **Confirm additions** only after checking them.
   This route adds accepted tags while preserving existing tags and their types.
   **Copy Tags** copies the proposed list; it is not application or proof of acceptance.
5. Inspect the application report and the actual Tags pane in Zotero.
   **Undo tag application** acts on the recorded operation subject to recovery and
   conflict checks; it is not a general undo of all later tag editing.

A missing or inaccessible publication can make historical review read-only. Source
or configuration differences may produce historical warnings/confirmations.
Reviewing an old proposal does not refresh its evidence. Reclassify when the work
or evidence has changed rather than assuming the old result is current.

![Bavaria proposal with synthetic abstract evidence, Accept, Reject and Reset controls, followed by inherited geographic terms.](../assets/screenshots/classification-review-evidence.png)

_Expand evidence and rationale before deciding. This read-only historical fixture shows original fictional text; “source not recorded” is a fixture limitation, not a complete attachment citation._

## Accept and apply multiple results

The Manager offers two related routes:

- In results, select publications across pages and use **Accept valid proposals…**.
  Confirm the selected scope. It saves eligible unambiguous decisions, preserves
  explicit rejections and does **not** apply tags. Use **Apply accepted classifications…** afterward to open the tag-management preview for accepted
  results.
- After processing finishes, **Accept All & Apply Tags** accepts eligible proposals
  for the job and prepares additive tag application. Close that job's individual
  reviews first; their decisions remain saved. Inspect the confirmation's eligible
  publication count, additions, preserved tags and conflicts before proceeding.

Bulk acceptance/application is not unconditional. It requires durably saved
completed work and available proposal/metadata/vocabulary information. Entries
with actionable attention, outdated state, failed/canceled/unprocessed work,
inaccessible/unwritable items or mismatching metadata/source state are excluded
or blocked. Uncertain terms and explicit rejections are not silently overridden.
A retained underlying incomplete/unresolved status and its practical attention
presentation are not interchangeable; eligibility uses the implemented checks,
not merely whether the job stopped running. Inspect excluded publications
individually. A bulk action does not establish scholarly correctness.

Acceptance is saved before tag confirmation. Canceling application leaves accepted
results available. After confirming, inspect **Tags Applied** or the request to
inspect **Tag Application History**; conflicts or interruption can leave only part
of the intended changes committed. The Manager offers **Undo batch tag
application…** for its recorded bulk operation and **Undo / Tag Application
History…** for broader inspection.

## Choose a tag operation and inspect its scope

Select ordinary bibliographic publications and right-click **Tag Management…**.
For this entry point, select parents explicitly; child-attachment resolution for
classification does not make every tag-management command target those parents.
Proposal application requires saved, current, explicitly accepted classifications.
Operations validate publication identity, metadata and available attachment-state
snapshots before using historical results.

**Before any removal**, inspect the scope and preview, preserve wanted exact tags,
and ensure a verified durable recovery snapshot exists. Changes require explicit
confirmation. A snapshot is a recovery aid for recorded tag assignments, not a
replacement for a library/profile backup or a guarantee of unrestricted undo.

| Operation                   | Scope and behavior                                                                                                                                                                      |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Add proposed tags           | Applies accepted saved classifications to selected publications; preserves all existing tags. Already-present tags need no duplicate.                                                   |
| Replace generated tags      | Replaces only tags whose plugin ownership can be established; preserves unrelated/pre-existing/unverified assignments. It does not replace every tag that resembles a vocabulary label. |
| Remove Auto-Tagger tags     | Removes proven plugin-owned tags on selected publications; preserves unrelated, pre-existing and unverified tags.                                                                       |
| Clear selected publications | Removes tags broadly from explicitly selected bibliographic publications, except chosen exact exclusions. Child attachments, notes and annotations are excluded.                        |
| Clear all library tags      | Broad removal in one explicitly chosen writable library, with exact exclusions, a verified snapshot, confirmation and a typed library-specific phrase. Scope is described below.        |

There is no separate collection-wide clear command. To clear bibliographic items
from a collection, select the intended parent publications in that collection and
use **Clear selected publications**. Check the actual selection: this is not an
implicit recursive collection or child-item operation. The library-wide command
is independent of the current collection.

A matching tag label does not establish ownership. A vocabulary tag that existed
before the plugin applied a classification remains pre-existing. Replace/remove
generated actions use recorded provenance and current-state checks, including tag
types. Manual edits can invalidate ownership. Do not relabel a broad clear as
“remove generated tags”; it has a much wider effect.

## Preview, preserve exact tags and confirm

1. Choose the operation. Wait for its preview and verified recovery snapshot. If
   the snapshot is incomplete/unverified, no tag changes are permitted; create a
   fresh preview after resolving the problem.
2. Read affected-item counts, additions, removals, preserved assignments and
   conflicts. Expand **Affected items and conflicts (first 100; full details in
   recovery snapshot)**. The on-screen sample is not the full operation for a
   large selection. Use **Export recovery snapshot…** to retain the full record
   outside the current profile when needed; exports contain sensitive data.
3. For clear operations, use **Tags to preserve** and **Find an exact tag to preserve**.
   Search filters the list; checking a tag selects that exact label for exclusion,
   not a substring pattern. At most 100 matching labels are shown at once, so
   refine the search for other tags. Check all wanted exact variants separately.
4. After changing exclusions, choose **Update exclusions and preview**. Confirming
   with unapplied exclusion edits is blocked. Recheck the resulting removal and
   preservation counts.
5. Choose **Confirm operation…** and read the confirmation. The operation checks
   current state against the preview; changed targets can conflict rather than be
   overwritten. Inspect the final state and conflicts afterward.

### Whole-library removal

**Clear all library tags** can remove manual and automatically assigned tags from
bibliographic publications, child and standalone attachments, notes and annotations
in the chosen library. It excludes deleted items and other libraries. It is much
broader than clearing the selected publications and does not depend on the current
collection. Use it only when that entire scope is intended.

The command first requires explicit selection of the exact writable personal or
group library. Inspect the library name, scope/category counts, preview, exclusions
and verified snapshot. Export recovery information and preserve backups before
proceeding. After **Confirm operation…**, the additional prompt requires the exact
phrase **CLEAR LIBRARY N**, with `N` replaced by the displayed library ID. A mismatch
leaves removal unconfirmed. Never use this operation merely to remove plugin-owned
tags; use the narrower operation for that purpose.

## Recovery, undo and conflicts

Open **Tag Management… → Previous tag operations** to reach **Tag Application
History**, then **Review operation / undo…**. These records describe actual tag
operations separately from classification histories and embedding preparation.
Recovery and undo do not require inference.

- **Export recovery snapshot…** exports recorded assignments for an original
  library. Multi-library operations must be exported separately per library.
- **Preview undo…** prepares a new conflict-aware operation; inspect and confirm it.
  Added tags are removed only when the operation's ownership/type proof remains
  valid. Removed tags can be restored where later changes do not conflict.
- **Restore snapshot…** selects an original writable library and imports a portable
  recovery snapshot. It previews restoration of missing recorded assignments with
  saved types. It does not overwrite a conflicting current tag type or restore an
  arbitrary snapshot into an unrelated library.
- **Resume remaining work…** is available for verified interrupted/canceled
  operations. Check current-state conflicts before confirming. **Cancel after
  current publication** stops after a publication boundary; committed changes
  remain recorded and can be inspected for recovery.

Later manual edits and newer plugin operations can make part of an undo unsafe.
For example, a tag recreated after removal is preserved rather than blindly
replaced; a changed type or uncertain post-crash addition can prevent removal.
Missing/read-only items, missing/unverified recovery records and lost ownership
proof also limit recovery. Interrupted native changes whose journal checkpoint
was not saved may be ambiguous; the plugin preserves uncertain additions rather
than asserting exclusive ownership. An operation may finish with conflicts and
require manual review of those publications.

The plugin reconciles observable tag changes, but **do not assume every manual edit
or remove-and-readd history is tracked**. Undo is bounded by available records and
current-state evidence, not a universal time machine. Check actual tags after
recovery. Classification-history deletion and cache clearing neither undo tags nor
replace recovery snapshots. See [backup and recovery limits](privacy-security.md#backup-and-recovery).

## Replace an inconsistent tagging system

1. Back up the library and relevant profile-local plugin data. Identify tags to
   retain, such as a reading-status or project label, and decide the actual scope
   of the cleanup. Start with a small representative collection selection.
2. Classify that selection and inspect evidence, dimensions and significant
   failures. Accept only useful controlled-vocabulary proposals. A cleanup should
   not force acceptance of uncertain classifications.
3. For tags previously generated by this plugin, use **Replace generated tags**
   and inspect its preview. This can update controlled classifications without
   removing unrelated tags; broad clearing is unnecessary for this case.
4. For an older inconsistent manual system that you deliberately want to remove,
   select the intended parent publications and choose **Clear selected
   publications**. Review all exact preservation choices, **Update exclusions
   and preview**, export the verified snapshot and confirm only the intended
   removals. This removes manual tags too. Child-item tags remain outside this
   selected-publication operation.
5. Return to the accepted saved classifications and **Add proposed tags**, or use
   the Manager's eligible application route. Inspect the fresh preview and
   confirm additions. Check Zotero's Tags pane and operation history. Clearing
   and applying are separate operations; an interruption between them does not
   automatically finish the replacement.
6. Test **Preview undo…** or snapshot restoration on the pilot if recovery is
   needed, checking conflicts. Expand to manageable selections only after the
   resulting classifications, preserved tags and operation outcomes are suitable.
   If the entire library truly needs clearing, read the whole-library scope and
   confirmation requirements above before choosing it; do not substitute it for
   a collection selection.

## Related guides and how it works

See [Comparing models](comparing-models.md), [Recommended workflows](workflows.md)
and [Troubleshooting](troubleshooting.md).

See [Classification](classifying.md), [Batches and history](batches-history.md) and
[Privacy and security](privacy-security.md). For technical detail, read
[Tag operations and model comparison](../architecture/tags-comparison.md).
