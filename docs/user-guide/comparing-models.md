# Comparing classification models

[All documentation](../index.md)

Different models can interpret the same argument differently, retrieve or assess
different candidates, or respond differently within the available context and
processing budgets. Source text, vocabulary and non-model settings can also change
results. Agreement is not proof of correctness; disagreement is not necessarily a
failure. Compare evidence and scholarly scope, rather than choosing the larger set.

## Classify with another model

1. Save and test another connection in [Connections](connections.md). Give it a
   recognizable name and the exact available classification model identifier.
2. Select publications and choose **Classify with another model...** from the item
   menu. For a retained job, the Manager also offers **Classify batch with another
   model...**; selected results have **Classify with another model...**.
3. Choose the alternative saved connection in the prompt. This choice is for the
   new job; the globally active connection stays unchanged. Inspect previous model
   information and the batch-selection summary before running.
4. Complete the new job, then review its proposals. The original saved
   classifications and existing Zotero tags are preserved. Classification alone
   does not apply the alternative tags.

Retained identity can include connection, configured model, backend, endpoint,
date and vocabulary/version. Comparison details also show server-reported revision,
response models and backend fingerprints when recorded. An alias is not a verified
model-weight identity: missing revision or fingerprint information remains unknown.
Use retained history rather than your current active connection to identify a
previous classification. History retention limits how far back you can inspect. Alternative-model preflight
reports whether that connection previously classified none, some or all selected
publications. Its history match includes profile, endpoint, backend and model, not
just a friendly model name. Compatible completed results can be reused unless
you explicitly force reclassification; inspect the planned process/skip counts.

## Inspect saved results

Open the **Classification Manager** and choose **Compare saved classifications…**
(or **Compare saved job…** on a saved history job). In **Batch Classification Comparison**,
choose **Original results** and **Alternative results**, then **Compare saved
results**. This reads local saved results without another model request.
Finished, paused and interrupted jobs can be inspected; not every row is eligible
for consolidation.

The summary and publication details distinguish:

| Display                               | Meaning                                                                                                                                                |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Shared IDs** / Shared               | Terms assigned in both saved results                                                                                                                   |
| **Original-only IDs** / Original only | Terms assigned only in the original result                                                                                                             |
| **New-only IDs** / New only           | Terms assigned only in the alternative result                                                                                                          |
| Assignment origins                    | Available direct, inherited and deterministic counts; inherited agreement may follow from the same relationship rather than independent model judgment |

Search by publication title or creator. Use **Filter comparison dimension** to
restrict the displayed publication rows to those with counts in that dimension;
it does not recalculate a dimension-specific accuracy score. **Significant
differences only** includes rows with unique terms or compatibility limitations.
Here “significant” is a display rule, not a statistical or scholarly significance
test. Agreement is set overlap: shared terms divided by the union of assigned
terms, where available. Two complete empty sets have agreement 1; this says nothing
about whether relevant terms were missed.

Missing, failed or incomplete results are not empty classifications. Inspect their
retained terms and limitations. Different or unknown vocabulary fingerprints,
changed or unverifiable sources/metadata, outdated results, different algorithm or
method settings and missing retained settings restrict comparison/consolidation.
Cross-vocabulary identifiers are kept separate even when their spelling matches.
Restore a compatible configuration and reclassify affected publications when a
controlled comparison is needed; do not treat unavailable overlap as zero accuracy.

![Comparison of two synthetic model jobs shows twenty-seven shared, three original-only and six new-only assignments across three publications.](../assets/screenshots/model-comparison.png)

_The installed comparison interface computes overlap from two compatible synthetic result sets. The 75% agreement is not an accuracy score; no consolidation or tag mutation was performed._

## Consolidate deliberately

First review and explicitly accept the source classifications in both jobs. The
inspection overlap uses saved assigned terms; consolidation uses the accepted
source sets, which can differ after review. No strategy is selected automatically.

| **Consolidation strategy**           | Accepted classifications to retain |
| ------------------------------------ | ---------------------------------- |
| **Keep original classifications**    | Original accepted set              |
| **Use alternative classifications**  | Alternative accepted set           |
| **Merge classifications**            | Union of both accepted sets        |
| **Keep shared classifications only** | Intersection of both accepted sets |

Choose **Entire compatible comparison** or **Selected publications** under
**Consolidation publication scope**. Select **Preview actual Zotero tag changes…**.
The active vocabulary must match the exact source vocabulary; complete compatible
results and unchanged reviewed source state are required. Explicit rejections,
validation conflicts, and hierarchy or implication constraints can block a
consolidation. Shared-only can omit a necessary implied parent; the plugin reports
a conflict rather than silently inventing assignments to complete your chosen set.

The preview opens [Tag Management](review-tags.md), showing actual additions,
owned removals, exclusions, conflicts and preserved existing tags. A strategy is
not permission to clear unrelated manual tags. Review that concrete preview and
confirm there to apply changes. Recovery and conflict-aware undo use the same tag
operation records as other Tag Management work. Source classification histories
remain available; replacing applied classifications does not erase those histories.

## A fictional example

Suppose you classify the fictional publications _Harbour Markets and Municipal
Reform, 1820–1870_ and _Petitions in a Provincial Archive_ with two saved models
using the same vocabulary, sources and analysis settings. The first model proposes
a subject term about markets; both propose a term about urban history. The second
adds an analytical approach that the first omitted. These are illustrative outcomes,
not promised tags or a benchmark.

Inspect the passages supporting the approach: does the publication actually use
it, or merely mention it? Accept the supported proposals in each source result.
Merge only if the resulting accepted set is coherent. For the second publication,
if one job lacked its attachment, fix access and reclassify before interpreting the
difference as a model preference. Keeping only shared terms may lose a defensible
classification just because one model missed it.

## Save, reopen and export

**Save comparison without applying changes** retains a local comparison reference.
Choose it in **Saved comparisons** and use **Reopen saved comparison**. A changed
source reference may require a fresh preview. **Delete saved comparison reference**
removes the reference, preserving source results and tag recovery records. Saved
comparisons pin relevant source history against ordinary retention pruning.

**Export comparison JSON…** and **Export comparison CSV…** include summary,
publication differences, identities and limitations. They can reveal research
subjects, titles and endpoints; inspect before sharing. See
[Reports and statistics](reports-statistics.md) and [Privacy](privacy-security.md).

## Related guides and how it works

See [Review and tags](review-tags.md), [Batches and history](batches-history.md),
[Workflows](workflows.md) and [Troubleshooting](troubleshooting.md).
For technical detail, read
[Tag operations and model comparison](../architecture/tags-comparison.md) and
[Persistent jobs and history](../architecture/jobs-history.md).
