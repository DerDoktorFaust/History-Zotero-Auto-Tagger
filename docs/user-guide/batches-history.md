# Batch processing and classification history

[All documentation](../index.md)

[Classifying publications](classifying.md) · [Embeddings](embeddings.md) · [Review and tags](review-tags.md) · [Privacy](privacy-security.md)

This guide describes version **1.0.0**. A batch is a saved job for a
selection of publications, including a selection of just one. Results are proposals;
finishing a batch does not apply tags.

## Choose what to process

1. Select the intended publications in Zotero, then right-click **Classify with AI**
   (with a publication count for larger selections). Eligible child attachments
   resolve to their parent publications, with duplicates removed.
2. Wait for the local check in **Batch classification selection**. It compares the
   original selection with retained classification history and reports new,
   changed/potentially outdated, failed/incomplete and scholarly-review counts.
3. Choose a mode from the table below. Inspect the publication-level process/skip
   reasons, then choose **Run selected mode**. Nothing outside your original
   selection is added by these policies.

| Mode                                       | Practical use                                                                                                    |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| Classify all selected publications         | Process the entire eligible selection, including previously classified work.                                     |
| Classify new or changed publications       | Skip known unchanged work and process new, potentially outdated or previously failed/incomplete publications.    |
| Reclassify changed publications only       | Revisit previously classified work whose source or included configuration checks indicate change or uncertainty. |
| Retry failed or incomplete classifications | Focus on previous failures/incomplete work rather than rerunning every successful result.                        |

**Include classification configuration and vocabulary changes** controls whether
these changes count toward reclassification recommendations. **When retrying,
include completed classifications with unresolved scholarly review issues** widens
the retry set deliberately. **Force reclassification of every selected publication**
overrides skipping. Check the resulting counts instead of relying on a remembered
mode; the last mode/options can be retained.

Freshness checks bibliographic metadata and the Zotero attachment keys of PDFs
and EPUBs used as evidence. Removing a used attachment, moving it to another
publication or replacing it with a new attachment changes the source. Opening,
scrolling, annotating, renaming or syncing an attachment preserves its key.
Adding or removing unused files such as book reviews leaves a full-text result
current. A metadata-only result can become outdated when a PDF or EPUB becomes
locally available. Editing the contents of a file under the same Zotero
attachment key is invisible to this check.

Older classifications and embedding preparations remain available. Opening an
older classification in History recovers its source keys when retained evidence
identifies them. When the original source is uncertain, preflight can select
the result for reclassification and the column retains its historical status
unless another known change applies. Model, vocabulary and cache compatibility
are checked separately.

## Navigate the Classification Manager

Right-click **Classification Manager…** to reopen the modeless window. Its views
are **Current Job**, **Queue** and **History**. The [README completion example](../../README.md)
shows **Accept All & Apply Tags** on a completed synthetic job.

- **Current Job** shows current stage, publication/request progress, outcomes and
  attention information. **View results** opens the publication list.
- **Queue** exposes saved work and its available management/recovery actions. There
  is one active sequential classification worker; opening another window does not
  create an independent worker.
- **History** lists retained jobs. Use **Open results** to inspect a completed job
  without running inference again, or **Manage job** / **Recover job…** where shown.

Results support search, filters, pagination and selection across pages. Check the
selected count before **Review selected results**, **Accept valid proposals…**,
**Apply accepted classifications…**, reclassification or export. Detailed review requires exactly one
selected result with a proposal. Review decisions persist separately from the
original classification. Bulk application is described in [Review and tags](review-tags.md).

Progress counts describe processing. **Successful classification** and **Completed
with informational notices** differ from **Needs Attention**; the saved underlying
outcome can still record **Incomplete** or unresolved issues. Read the reason, not
just the warning count. Failed primary extraction, no readable expected documents,
service failures or substantial loss of analysis/decision coverage need attention.
Ordinary notices about bounded evidence or successful fallback do not necessarily
require rerunning an otherwise useful result. Scholarly review remains necessary
for important assignments even without an attention indicator.

![Current Job displays one of three fictional publications processed, one processing and one pending; bulk application is disabled.](../assets/screenshots/classification-manager-progress.png)

_Synthetic progress illustrates publication accounting. The displayed times are fixture values, not performance measurements._

## Pause, cancel and recover

**Pause** takes effect between publications; the current publication is allowed to
finish. **Resume** continues the live paused worker. **Cancel…** requests cancellation
of the current request and remaining work; completed durable results remain saved.
For inactive saved jobs, **Cancel remaining work…** preserves completed results.
Closing the Manager does not pause or cancel processing.

Three consecutive inference infrastructure failures automatically pause the
queue. Read the reported cause and restore the connection, authentication or
server before resuming. When optional embedding retrieval fails, classification
can continue with lexical retrieval and records the fallback in each affected
result.

After an interruption or Zotero restart:

1. Reopen **Classification Manager…**, locate the job in **Queue** or **History**
   and inspect its saved state and completed results. Restart does not silently
   restart inference.
2. Restore the original selected vocabulary and compatible execution settings.
   Make the model server available and ensure required credentials are present.
3. Use **Recover interrupted job** or **Resume saved job**, as offered. If recovery
   is blocked, read the compatibility reason; restore the original configuration
   or start a new batch deliberately.
4. Use **Retry failed publications** for failed, incomplete or canceled/unprocessed
   work when appropriate. Previously completed classifications are retained rather
   than automatically recomputed. For fresh analysis of completed work, select it
   for a new/reclassification job.
5. Inspect new outcomes and source-change notices before applying tags.

| Change or condition                                                                                                                                | Consequence                                                                                                                                                                                                     |
| -------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Classification algorithm revision changed                                                                                                          | Saved execution cannot resume under the new revision; create a new batch.                                                                                                                                       |
| Original vocabulary unavailable or a different vocabulary selected                                                                                 | Restore the matching vocabulary identity, or create a new batch. A matching display version alone is insufficient.                                                                                              |
| Classification connection/profile, execution limits, authentication/trust configuration, embedding settings or candidate-admission settings differ | Resume can be blocked. Restore compatible settings or create a new batch.                                                                                                                                       |
| Token forgotten/unavailable                                                                                                                        | Saved jobs do not contain token values. Supply valid current credentials when server contact requires them.                                                                                                     |
| Metadata or document state changed                                                                                                                 | Freshness/application checks can mark or block outdated results. Pending/retried work reads current sources; completed rows are not silently rewritten. Prefer a new classification for changed completed work. |
| Publication deleted, moved to another library or inaccessible                                                                                      | Original identity cannot be processed normally; inspect the failure rather than assuming a title match restores it.                                                                                             |
| Cache cleared, incompatible or evicted                                                                                                             | New semantic work may require the embedding server or fall back to lexical retrieval; earlier proposals remain saved.                                                                                           |

Not every preference blocks resume. For example, the captured large-document policy
uses unattended behavior in batches, and changing that interactive preference does
not itself block resume. See the [Settings reference](settings.md) for full
configuration timing. Persistence does not guarantee compatibility across arbitrary
upgrades or downgrades.

Standalone embedding preparation has its own checkpoints. Reselect publications
and rerun **Generate embeddings…** to recheck/reuse preparation; do not treat its
checkpoint as a classification queue. See [Embeddings](embeddings.md).

## Retained history and the Classification column

Completed history preserves proposals, review decisions, original model/connection,
vocabulary and configuration identity, and available diagnostics. Reopening a saved
result reads these records; it does not re-extract attachments or recreate missing
model traces. Historical comparisons can therefore differ from current settings.

Under **Advanced → Classification history**, **Maximum retained jobs** defaults to
**500**, with a configurable range of **1–10,000**. Storage retention passes prune
eligible finished jobs; unfinished jobs and comparison-pinned records can exceed
the nominal count. This is a job-count policy, not an unlimited disk allowance or
a promise that any arbitrarily large batch will fit. Large jobs and full diagnostics
can use substantial storage. Export important results before pruning or deletion.

**Delete history record…** deletes a selected classification history and diagnostics;
**Clear history…** clears eligible classification histories with confirmation.
Applied Zotero tags, embedding caches and independent tag-operation recovery
records are preserved. Protected active/comparison-referenced jobs can restrict
these actions. History deletion is not tag undo.

The optional **Classification** library column summarizes saved classification,
known tag operations and preparation checkpoints. Under **Advanced → Classification history**, check **Enable optional Classification
library column**, then show it through Zotero's column picker if desired.

| Displayed status  | Meaning and limit                                                                                                                                     |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Not classified    | No applicable retained classification/preparation record is available. It does not prove inference never occurred.                                    |
| Embedded          | Matching recorded standalone preparation, when no classification takes precedence; not verified current passage-cache completeness.                   |
| Classified        | Retained classification exists; it is not proof that tags were applied.                                                                               |
| Needs attention   | Retained processing/attention information calls for inspection, including failed or canceled work.                                                    |
| Source changed    | A used attachment left the publication, full text became available for a metadata-only result, or classification metadata or saved freshness changed. |
| Tagged            | A known application is recorded, including a recorded replacement; not an exhaustive audit of later manual edits.                                     |
| Partially applied | Known application state indicates only part of the accepted set remains/applied.                                                                      |
| Tags removed      | Known application was undone or generated tags removed.                                                                                               |

Job/result views also retain detailed outcomes such as **Failed**, **Incomplete**,
skipped and canceled/unprocessed entries. Do not infer that every internal status
name appears as a separate column label. Saved status, current verified tag state,
cache readiness and scholarly correctness are different questions. Check actual
Zotero tags and Tag Application History when current assignments matter.

![Classification History lists two completed synthetic model jobs, with zero recorded applied tags and Open results controls.](../assets/screenshots/classification-history.png)

_History reopens retained results without inference. The two displayed jobs are in-memory documentation fixtures; existing saved history was preserved._

![Results for three fictional publications show successful classification, ten proposals each and Not applied.](../assets/screenshots/classification-manager-results.png)

_Successful classification and tag application are separate states. Select exactly one result for individual review._

## Export results and diagnostics

Use **Export selected results…** or **Export entire batch…** in the results view.
Classification history/report exports support JSON and Markdown. The Manager also
offers **Export Classification History / reports…** and diagnostic controls.
Selected, entire-batch and need-attention compact scopes are available in results.

Start support sharing with **Export Share-Safe Support Diagnostics…**, or the
share-safe selected/entire-batch controls. **Export Compact Diagnostics…** can contain
private research information. **Export Full Developer Diagnostics…** requires
previously captured detailed data; it cannot reconstruct traces that were never
retained. Inspect exports before sharing and read the
[report privacy distinctions](privacy-security.md#diagnostic-reports-and-other-exports).
Exporting does not rerun inference or change tags.

## Classify a large existing research library

1. Preserve backups of the Zotero library and relevant profile-local plugin data
   before reorganizing the library. Sync and recovery snapshots serve different
   purposes; see [backup considerations](privacy-security.md#backup-and-recovery).
2. Run a representative pilot across languages, item types, periods, long works,
   multi-attachment publications and metadata-only entries. Review successful
   proposals as well as attention results before expanding.
3. Check free storage and document cache capacity, history retention and whether
   full developer diagnostics are necessary. Prepare embeddings first if using
   the [one-model-at-a-time workflow](embeddings.md#a-laptop-workflow-with-one-model-loaded-at-a-time).
4. Select manageable, identifiable groups of publications. Choose batch sizes from
   your pilot and available storage/review time; no throughput or universal safe
   batch size is established. Use **Classify new or changed publications** when
   incrementally processing an already examined selection.
5. Monitor the first groups, resolve automatic pauses and review significant
   failures. Retry the affected publications after correcting causes rather than
   repeatedly rerunning all successful work.
6. Export important retained results and deliberately review/apply eligible
   proposals. Inspect exclusions and tag-operation outcomes. Keep enough history
   for follow-up work and comparison, and expand only as you can review results.

## Related guides and how it works

See [Comparison](comparing-models.md), [Reports and statistics](reports-statistics.md)
and [Troubleshooting](troubleshooting.md).

See [Classification](classifying.md), [Embeddings](embeddings.md) and
[Review and safe tag management](review-tags.md). For technical detail, read
[Persistent jobs and history](../architecture/jobs-history.md) and
[Zotero integration and storage](../architecture/integration-storage.md).
