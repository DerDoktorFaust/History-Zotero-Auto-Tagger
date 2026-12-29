# Reports and statistics

[All documentation](../index.md)

Reports describe stored classifications and how processing worked. They do not
measure scholarly accuracy, precision or recall without independently established
ground truth. More tags, higher completion rates or faster processing do not prove
better historical interpretation.

## Open and scope Classification Statistics

Choose **Classification Statistics…** in **Classification** settings or the plugin's
tools. The window has **Library Overview**, **Vocabulary Usage** and **Processing
Performance** areas. Choose **Library**, then **Whole library** or **Use selected
collection**, and use **Refresh Statistics** for a new local snapshot. The collection
must belong to the chosen library. Opening/refreshing statistics makes no model
request. A snapshot can become stale as tags or history change; inspect warnings
and refresh before drawing conclusions.

**Vocabulary usage** chooses the retained vocabulary used to interpret counts;
it does not activate it for classification. Missing records, unavailable ownership
and ambiguous meanings are reported rather than treated as known zeros.

## Vocabulary usage

In **Vocabulary Usage**, use **Search terms**, **Dimension**, **Count source**,
**Sort** and **Unused in this source**. Defaults are a blank search, all dimensions,
**Current tags**, **Most used first**, and unused-only off. Sort also offers
**Least used first** and **Alphabetical**. Select a term for details and publication
navigation, or open **Vocabulary Explorer…**.

| Count source         | Interpretation                                                                                                                             |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| **Current tags**     | Exact matching labels currently on publications; a matching label does not itself prove plugin ownership or unambiguous vocabulary meaning |
| **Saved proposals**  | Latest saved assigned terms, whether or not reviewed or applied; not a count of current Zotero tags                                        |
| **Proven ownership** | Generated assignments with matching current ownership continuity; later ambiguous/manual changes can prevent proof                         |

The distinction helps explain an applied-tag count below a proposal count, or an
existing manual tag that appears in Current tags but not Proven ownership. Conflicting
vocabulary meanings can make labels ambiguous unless exact vocabulary/ID ownership
resolves them. Counts for unused terms refer to the selected source and scope:
unused in saved proposals does not necessarily mean absent from Zotero, and unused
in a collection does not mean irrelevant to the field.

## Processing and model comparisons

**Library Overview** separates retained/current, changed or unknown classifications,
attention/failure information and application state. Historical status is not a
continuous verification of every tag or cache entry.

In **Processing Performance**, filter **Model**, **Connection**, **Batch**,
**Historical vocabulary / version**, **From (inclusive)** and **To (inclusive)**.
Defaults include all recorded values and blank dates. Available measures include
outcomes/completion, attention, processing duration, inference/embedding requests
and cache reuse/miss information. Missing measurements stay unavailable; inspect
the number of observed versus missing records before comparing averages or totals.

Compare models on equivalent publications, sources, vocabulary and method settings.
Duration and request counts depend on available hardware, server loading, caching,
text accessibility and budgets. They are operational observations, not model
rankings or benchmarks. Saved comparison summaries shown here describe their saved
comparison populations independently of performance filters; collection-level
comparison summaries are unavailable. Inspect individual differences in
[Comparing models](comparing-models.md).

## Choose an export

Use the available **Export JSON…** or **Export CSV…** controls for statistics
tables/reports. Inspect the scope and selected area before export. Exporting reads
stored information; it does not rerun classification or apply tags.

| Need                                           | Format and entry point                                                                                                                | Sharing considerations                                                            |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Save classification results/history            | JSON or Markdown from **Export selected results…**, **Export entire batch…**, or Manager **Export Classification History / reports…** | Titles, creators, proposals, explanations and configuration can identify research |
| Preserve model differences                     | **Export comparison JSON…** / **Export comparison CSV…** in the comparison view                                                       | Includes publication rows, identities, overlap and limitations                    |
| Examine usage or operations                    | Statistics JSON/CSV                                                                                                                   | Library/collection scope, term use and processing records can be sensitive        |
| First support report                           | **Export Share-Safe Support Diagnostics…**, including available selected/entire-batch controls                                        | Aggregate allowlisted values; review even these before public sharing             |
| Inspect a failed publication or a batch        | **Export Compact Diagnostics…**; result views also offer selected/entire/need-attention scopes                                        | Private by default; compact does not mean anonymized                              |
| Investigate extraction/model/validation detail | **Export Full Developer Diagnostics…** where previously captured                                                                      | Highest disclosure risk; raw excerpts, responses and traces can be present        |

Share-safe support JSON excludes publication rows, assignments, source evidence,
arbitrary error text and endpoint/profile free text. It retains permitted aggregate
numeric/enum configuration and limited public model information. Review it for
sensitive aggregate information even though it is designed for support sharing.

Compact diagnostic JSON retains per-publication outcome, assignments and diagnostic
measures where available, alongside identifying context; it may include source
excerpts and server addresses. It is useful for determining what was evaluated,
validated or unresolved. It is not a safer substitute for the share-safe report.
Full developer capture is controlled by **Include source excerpts, model responses
and validation traces in developer reports** in Advanced settings, off by default.
Enabling it affects future captured work, adds private stored material and makes
no extra model requests. It cannot recover past traces.

## Historical availability and privacy

Current compact diagnostic projections are retained separately from ordinary
history, including when full developer capture is off. They can survive restart
when storage completed successfully. Legacy or unprocessed publications may have
no compact record; missing, malformed or mismatched records are reported unavailable
without destroying ordinary history. Some request/duration/cache totals can still
come from ordinary history. Missing values are null/unavailable, not inferred zeros;
aggregates cover only available observations. Exports never rerun a job to fill gaps.

Full reports require their previously recorded diagnostic data/sidecars. Restart
does not manufacture it; deleted, unavailable or never captured detail cannot be
reconstructed by switching capture on. History retention also limits availability.
For a reproducible problem requiring more detail, enable capture deliberately and
reproduce on a fictional publication where possible, then inspect before sharing.

CSV has spreadsheet-formula defenses, but that does not remove research identities.
No export extension implies anonymity. Local stores and exports are not encrypted
like saved credentials. See [Privacy and security](privacy-security.md).

## Report a useful public bug

Record plugin and Zotero versions, operating system, the exact action, expected
versus observed behavior, outcome/attention label and whether text was metadata-only,
partial or available. Include relevant nonsensitive budget/response-format settings
and whether semantic retrieval was enabled. Reproduce with an original fictional
publication when possible. Attach a reviewed share-safe support report first.

Do not post tokens, private endpoints, profile paths, unpublished titles, full
history dumps or private attachment text. Review error text and every attachment.
If compact/full detail is needed, prepare a deliberately reviewed/redacted example;
no verified private security-reporting address is currently established. Public
distribution/reporting routes remain a release decision; do not assume an invented
contact route is confidential.

## Related guides and how it works

See [Troubleshooting](troubleshooting.md), [Batches and history](batches-history.md),
[Settings](settings.md) and [Comparison](comparing-models.md).
For technical detail, read
[Reporting and statistics](../architecture/reports-statistics.md) and
[Connections and privacy](../architecture/connections-privacy.md).
