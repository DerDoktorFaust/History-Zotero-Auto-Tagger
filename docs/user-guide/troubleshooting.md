# Troubleshooting and FAQ

[All documentation](../index.md)

Start with the exact outcome and attention reason in the Classification Manager,
then inspect the publication result. **Completed with notices** can describe a
usable proposal with an ordinary limitation. **Completed with unresolved issues**
calls for scholarly review; **Incomplete** or **Failed** indicates processing did
not finish adequately. None of these labels certifies or disproves historical
correctness. Classifications are proposals until explicitly applied.

The tables below identify when to retry, adjust settings, restore a compatible
configuration, regenerate vectors, reclassify or inspect reports. Preserve useful
history and original source files while investigating.

## Installation and connections

| Symptom                                 | Check and action                                                                                                                                                                                                                                                                                    |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Plugin does not install or appear       | Use a trusted `.xpi`, check the declared Zotero 11.0–11.x range and enabled state in Tools → Plugins; follow host restart prompts. Check actual installed version. Do not rename a ZIP or assume every platform/version was tested. See [Getting started](getting-started.md).                      |
| Model server unreachable                | Start the server through its own controls; confirm the actual port/base and permitted loopback/private LAN literal address. For LAN, check reachability, exact endpoint trust and valid TLS where used. **Test Connection…** explicitly. Retry after restoring availability, not indefinitely.      |
| Incorrect endpoint or model             | Enter the API base, not a chat-completions operation URL. Check exact available model ID via **Find Models…** or server configuration; do not enter a display title blindly. Confirm edited versus active connection.                                                                               |
| Authentication failure                  | Check None versus Bearer token, token permission/expiry and endpoint binding. Changing provider/address/auth mode forgets the prior token. Enter the correct token for this endpoint; blank retains a saved token. Embedding credentials are separate. Do not post secrets in reports.              |
| Discovery succeeds but generation fails | A listing is not a completion test. Inspect the lightweight inference result, available/loaded chat model, endpoint routing, server logs privately and generation support. Listed embedding-only models cannot classify.                                                                            |
| Unsupported response format             | Try **Automatic (recommended)** first. If a known server incompatibility remains, use **Plain JSON compatibility** or the supported mode and retry a small case. Strict mode needs server schema support; plain mode still needs valid structured JSON.                                             |
| Context exceeded or output truncated    | Match **Available model context (tokens)** to actual loaded server capacity; never claim more than it supports. Check **Maximum response length (tokens)** and server limits. More output leaves less input room. Reducing review batch size can reduce per-request demand but needs more requests. |
| Slow response / request timeout         | Check server loading and responsiveness. Raise **Wait for each response (seconds)** only if legitimate slow responses need more time within other limits. A larger timeout cannot repair a wrong endpoint or malformed response.                                                                    |

See [Connections](connections.md), [Settings](settings.md) and
[Privacy](privacy-security.md) for endpoint restrictions and token behavior. No
routine fix requires removing all credentials or resetting a Zotero profile.

## Source text and model output

| Symptom                                     | Check and action                                                                                                                                                                                                                                                                                                                                                          |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Missing/inaccessible attachment             | Confirm Zotero can open the local PDF/EPUB and its linked path is accessible. Download through your normal authorized Zotero workflow if appropriate; the plugin does not fetch missing files. Correct access, then reclassify to use new text.                                                                                                                           |
| PDF extraction is sparse or fails           | Inspect evidence/source notices. A readable-looking PDF may have no usable embedded text, or extraction may fail. Prepare a usable text/OCR version separately where authorized, then reclassify. Retrying unchanged image-only input does not add text.                                                                                                                  |
| EPUB extraction problem                     | Confirm a valid local readable EPUB; inaccessible, malformed, protected or unsupported content can restrict extraction. No DRM removal is provided. Check the extracted-evidence notices and privately inspect diagnostics if needed.                                                                                                                                     |
| Image-only PDF                              | OCR is not implemented. Use separately prepared searchable text before reclassification; a title and scanned pages alone do not supply the missing evidence.                                                                                                                                                                                                              |
| Metadata-only classification                | Check actual attachment availability, type and extraction. Current classification is unattended even for one publication; the Ask extraction setting does not prompt in that path. Metadata-only is supported but limited. Improve metadata or accessible text and reclassify; do not interpret missing full-text support as proof the proposal is wrong.                 |
| Processing time or request budget exhausted | Inspect which stage and candidates remain unresolved. Increase the identified budget within allowed bounds only when justified; consider fewer simultaneous candidates or Balanced depth. Embedding preparation has separate limits. No setting promises a strict end-to-end ceiling.                                                                                     |
| Malformed/incomplete model responses        | Bounded validation/retries may already have run. Check structured-response support, output truncation, context and expected decisions. Correct the cause and retry. Repeated failures on a small synthetic case with supported settings merit a bug report.                                                                                                               |
| Completed with warnings/notices             | Read each reason. Partial evidence or lexical fallback can be ordinary notices; inspect proposals rather than treating every notice as fatal. Unresolved scholarly issues require review and are distinct from infrastructure failure.                                                                                                                                    |
| Significant classification failure          | Inspect attention reason and compact diagnostic availability. Resolve missing service/text or exhausted budget first; retry the affected publications, not all successes. If reproducible after correction, report a software bug with a synthetic example.                                                                                                               |
| Unexpected/missing tags                     | First distinguish saved proposals, accepted terms and actual applied Zotero tags. Inspect review decisions, evidence, dimensions, inherited terms, application exclusions and conflicts. The model can miss terms or overinterpret incidental mentions. Reject unsupported terms; reclassify if sources/settings change, and deliberately preview/apply accepted changes. |

Representative passage selection is not an exhaustive read. More budgets, Thorough
depth or more semantic candidates can increase work without improving accuracy.
For scholarly misclassification, check the work itself and vocabulary scope before
assuming a software fault. See [Classification](classifying.md),
[Review and tags](review-tags.md) and [Limitations](limitations.md).

## Embeddings and cache readiness

| Symptom                              | Check and action                                                                                                                                                                                                                                                                                           |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Embedding server unavailable         | Check its separate endpoint, trust, model and token; use **Test Embedding Connection** explicitly. Complete compatible vocabulary and document hits can avoid transport; missing/partial hits need a live service and can fall back to lexical retrieval. Inspect semantic diagnostics.                    |
| Compatibility failure                | Restore the endpoint/model/input style/guidance that produced the vectors, or prepare new compatible vectors deliberately. A changed model behind the same alias can require regeneration even though the visible identifier is unchanged.                                                                 |
| Unexpected cache misses              | Check exact passage text/selection and extraction changes, model/endpoint/input style/instruction, active vocabulary partition and ordinary eviction. A history label is not a cache scan. Context changes can change selected passages without directly changing vector identity.                         |
| Document cache too small             | Inspect preparation's partial/retention notices and available storage. Increase **Document cache capacity** to a practical disk allowance, then prepare remaining work. Bulk preparation refuses writes that cannot retain its set; a small allowance cannot promise offline readiness for a large corpus. |
| Vocabulary changed                   | Prepare the matching vocabulary cache for the selected exact vocabulary. Document vectors may remain reusable if exact text and embedding settings match. Importing alone does not activate the vocabulary.                                                                                                |
| Embedded status but no offline reuse | Embedded records preparation history. Check current local status and both required caches, compatibility and capacity. Regenerate only when needed; offline complete hits cannot detect an undisclosed server model swap.                                                                                  |

**Regenerate embeddings** refreshes selected preparation explicitly. Cache-clearing
commands delete vectors from the named cache and require later preparation for
semantic reuse; document clear also invalidates readiness status. They preserve
saved classifications/tags but are not routine first troubleshooting steps. Increasing
capacity neither preallocates model RAM nor immediately enlarges a running batch's
captured limit. See [Embeddings](embeddings.md) and [Settings](settings.md).

## Jobs, history, comparisons and tags

| Symptom                                        | Check and action                                                                                                                                                                                                                                                                                                                                              |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Job paused or interrupted                      | Open Manager Queue/History and read the reason; automatic pause can protect against repeated infrastructure/storage failures. Correct the cause and explicitly resume/recover. Closing the Manager alone does not stop the worker.                                                                                                                            |
| Resume reports incompatibility                 | Restore original connection/configuration, vocabulary fingerprint and current credentials. A changed algorithm revision requires a new batch. Do not bypass guards or assume changing diagnostic capture alone fixes compatibility. Completed results remain retained.                                                                                        |
| Previously classified publications are skipped | Inspect preflight mode, source/configuration freshness, include-configuration option and previous connection identity. Choose an appropriate change/retry mode; use **Force reclassification of every selected publication** only deliberately. It is reset rather than retained.                                                                             |
| Retry omits completed unresolved results       | Enable **When retrying, include completed classifications with unresolved scholarly review issues** if that is the intended scope; it is off by default. Read the reason before rerunning.                                                                                                                                                                    |
| Status disagrees with expectation              | Classified is not Tagged; Embedded is not guaranteed current cache coverage; historical Tagged is not an audit of later manual edits. Inspect actual tags, application history, current local cache status and saved results. Refresh local/statistics views.                                                                                                 |
| Comparison incompatible                        | Read row limitations: vocabulary, metadata/source identity, method/algorithm, stale or incomplete results and retained settings. Missing results are not empty sets. For consolidation, review/accept both sources and use the exact active vocabulary. Restore compatible conditions or explicitly reclassify; do not force identifiers across vocabularies. |
| Tag application excludes a publication         | Inspect access, freshness, completion, unresolved/uncertain review, explicit rejections and ownership checks. Correct and review before a fresh preview; do not clear tags to get past a conflict.                                                                                                                                                            |
| Undo/restore reports conflicts                 | Later or ambiguous tag changes are preserved. Inspect operation history and actual state; undo is not a forced library rollback. Recovery snapshots restore recorded assignments with type/conflict guards, not entire libraries. Resolve deliberately rather than overwriting manual edits.                                                                  |
| Old reports/history unavailable                | Check retention and whether diagnostics were captured. Missing/malformed sidecars do not mean ordinary history was erased. Retrospective full traces cannot be generated by toggling capture; inspect availability and reproduce synthetically when appropriate.                                                                                              |

See [Batches and history](batches-history.md), [Comparison](comparing-models.md),
[Vocabulary](vocabulary.md) and [Review and tags](review-tags.md). Broader tag clears
remove assignments within their stated scope and require verified preview/recovery
and confirmation; read those consequences before any such operation. Deleting local
stores, resetting profiles and removing credentials are not routine recovery steps.

## Which diagnostic report should I use?

Start with a reviewed **Share-Safe Support Diagnostics** report for support. Use
**Compact Diagnostics** privately to inspect per-publication evaluation, assignments,
unresolved decisions and available processing measures. It can identify research
and contain sensitive excerpts/context. **Full Developer Diagnostics** provides
previously captured raw source/model/validation detail; capture is off by default
and must be enabled before reproduction. Legacy/unprocessed jobs can lack compact
records, and unavailable measures are not zeros. Export does not rerun inference.
See [Reports and statistics](reports-statistics.md) for formats, availability and a
public bug-report checklist. Never attach an unreviewed history/compact/full dump.

## Will upgrading or reinstalling lose data?

Compatible same-identity XPI replacement keeps profile-local settings, credentials,
vocabularies, caches, histories, queues, comparisons and operation records outside
the plugin package. Tags remain Zotero data. Persistence is not a guarantee of
arbitrary upgrade/downgrade or queue compatibility. Read release notes, retain a
proper library/profile backup and inspect compatibility before resuming. Reinstall
is not a cache-clearing operation, and sync is not proof of a plugin-file backup.
Install version 1.1.1 manually to enable Zotero’s plugin updater.
See [Getting started](getting-started.md)
and [Upgrade workflow](workflows.md#k-upgrade-while-preserving-compatible-data).

## Related guides and how it works

See [Settings](settings.md), [Workflows](workflows.md) and
[Privacy and security](privacy-security.md). For source-level detail, see
[Documents and evidence](../architecture/documents-evidence.md),
[Classification](../architecture/classification.md) and
[Embeddings and caches](../architecture/embeddings-caches.md),
[Connections and privacy](../architecture/connections-privacy.md),
[Persistent jobs and history](../architecture/jobs-history.md) and
[Tag operations and comparison](../architecture/tags-comparison.md).
