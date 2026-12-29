# Embedding and cache architecture

[All documentation](../index.md)

Embeddings are numeric representations used to retrieve vocabulary candidates
from passage meaning. They do not assign tags, replace the classification LLM or
prove scholarly relevance. This page describes 0.8.19. For setup, preparation,
capacity controls and the one-model-at-a-time workflow, see
[Embeddings](../user-guide/embeddings.md) and [Settings](../user-guide/settings.md).
[Retrieval](vocabulary-retrieval.md) explains how vector scores become candidates.

## Inputs, endpoint identity and vectors

[EmbeddingClient](../../src/semantic/client.ts) posts batches to the configured
OpenAI-compatible `/embeddings` endpoint with model identifier, input strings and
float encoding. Its connection and authentication are independent of the chat
LLM connection. [semantic settings](../../src/semantic/settings.ts) capture model,
base URL, optional query instruction and expansion allocations. The plugin does
not load or unload server models.

[termInput](../../src/semantic/cache.ts) formats a vocabulary term exactly as:

```text
{label}
{definition}
{scope_note}
Aliases: {semicolon-separated aliases}
```

Query instruction mode wraps this string in
`Instruct: {queryInstruction}\nQuery: {content}`. Plain mode sends the content
without that wrapper. This formatting is intended for models that support such
query instructions; it is not a universal model requirement. Document inputs are
the **exact passage text**, without that query wrapper, for eligible title,
abstract and body passages. Contents/item-type records are not embedded for
semantic classification. [SemanticService.prepare](../../src/semantic/service.ts)
uses the eligible pool, not only the LLM's initial representative packet.

`validateEmbeddings` requires exactly one indexed result per input, no missing or
duplicate indices, consistent vector width and optional valid response-model
identity. `normalizeVector` rejects empty, nonfinite, zero-norm or oversized
vectors (maximum 16,384 components). It scales by the largest absolute component
before L2 normalization to avoid avoidable numeric overflow. Cached vectors must
already have norm within 0.0001 of one; validating a cache does not silently
replace it with normalized corrupt data. Reported model provenance must stay
consistent between requests, including transitions between missing/present model
identifiers.

[dot](../../src/semantic/retrieval.ts) clamps the dot product to [-1,1] and rejects
unequal vector widths. For normalized vectors this is cosine similarity.
`rankSemantic` scores each vocabulary term against each eligible passage, retaining
raw peaks and context-qualified support. There is no mean-document embedding or
approximate nearest-neighbor index in this path. Similarity ranking happens
locally after vectors are obtained.

## Two cache identities

| Cache      | Identity and contents                                                                                                                                                                                                                                                     |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Vocabulary | `vocabularyKey` serializes formatting version `history-vocabulary-query-v1`, base URL, model ID, instruction mode/text and ordered term tuples of ID, facet and formatted input. Stores ordered IDs, vectors, width, optional response-model ID and compatibility anchor. |
| Documents  | `documentVectors` uses version 1, preprocessing `exact-passage-text-v1`, base URL, model ID and instruction mode/text. Entries map exact input strings to vectors and recency metadata, with width, response-model ID and compatibility anchor in the header.             |

These keys contain no API tokens. A label version alone cannot authorize reuse.
Identical passage text can be shared across publications under compatible settings;
item ID, passage ID or filename alone is not its vector identity. Changing source
text, extraction, chunking or citable metadata can introduce new inputs. A changed
location alone need not invalidate an otherwise identical text vector.

[nativeSemanticRetrieval](../../src/zotero/semantic.ts) selects vocabulary caches
by a content partition over term IDs/facets/labels/definitions/scope/aliases.
Vocabulary query content determines this partition, not every relationship in the
classification vocabulary. Thus relationship changes can change classification
identity/freshness without requiring different term embeddings. Endpoint and
instruction differences are still checked by the cache key inside a partition.
Semantic expansion allocations and enabling/disabling semantic retrieval do not
change embedding input strings; changing admission preferences can alter
classification without requiring a vector rebuild.

Vocabulary sources and historical identities belong to the catalog, not this
vector cache. [vocabulary-retrieval.md](vocabulary-retrieval.md) explains their
separate role. The document cache holds passage text as well as vectors: it is
sensitive local research data. Read [privacy](../user-guide/privacy-security.md).

## Complete local hit and live verification

The current compatibility anchor is a fixed synthetic probe string defined as
`DOCUMENT_COMPATIBILITY_INPUT` in
[document-cache.ts](../../src/semantic/document-cache.ts). It records a normalized
vector from the model; it is a compatibility sample, not proof of model identity
or scholarly quality.

On a complete hit, `documentVectors` validates stored configuration, entries,
vector norms/width, response-model metadata and anchor. Before network contact,
`SemanticService`'s `allowOffline` callback also validates the complete vocabulary
cache against its current exact key/IDs and the document cache's width,
response-model identity and anchor. Anchor components must agree within 0.000001.
Only then can all requested inputs be returned locally and ranked.

```mermaid
flowchart TD
  A[Eligible exact passage inputs and current settings] --> D[Validate document entries and compatibility metadata]
  D --> C{All inputs plus complete matching vocabulary cache?}
  C -->|Yes| H[Reuse both caches; zero embedding requests]
  C -->|No| L[Live compatibility or missing-vector work required]
  L --> S{Embedding service usable?}
  S -->|No| F[Report semantic fallback; lexical retrieval continues]
  S -->|Yes| P[Embed saved anchor or establish synthetic probe]
  P --> V{Saved model, width and anchor still agree?}
  V -->|Yes| M[Reuse valid entries and embed missing inputs]
  V -->|No| N[Discard incompatible reuse and embed required inputs]
  M --> W[Validate or rebuild vocabulary vectors]
  N --> W
  W --> R[Local similarity ranking and quality gates]
  H --> R
  W -->|Failure| F
  R --> O[Semantic candidates added to lexical baseline]
```

A successful complete-hit path can run with the embedding server stopped or its
model unloaded. Native transport is created lazily and unavailable embedding
credentials do not prevent that hit. Configuration is still validated; discovery,
connection tests and explicit vocabulary rebuilds are separate network actions.
The classification LLM must remain available for its own requests.

If inputs or compatible metadata are missing, the cache does not promise offline
retrieval over a remaining subset. It verifies the saved anchor with the live
model before reuse, comparing dimensions, returned model identity and component
differences within 0.000001. A mismatch discards incompatible document reuse;
vocabulary validation must also pass before vectors are combined. Legacy caches
whose anchor was an actual passage are checked once and migrated to the synthetic
anchor while retaining compatible entries.

After successful live verification, only missing unique passage inputs need fresh
vectors. Vocabulary `validateCache` enforces current ordered IDs and exact key.
`additiveVocabularyCache` can retain unchanged terms only for a strict additive
extension under unchanged configuration and verified model compatibility. Changed
or removed existing terms or configuration changes use the normal rebuild path.
Explicit `rebuild` forces regeneration after establishing a live probe.

Complete offline reuse cannot detect an unannounced server-side model change
behind unchanged configuration: there is no server observation on that path.
Corruption, eviction, absent compatibility metadata, changed settings or vocabulary
inputs can turn a previous hit into live work. Cache validity is a local
compatibility claim under recorded identities, not a guarantee about an unseen
current server. Regenerate/rebuild deliberately after an actual model change.

## Misses, failures and persistence

`SemanticService.prepare` records success, disabled or fallback, plus cache,
request/input/time and per-attachment diagnostics. Connection/authentication,
invalid vectors, model drift, budget exhaustion or incompatible/missing offline
material can cause fallback. The classification pipeline then uses lexical
retrieval, with an explicit semantic limitation. Fallback can change the admitted
candidate set; it is not a successful hybrid run with equivalent recall.
Cancellation is propagated, not converted into ordinary fallback.

A vector cache write failure need not invalidate an already computed in-memory
retrieval result. It is recorded, and later runs may have to compute again.
This is distinct from durable preparation success. Vocabulary and document cache
writes use local adapters and temporary-path replacement; general storage/schema
and recovery details are in [Integration/storage](integration-storage.md) and
[Jobs/history](jobs-history.md).

## Capacity, recency and change detection

[documentVectors](../../src/semantic/document-cache.ts) uses serialized UTF-8
byte accounting, header size and adapter-provided retention overhead to bound
stored entries. Default document capacity is 32 MiB; presets and custom bounds
are defined in [cache-management.ts](../../src/semantic/cache-management.ts).
Vocabulary storage has a separate scope rather than sharing that document limit.

Ordinary document writes sort by persisted recency and retain entries that fit,
with current inputs touched most recently. They may evict older vectors, and even
some current inputs may fail to remain durable when capacity is insufficient.
The current computation can still use its in-memory vectors. A complete hit
updates usage through `touch`; the native
[managedDocumentCache](../../src/zotero/document-cache-storage.ts) writes a
recency/statistics sidecar rather than rewriting all vectors. Sidecar revisions
and file stamps guard association with the payload. Missing/corrupt recency falls
back to insertion order, without rejecting otherwise compatible vectors. The
sidecar uses entry indices/counters, not duplicated source text.

The native retrieval instance captures the configured limit. Changing capacity
affects future instances, and lowering it does not immediately evict entries;
later writes enforce capacity. Local status displays sizes/counts and recorded
compatibility, using valid management summaries where possible. A display summary
is not the full per-publication reuse test.

For lightweight preparation/freshness checks,
[sourceSnapshot](../../src/history/batch-selection.ts) fingerprints attachment
identities, format, labels, availability, modification data and local size/mtime,
not file contents. Metadata fingerprints cover normalized bibliographic metadata.
This can detect known changes without rereading an entire corpus, but cannot
promise detection of a file rewritten with unchanged observed stats. Actual
classification reextracts passages and checks exact input reuse; a preparation
shortcut based on metadata/stats can skip that deeper check. Force regeneration
when the recorded observations are insufficient.

Cache writes/clears advance an embedding-status epoch through
[preembedding.ts](../../src/semantic/preembedding.ts), preventing old preparation
records from being assumed current after cache lifecycle changes. Cache eviction
and stale preparation status do not delete saved classification proposals.

## Standalone preparation and retention

[Phase4Controller.generateEmbeddings](../../src/zotero/phase4.ts) runs extraction
and semantic preparation without classifying or applying tags. It captures
configuration, uses per-publication checkpoints, compares metadata/source and
vocabulary-cache fingerprints, and records counts for newly, previously, partially
embedded, failed and unprocessed publications. Ordinary Generate can use a matching
preparation shortcut; Regenerate bypasses it and removes required inputs from
that read view so they are recomputed.

[retainedDocumentCache](../../src/semantic/preembedding.ts) wraps writes for bulk
preparation. It refuses a write that would omit this publication's required
inputs or lose previously stored inputs under the same compatible key. Existing
vectors remain preserved rather than being evicted to claim success for later
publications. This is stricter than ordinary classification's LRU writes; increase
capacity and rerun if retention is partial.

Complete preparation requires successful semantic processing, persisted required
inputs and vocabulary, no write failure, a complete source snapshot, readable
processed attachment evidence and no incomplete extraction or failed/skipped supported attachment. It also checks that the publication did not change
during work. Metadata-only preparation can therefore be partial even when its
metadata vectors are usable. A job marked completed can contain partial/failed
publications. Recorded preparation metadata and checkpoints are not serialized
classification decisions or automatic guarantees that all vectors survive later
eviction.

[EmbeddingClient.embed](../../src/semantic/client.ts) batches at most 32 inputs
and 24,000 characters per request, with each nonempty input limited to 16,000
characters. Requests time out at 60 seconds. Each client is bounded to 512
requests and 600,000 milliseconds of preprocessing elapsed time, checked before
starting batches. These bounds are independent of the classification request
budget and are not a strict complete bulk-job deadline. The native preparation
path creates services for publications; completed checkpoints survive interruption.

## Five different notions of readiness

| Concept                        | What it establishes                                                                                                  | What it does not establish                                            |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Embedding cache validity       | Exact current inputs/configuration and stored compatibility satisfy reuse checks.                                    | Current unseen server identity or classification correctness.         |
| Recorded embedding preparation | A prior matching preparation/checkpoint was retained under recorded fingerprints/epoch.                              | A fresh scan proving every vector still exists.                       |
| Classification freshness       | Source/configuration/revision comparisons against retained results; see [history](../user-guide/batches-history.md). | Vector presence, live tag state or scholarly correctness.             |
| Model memory consumption       | Server/operator-dependent RAM/VRAM use for loaded models.                                                            | Anything controlled by increasing the plugin's disk cache limit.      |
| Cache disk usage               | Stored vector/text payload and management data bytes, separately from vocabulary storage.                            | Model memory, throughput or number of publications guaranteed to fit. |

The one-model-at-a-time workflow works by retaining complete compatible vectors,
then unloading the embedding model externally before loading the chat model.
The plugin does not orchestrate that server memory transition. See the
[step-by-step workflow](../user-guide/embeddings.md#a-laptop-workflow-with-one-model-loaded-at-a-time).

## Verification and limits

These algorithms are source-inspected. Existing
[offline cache tests](../../tests/offline-semantic-cache.test.ts) exercise complete
zero-network hits, fresh-service simulated restarts, missing-input live checks,
configuration changes, absent compatibility, live model changes and credential-free
native cache-only retrieval. [Document cache tests](../../tests/document-cache-5f.test.ts)
cover exact inputs, corruption and legacy anchors;
[cache management tests](../../tests/cache-management-5f3.test.ts) cover capacity,
persisted LRU, sidecars, byte accounting and local statistics.
[Operational tests](../../tests/operational-8b13.test.ts) cover preparation retention
and checkpoints; [semantic tests](../../tests/semantic.test.ts) cover response
validation and ranking. These fixtures/mocks do not certify arbitrary server
versions, model languages, hardware capacities or real-corpus performance.

Potential future improvements include richer model provenance and evaluated
large-corpus storage/indexing strategies. They are not current guarantees.
[Limitations](../user-guide/limitations.md) and
[troubleshooting](../user-guide/troubleshooting.md) describe present recovery choices.
