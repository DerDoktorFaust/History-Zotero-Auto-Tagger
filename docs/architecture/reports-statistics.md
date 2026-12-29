# Reporting and statistics architecture

[All documentation](../index.md)

This guide describes 0.8.19 retained results, diagnostic projections and local
statistical aggregation. Use [Reports and statistics](../user-guide/reports-statistics.md)
for export choices, [Privacy and security](../user-guide/privacy-security.md) for
sharing decisions and [Comparing models](../user-guide/comparing-models.md) for
paired-result workflows.

## Results, history and collection boundaries

[Proposal](../../src/classification/pipeline.ts) represents classification output:
controlled assignments, evidence/validation/coverage, model and timing/request
observations, semantic/admission diagnostics and optional detailed capture.
[BatchEntry](../../src/batch.ts) adds stable publication identity, processing
status, attempts/times, review decisions and application state.
[HistoryEntryInfo/compactBatch/historySummary](../../src/history/records.ts) retain
the ordinary result and indexing projection while removing large working data.
This compaction is different from the separately versioned compact diagnostic
schema. A retained result can exist without a full trace, and older results may
lack compact diagnostic companions.

[captureCompactDiagnostics](../../src/classification/compact-diagnostics.ts)
collects a bounded per-publication account during classification: candidate
retrieval/admission/offering/adjudication outcomes, deterministic/withheld/inherited
assignments, dimension resolution, metrics and deduplicated evidence references.
It runs independently of the optional full developer-capture setting. Candidate
outcomes distinguish retrieved-but-not-admitted, admitted-but-not-adjudicated,
rejected/uncertain, validation-withheld, resource-unresolved and assigned paths;
they are not all synonyms for model rejection.

[compact-schema](../../src/classification/compact-schema.ts) defines the runtime
allowlist and decoder shapes. The public
[compact diagnostic JSON Schema](../compact-diagnostics-v1.schema.json) documents
the report envelope and schema version 1; it is not the schema for all history
files or the share-safe report. Unknown-version/malformed records and unexpected
fields are rejected rather than passed through as trusted diagnostics. Bounded
excerpts/rationales and explicit omission counts preserve a useful account
without claiming a complete source/transcript archive.

Full developer capture retains deeper extraction, intermediate classification and
raw model-exchange material for debugging. Its collection depends on the captured
diagnostic preference. Formatting helpers in
[classification diagnostics](../../src/classification/diagnostics.ts) present
document/proposal/candidate detail; they are not an independent scholarly evaluator.

## Three diagnostic report types

| Type                               | Purpose and content                                                                                                                                                                                                                  | Persistence and intended audience                                                                                                                                                                                                                  |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Share-safe support report          | Aggregate completion/error categories, bounded configuration, metric availability/totals and fixed-dimension coverage. No publication rows, assignments, evidence, arbitrary keys/errors or endpoints. Custom model IDs become null. | Constructed on demand by [shareSafeDiagnosticReport](../../src/share-safe-report.ts) from ordinary results and available compact companions. Intended as the first reviewed support attachment; it is not an anonymized copy of a private report.  |
| Compact classification diagnostics | Structured candidate decisions and provenance, publication/attachment identity, bounded source excerpts, assignments, dimensions, configuration and metrics.                                                                         | Captured during current classification even with full capture off; separately persisted sidecars are read on demand. Intended for private research inspection and deliberately reviewed technical diagnosis. Contains sensitive research material. |
| Full developer diagnostics         | Detailed traces, prompts/responses, extraction and intermediate state where previously captured.                                                                                                                                     | Optional capture and separate full sidecars; export requires retained data. Intended for private developer investigation. Cannot be recreated from compact history after the fact.                                                                 |

[connections/privacy](connections-privacy.md#report-boundaries) explains the actual
support allowlist. Its outputs are newly constructed fixed keys, enums, constrained
versions, bounded numbers/booleans and constant notices. Compact/full data is never
fed into a generic anonymizer and declared safe. Credential fields are excluded
from execution snapshots and diagnostic projections; `safeJSON` in
[batch-reports](../../src/batch-reports.ts) additionally omits recognized secret/
header keys. Free source text can itself contain sensitive information. Key
filtering, text bounds and ordinary JSON serialization do not guarantee privacy
of every arbitrary string.

## Persistence, legacy availability and exports

[nativeBatchStorage.saveCompact/saveQueue](../../src/zotero/batch-storage.ts)
writes a compact companion before the ordinary publication commit. Two bounded
slots alternate; the result stores version, slot and fingerprint. Retrieval
validates schema, publication identity and fingerprint, so an interrupted newer
write does not replace the companion referenced by an older committed result.
Full traces use separate per-publication or legacy batch diagnostic sidecars.
Summary listing does not load those payloads. After a successful checkpoint,
large working text/exchanges can be released from memory while explicit detail
remains separately retrievable. Job pruning/deletion removes its companions too.
See [storage](integration-storage.md) and [jobs/history](jobs-history.md).

Older, unprocessed, pruned, missing, corrupt or identity-mismatched records may
have no usable diagnostic projection. Exports report unavailability and do not
run inference to invent missing decisions. Ordinary retained proposal/history can
supply some request, timing and embedding-cache observations. It cannot supply
candidate judgments or full model exchanges that were not retained. Successful
restart retrieval is conditional on valid durable companions, not a promise that
every historical field exists.

[compactDiagnosticReport](../../src/compact-report.ts) supports single, selected,
entire-batch and significant-attention scopes. It streams a JSON envelope and one
publication diagnostic at a time, then a trailing summary. Availability counts
accompany totals; null means unavailable, while measured zero remains zero.
Whole-job elapsed time is identified separately from metrics for an exported
subset. The share-safe generator aggregates sequentially but yields one final
JSON object; it is not a per-publication disclosure stream.

The controller's [export actions](../../src/zotero/phase4.ts) keep ordinary
classification history, share-safe, compact and full developer exports distinct.
[jsonReport/markdownReport](../../src/batch-reports.ts) generate ordinary retained
batch/history views; full developer export loads available full sidecars and
refuses to claim detail if none was retained. History reports can contain private
publication information even without full traces. Bootstrap's file-picker export
adapter consumes iterable chunks using overwrite for the first chunk and append
for later chunks. This bounds some serialization work; it does not make every
report generator constant-memory or export-file creation atomic. An interrupted
export can leave an incomplete destination file.

## Local statistics and three different usage counts

[StatisticsService](../../src/statistics/service.ts) combines a chosen library or
collection scope with ordinary retained history and ownership through
[statistics-source](../../src/zotero/statistics-source.ts). It reads references,
metadata/source observations and native tags, streams ordinary history records
without loading full diagnostics, and builds cached aggregates. Zotero/history/
ownership/vocabulary notifications mark the snapshot dirty; explicit refresh
recalculates. Refresh is deferred while classification/tag processing is active.
No classification or embedding service is needed for this local calculation.

[vocabularyUsage](../../src/statistics/model.ts) separates:

- **Actual:** current native tag membership associated with vocabulary labels.
  Matching labels alone do not prove generated ownership; ambiguous labels are
  disclosed instead of arbitrarily choosing one term identity.
- **Proposed:** assignments in the latest retained relevant classification,
  attributed to exact retained vocabulary fingerprints and term IDs. They can
  remain unapplied and history pruning can change this population.
- **Owned:** current assignments supported by valid plugin ownership, compatible
  current state and exact vocabulary/term identity. A pre-existing matching tag
  does not become generated merely because it appears in a proposal.

Scope, active/retained vocabulary and available observations matter. Missing tags,
ownership or ordinary history produce warnings/unknowns, not proof of zero use.
Application status requires recorded confirmation plus current accepted-tag
presence; tag presence alone cannot reconstruct its origin. Catalog identity lets
older proposals be interpreted without relabeling them as the current vocabulary.

## Activity, coverage and performance

[StatisticsFilters](../../src/statistics/types.ts) and
[performanceRows/performanceSummary](../../src/statistics/model.ts) filter activity
by batch, model, connection, vocabulary fingerprint and inclusive date range.
Vocabulary usage separately supports text, dimension, sorting, unused terms and
actual/proposed/owned views. Performance filters do not rewrite current library
tag counts into a historical snapshot. Comparison summaries have their own paired
population and are not automatically recalculated by every performance filter.

Activity counts classification attempts/processed rows and jobs; repeated
classifications can exceed unique publications. Completion/failure, partial,
skipped, pending, unprocessed and attention categories describe processing state.
Coverage describes the share of scoped publications with retained classifications,
their freshness/unknown state, or recorded dimension/candidate resolution. It
does not measure how many genuinely relevant scholarly concepts were found.

Computational performance includes available processing time, average/median,
inference/embedding request counts, vector hits/misses and avoided requests.
`metric` records value, available count and missing count; unavailable populations
do not become measured zeros. Cache hit rate uses paired observations with both
hits and misses, avoiding division across different missing-data populations.
Timing, active time and job wall time have different boundaries and are not a
hardware benchmark or guaranteed throughput. Informational notices and significant
attention remain separate from operational failure.

Applied-tag usage is current/recorded library state, distinct from classification
activity, proposal coverage and computational performance. None of these is
scholarly correctness. There is no ground-truth precision/recall evaluation in
this statistics path, and model agreement is not a substitute.

## Statistical and comparison export boundaries

[statisticsReport/exportStatistics](../../src/statistics/export.ts) produce JSON
or CSV with scope, calculation time, stale flag, filters, vocabulary, overview,
usage/performance/availability and available comparison summaries. CSV yields
rows; JSON serializes the assembled report. Export retains sensitive identities
where part of the chosen report and is not the share-safe projection.

[exportComparison](../../src/comparison/model.ts) produces JSON/CSV with source
identities, stable term sets, agreement, limitations and summaries. It omits full
source text and credentials by construction but includes titles, keys, model/
connection identity and research associations. Statistics and comparison CSV
cells quote/double embedded quotes and prefix strings beginning with `=`, `+`,
`-`, `@`, tab or carriage return with an apostrophe to reduce spreadsheet formula
interpretation. This implemented rule is not a universal guarantee across all
spreadsheet import settings. [Tags/comparison](tags-comparison.md) describes
eligibility and retained references.

## Evidence and limits

[Compact diagnostic tests](../../tests/compact-diagnostics-7a.test.ts) cover schema
parity, bounded evidence, missing legacy data, restart companions, failed writes,
alternating-slot consistency and large synthetic streaming exports.
[Support projection tests](../../tests/security-8c11.test.ts) exercise malicious/
unusual nested values without forwarding private strings or arbitrary errors.
[Statistics tests](../../tests/statistics-7c.test.ts),
[history tests](../../tests/history-5h.test.ts) and
[model comparison tests](../../tests/multi-model-7d.test.ts) cover population,
missing metrics, ownership, export and compatibility distinctions. Source and
synthetic/mocked tests establish those contracts, not universal anonymization,
native export reliability on every system or scholarly accuracy.
