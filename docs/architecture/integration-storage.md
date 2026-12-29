# Zotero integration and storage architecture

[All documentation](../index.md)

This page describes the 0.8.19 application adapters and local persistence. Start
with [Getting started](../user-guide/getting-started.md),
[Batches and history](../user-guide/batches-history.md) or
[Privacy and security](../user-guide/privacy-security.md) for operational guidance.
[Overview](overview.md) follows a fictional publication through the system.

## Application composition and lifecycle

[Bootstrap](../../src/bootstrap.ts), especially `startup` and `shutdown`, composes
the privileged Zotero adapters: credentials, vocabulary catalog, extraction,
semantic caches, batch storage, tag journal, statistics and history column.
Installed resources resolve from bootstrap `rootURI`; application data resolves
from the running host's `Zotero.Profile.dir`. These are separate authorities.
The controller receives host interfaces rather than a database filename.

[HistoryAutoTaggerPlugin.startup](../../src/zotero/plugin.ts) verifies plugin
identity, loads vocabulary state, configures review resources and registers the
preference pane and `MenuManager` item-context menu. Startup is idempotent while
active; registration failures trigger cleanup. Invalid vocabulary blocks
classification while diagnostics remain available. The preference pane loads
packaged XHTML and script resources; [preferences](../../src/zotero/preferences.ts)
and [autosave](../../src/zotero/preferences-autosave.ts) bind validated settings
and explicit actions. See [connections/privacy](connections-privacy.md) for the
edited-versus-active profile distinction and secret lifecycle.

Context-menu visibility and enabled state derive from resolved publications,
vocabulary readiness and controller activity. Commands open classification,
embedding preparation, extraction diagnostics, Classification Manager, Tag
Management, comparison, Statistics and Vocabulary Explorer. The selection
adapter's [resolveSelection](../../src/selection.ts) resolves attachment children
to regular bibliographic parents and deduplicates parents. Notes, annotations,
standalone attachments and unsupported selections do not become publications.
Stable identity is library ID plus item key; an in-memory numeric item ID is not
sufficient for recovery. [Documents and evidence](documents-evidence.md) details
metadata and local attachment APIs.

[Phase4Controller](../../src/zotero/phase4.ts) owns the worker, cancellation and
review/application coordination. [ClassificationManager](../../src/zotero/classification-manager.ts)
renders current, queued and retained jobs through the
[manager model](../../src/manager/model.ts). Closing a Manager window releases its
UI subscriptions; the controller-owned queue can continue. Closing a view is not
a worker cancellation command. Individual review, history, comparison and tag
windows call services rather than owning independent copies of execution state.
The [history column](../../src/zotero/history-column.ts) uses indexed local state
and cached application/preparation observations; its synchronous data provider
does no inference or filesystem loading. See [jobs/history](jobs-history.md).

Shutdown requests tag cancellation, interrupts an active classification queue,
stops extraction, closes tracked review/batch surfaces, unregisters menus/panes,
detaches observers and column/vocabulary subscriptions, disposes statistics and
clears credential memory. It preserves persisted credentials and data. An abrupt
process exit may prevent final cleanup; restart reconciliation uses durable
checkpoints rather than assuming shutdown finished.

## Four storage authorities

```mermaid
flowchart TD
  subgraph software[Distributable installed plugin]
    X[XPI resources: code, UI, built-in vocabulary and notices]
  end
  subgraph host[Running Zotero]
    P[Zotero profile: preferences and SDR credential facility]
    D[Plugin-specific profile JSON and sidecars]
    Z[Zotero-managed library: records, attachments and tags]
    A[Plugin adapters and services]
  end
  subgraph services[Configured model services]
    C[Classification endpoint]
    E[Independent embedding endpoint]
  end
  DEV[Machine-specific development checkout and test infrastructure]
  X -->|rootURI resources| A
  P -->|Runtime profile resolution| D
  A <-->|Zotero APIs| Z
  A <-->|Validated settings and local files| P
  A <-->|Checkpoints, caches and journals| D
  A <-->|Bounded requests and responses| C
  A <-->|Optional text inputs and vectors| E
  DEV -.->|Build inputs; separate from user data| X
```

Zotero manages bibliographic records, library permissions, attachments and native
tags. The plugin reads those through Zotero APIs and performs authorized tag
mutations through native item methods/transactions. It does not open a separately
configured library database. **Ordinary users do not configure a Zotero database
location**: Zotero has already selected its own profile and library. Changing a
model endpoint is unrelated to locating Zotero data.

Plugin-specific files belong to the current profile, independently of installed
software and Zotero's own data-directory choice. Source checkouts, guarded test
launchers, local harness configuration and development output are machine-specific
infrastructure, not user prerequisites or persistent library state. Installed
files can be replaced on upgrade without making them the location of user data.
This separation does not promise that every future upgrade or downgrade can read
every prior schema. Zotero synchronization is **not** an implementation of sync
for all these custom profile files; library sync, profile backup and plugin
recovery are different mechanisms.

## File families and formats

Names below are schema/file-family identifiers relative to the runtime profile,
not an owner's filesystem paths. Files are ordinary JSON unless stated otherwise.

| Family and owner                                                                                                                      | Representation and boundary                                                                                                                                                                                                                                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Preferences and credentials: [profiles](../../src/llm/profiles.ts), [semantic settings](../../src/semantic/settings.ts), bootstrap    | Ordinary Zotero preference values include connection-profile JSON, active selection, embedding settings, limits and UI choices. Only the credential payload in `encryptedCredentials` is encrypted with Zotero's Secret Decoder Ring (SDR). Endpoints and ordinary local files are not all encrypted.                               |
| Vocabulary catalog: [vocabularyService](../../src/zotero/vocabulary-storage.ts), [VocabularyCatalog](../../src/vocabulary/catalog.ts) | `history-auto-tagger-vocabularies-v1.json`, catalog version 1, holds imported source JSON, active identity and archived built-in sources. Removal hides an import and retains historical resolution; it is not secure deletion. Retained fingerprints let old proposals resolve their original vocabulary.                          |
| Vocabulary vectors: [nativeEmbeddingCache](../../src/zotero/semantic.ts)                                                              | `history-auto-tagger-vocabulary-embeddings[-partition]-v1.json`; validated vector/header records partitioned by vocabulary query content. Installed vocabulary JSON and cached embeddings are different artifacts.                                                                                                                  |
| Document vectors: [managedDocumentCache](../../src/zotero/document-cache-storage.ts)                                                  | `history-auto-tagger-document-embeddings-v1.json` and `history-auto-tagger-document-embeddings-lru-v1.json`. Exact passage strings, normalized vectors and compatibility metadata; separate usage/stat-stamp metadata supports recency/capacity without rewriting vectors on every read.                                            |
| Jobs and history: [nativeBatchStorage](../../src/zotero/batch-storage.ts)                                                             | `history-auto-tagger-batches-v1.json` contains the version-2 summary index. `history-auto-tagger-batch-{id}.json` is a version-1 batch/queue manifest. Persistent queues use separate `-publication-{ordinal}.json` records as authoritative results and checkpoints. Legacy nonqueue records can retain entries in one batch file. |
| Diagnostic companions: same adapter                                                                                                   | Per-publication `-compact-diagnostics-{slot}.json` records alternate slots 0/1; the ordinary result stores slot and fingerprint. Optional `-diagnostics.json` records hold full capture. Legacy full capture can use a batch-level diagnostic map. Large artifacts stay out of the summary index.                                   |
| Comparisons: same adapter                                                                                                             | `history-auto-tagger-comparisons-v1.json` holds version-1 comparison references, selected source identities, summary/strategy and optional operation ID; source proposals remain in their own jobs.                                                                                                                                 |
| Tag recovery: [nativeTagJournal](../../src/zotero/tag-journal.ts)                                                                     | `history-auto-tagger-tags-` family: operation index, version-1 headers, per-publication before/after intent records and per-publication ownership records. Checksums and readback verify journal records; this journal is not a Zotero database table. User-selected portable recovery exports are separate files.                  |
| Embedding preparation: [preembedding](../../src/semantic/preembedding.ts)                                                             | `embeddingJobV1`, `embeddingStatusV1` and cache-epoch preferences retain job checkpoints and publication preparation observations. These are not classification results or a live scan of every vector.                                                                                                                             |

These stores can contain titles, identifiers, assignments, exact source text,
endpoints and research associations. Detailed report boundaries are in
[reporting](reports-statistics.md); a support export is a separate projection,
not an encryption setting on these stores.

## Retention, writes and upgrades

History retains 500 finished, unpinned jobs by default, with a validated range of
1–10,000. Pruning occurs on saves. Unfinished jobs and referenced source jobs are
protected; comparisons and alternative jobs pin their dependencies. Explicit
deletion of pinned jobs is refused, and clearing source history requires saved
comparisons to be removed first. Expiring a job removes its associated result and
diagnostic companions. These rules do not impose a total byte limit on all
history, catalogs, comparisons or tag journals. No automatic tag-journal or
vocabulary-archive pruning policy is implemented.

The document-vector cache defaults to 32 MiB, with presets and a custom capacity.
Ordinary writes can evict by LRU; bulk preparation refuses a write that would
evict the material it is trying to retain. Vocabulary vectors have separate
storage. Capacity changes affect future cache instances, not immediate disk
cleanup or model RAM. Imported vocabulary JSON is limited to 8 MiB per source;
queue manifests reject more than 100,000 entries. These validation limits are not
recommended corpus sizes. See [embeddings/caches](embeddings-caches.md).

Native adapters use `IOUtils.writeJSON` with a temporary sibling path for atomic
replacement, and serialize competing writes within an adapter. Job creation
persists the manifest before execution. A publication checkpoint stores compact
result and status together; a failed result write stops scheduling. State changes
update manifest/index, rather than growing one all-results file per publication.
Compact diagnostics write the alternate slot before committing the result's
marker, preserving the previous committed companion if that result commit fails.
Tag journals additionally read back saved records and use ownership comparison
guards. File replacement and per-item native transactions are not a single atomic
transaction across library, journal, manifest and index, nor a universal power-loss
durability guarantee. Recovery reconciles those boundaries.

Compatibility handling is subsystem-specific: profile loading can derive initial
profiles from legacy scalar settings; endpoint-bound credentials without provider
metadata gain it during reconciliation. History accepts the old ID-array index
and exposes legacy results, compacting on explicit subsequent save. Cache
validation handles supported older compatibility anchors as described in the
cache guide. Unknown/malformed catalog, queue or journal formats are not silently
invented or broadly migrated; original files are preserved and availability/errors
are surfaced. Saved job resume separately checks revision, exact vocabulary and
execution settings. Same-identity installation is not proof of arbitrary
cross-version recovery or a complete tested backup procedure.

## Implementation evidence and limits

[Plugin tests](../../tests/plugin.test.ts) cover registration and cleanup;
[selection tests](../../tests/selection.test.ts) cover parent resolution.
[History](../../tests/history-5h.test.ts),
[persistent queue](../../tests/persistent-queue-6a.test.ts),
[compact diagnostic](../../tests/compact-diagnostics-7a.test.ts),
[cache management](../../tests/cache-management-5f3.test.ts),
[vocabulary](../../tests/configurable-vocabulary-5k.test.ts) and
[tag management](../../tests/tag-management-6b.test.ts) tests exercise local schema,
atomic-adapter, retention and recovery contracts. These pure/mocked and temporary
file tests do not certify native host rendering, all filesystem failure modes,
library sync of custom storage or complete backup/restore portability.
