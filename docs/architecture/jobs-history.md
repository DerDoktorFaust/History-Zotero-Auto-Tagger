# Persistent jobs and classification history

[All documentation](../index.md)

This page describes the 1.0.0 worker, recovery and retained-result architecture.
For controls and workflow, see [Batches and history](../user-guide/batches-history.md),
[Classifying](../user-guide/classifying.md) and
[Troubleshooting](../user-guide/troubleshooting.md). Storage formats are in
[integration/storage](integration-storage.md).

## One processing path and a captured execution contract

[Phase4Controller.classify](../../src/zotero/phase4.ts) routes one or many resolved
publications through `classifyBatch`. The preflight combines selected identities
with the summary index and current metadata/source/configuration observations.
[batch-selection](../../src/history/batch-selection.ts) implements `all`,
`new_changed`, `changed_only` and `retry`, plus review/configuration inclusion
and force options. Skipped rows retain reasons and previous-result references;
they are not new completed classifications. A selection with no work can be saved
as finished history without creating a worker. Preflight checks bibliographic
metadata and attachment membership. For metadata-only results it can also check
local PDF or EPUB availability.

When work is authorized, the controller captures the inference connection/token,
embedding settings/service, vocabulary, admission limits, classification revision,
configuration fingerprint, extraction policy and diagnostic choice. The durable
[QueueSnapshot](../../src/persistent-queue.ts) is an explicit projection with no
token or arbitrary profile fields. Execution uses the captured settings; changing
preferences does not retarget a running job. Secrets captured in memory for an
active request/job are different from its serialized recovery configuration.
See [connections/privacy](connections-privacy.md).

[BatchQueue](../../src/batch.ts) permits one execution worker at a time and
processes queued rows sequentially. The controller resolves each row by library
and key, reloads metadata and re-extracts pending/retried sources. Deleted, moved
or inaccessible items produce a per-publication failure, rather than silently
substituting a same-title item. Completed rows are not extracted again on resume.
This makes completed work reusable while allowing remaining work to reflect
available source material; a resumed job need not be one immutable source corpus.

The controller owns execution independently of
[Classification Manager](../../src/zotero/classification-manager.ts) windows.
Window closure removes a view; it does not necessarily stop the worker. Pause,
cancel and shutdown are explicit worker operations. The single-worker constraint
and sequential checkpoints simplify cancellation and durable-result ownership;
they do not imply simultaneous processing of every queued job or an autonomous
restart scheduler.

## Job states and publication states

The following names are the actual `JobState` values. `completed_with_failures`
is a job state, while `Completed with unresolved issues` is a publication status.

```mermaid
stateDiagram-v2
  [*] --> queued: persisted new work
  queued --> running: explicit start
  running --> paused: pause boundary or three infrastructure failures
  paused --> running: explicit compatible resume
  running --> interrupted: shutdown or execution/checkpoint failure
  running --> completed: terminal checkpoints have no operational failures
  running --> completed_with_failures: terminal checkpoints include failed or incomplete rows
  running --> cancelled: explicit stop
  interrupted --> running: explicit compatible resume
  completed_with_failures --> queued: explicit retry failures
  cancelled --> queued: explicit retry eligible work
  paused --> queued: explicit retry eligible work
  interrupted --> queued: explicit retry eligible work
  completed --> interrupted: load finds queued work after checkpoint damage
  completed_with_failures --> interrupted: load finds queued work after checkpoint damage
```

The terminal arrows also cover reconciliation of a saved running job: the loader
can recognize completion directly without running inference. A saved running job
with queued work becomes interrupted on load; terminal headers whose recovered
rows need reprocessing also become interrupted. Canceling an already paused active
worker wakes it to finish the stop path. A fresh execution with no queued work
can reach a terminal state immediately. Retry of referenced/alternative results
may create a new derived job instead of changing the source job.

Publication statuses are `Queued`, `Processing`, `Completed`,
`Completed with notices`, `Completed with unresolved issues`, `Incomplete`,
`Failed`, `Canceled or not processed`, `Skipped unchanged` and
`Skipped outside mode`. Before processing, attempts/start time are checkpointed.
The resulting proposal passes through
[classificationCompletion](../../src/classification/completion.ts); result/status
are then saved as one authoritative publication record. Completed scholarly
uncertainty is not automatically an infrastructure failure. An infrastructure
failure sets `Incomplete` if a partial proposal exists, otherwise `Failed`.

Pause normally takes effect after the current publication's checkpoint. A paused
worker can remain alive awaiting explicit resume. Three consecutive
infrastructure failures pause the persistent job and return from execution with
pending work intact; the user must correct the service/credentials and resume or
retry. A checkpoint failure aborts scheduling and marks in-memory execution
interrupted; it cannot guarantee that an attempted final header write succeeded.
Explicit immediate cancellation cancels requests; graceful stop finishes current
work. Persistent pending selection is retained. Shutdown interruption requeues
canceled in-progress work and preserves an unfinished recovery state.

`retryFailures` resets `Failed`, `Incomplete`, `Canceled or not processed` and
infrastructure-failure rows to `Queued`; it does not blindly rerun successful or
merely uncertain scholarly results. Prior partial proposals remain durable until
a replacement attempt commits. Referenced source jobs are protected: controller
retry creates separate work when mutating those results would damage comparison
provenance.

## Checkpoint recovery sequence

```mermaid
sequenceDiagram
  participant W as Worker
  participant F as Profile storage
  participant H as Startup and history loader
  participant U as User
  W->>F: Persist queue manifest before processing
  W->>F: Commit publication A result and status
  W->>F: Checkpoint publication B as Processing
  Note over W,F: Process exits before B result commit
  H->>F: Read manifest and independent publication records
  F-->>H: A complete, B Processing, C Queued
  H->>H: Keep A, requeue B, reconcile job as interrupted
  H-->>U: Saved results and explicit recovery controls
  U->>H: Resume
  H->>H: Check configuration and resolve current credentials
  H->>W: Execute remaining queued work
  W->>F: Commit B and C, retain A without reprocessing
```

[nativeBatchStorage.loadPublications/recover](../../src/zotero/batch-storage.ts)
reconciles publication files, not only the last summary. A crash after the final
result commit but before the job header can therefore be recognized locally as
completed, including completion with failures. A `Processing` row becomes queued
for reprocessing. An unreadable publication checkpoint isolates that row and
preserves unrelated results; a malformed manifest/identity/schema can block
loading the whole job. Originals are preserved until an explicit subsequent
action. Startup repairs summaries; **it does not automatically resume inference**.

Before resume, [resumeConflict](../../src/persistent-queue.ts) checks the saved
classification revision against the running implementation, exact vocabulary
fingerprint and compatible inference profile ID/public settings/auth/trust,
embedding settings and admission settings. Extraction ask/automatic choices and
diagnostic capture do not independently block compatibility. An alternative job
also needs its original saved profile. The controller obtains current credentials
bound to that saved endpoint; missing Bearer credentials block execution. It does
not replay a token from disk history or issue discovery/probe requests on resume.
Embedding contact remains subject to the lazy complete-cache path.

Restoring compatible settings can allow resume; deliberately using a new
configuration requires new classification work. Ordinary interruption, incompatible
state, missing configuration/credentials, changed sources and classification
failure are different conditions. Restart is not a fix for incompatible state.
No supported behavior guarantees recovery of arbitrary historical schemas under
arbitrary new settings.

## Freshness, history and status presentation

[HistoryEntryInfo, compactBatch and historySummary](../../src/history/records.ts)
retain proposal/review identity, vocabulary/revision, source and configuration
fingerprints, completion, metrics and application references, while removing large
working artifacts from ordinary history. The version-2 summary index supports
listing, preflight and status without loading every proposal/diagnostic record.
Default retention is 500 finished unpinned jobs; unfinished jobs and comparison/
alternative dependencies are retained. [Storage](integration-storage.md) explains
limits, explicit deletion and legacy records.

`assessFreshness` distinguishes `new`, `unchanged`, `source_changed`,
`configuration_changed` and `unknown`. Classification records store the keys of
PDFs and EPUBs that supplied reviewed passages. Standalone embedding records
store the keys of attachments that supplied eligible inputs. For a full-text
result, freshness checks membership of the recorded keys in the parent
publication. For a metadata-only result, it checks for newly available full text
against the recorded availability baseline. A replacement that retains its key
is undetectable. Zotero supplies membership and cached availability to the column.
Notifier handling may check an affected PDF or EPUB's availability after an
attachment event for a metadata-only row. Cell rendering performs no file I/O.

A legacy empty inventory proves metadata-only evidence. When a saved job opens,
verified attachment-level passage counts in retained diagnostics can recover
keys and save them in the summary index. An old complete embedding row with just
one inventory ID can recover that attachment's key from Zotero. Legacy inventory
fingerprints and lists containing unused files cannot establish which files
contributed. Unknown source identity leaves the historical status intact and
preflight handles it conservatively. Vocabulary, configuration, instruction
revision and cache eviction retain their own checks. See the
[batch selection tests](../../tests/batch-selection-5i.test.ts) and
[column and embedding regression tests](../../tests/operational-8b13.test.ts).

[HistoryStatusIndex.status](../../src/zotero/history-column.ts) derives the current
column label from the newest indexed non-skipped/non-pending result and observed
source/application state. Source invalidation has priority; failed/canceled work
maps to `Needs attention`. Recorded applied or replaced state maps to `Tagged`,
partial application to `Partially applied`, undo/removal to `Tags removed`;
otherwise attention presentation or `Classified` is used. A declared internal
status union is not the list of labels every code path emits. Configuration
compatibility belongs to preflight/history, not a source-changed column claim.

[Embedding preparation](../../src/semantic/preembedding.ts) separately checkpoints
selected work and records compatible completed preparations. The column can show
`Embedded` for a qualifying publication without a classification. This is a
historical preparation observation, not continuous proof that cache entries
survived eviction. Likewise, classification completion is not actual tag
application. Application ownership/journals supply stronger operation state, but
historical `Tagged` alone is not an exhaustive audit of later manual edits.

The [manager model](../../src/manager/model.ts) separates job state, publication
outcome, active stage and significant attention. Coverage gaps, budget limits,
semantic fallback or partial evidence can need attention without all being failed
requests. [Reporting](reports-statistics.md) preserves those distinctions and
missing metrics; operational success never certifies scholarly correctness.

## Evidence and remaining limits

[Persistent queue tests](../../tests/persistent-queue-6a.test.ts) cover pause races,
single-worker exclusion, atomic temporary storage, final-result crashes, corrupt
checkpoints, compatibility and credential reuse without probes.
[Unified classification](../../tests/unified-classification-8b4.test.ts),
[Manager](../../tests/classification-manager-6c.test.ts),
[history](../../tests/history-5h.test.ts),
[unattended processing](../../tests/unattended-8a1.test.ts) and
[operational tests](../../tests/operational-8b13.test.ts) cover routing, presentation,
indexing and preparation observations. These tests use synthetic/mocked hosts;
they do not newly verify native restarts, all filesystem failures or cross-version
backup/restore compatibility.
