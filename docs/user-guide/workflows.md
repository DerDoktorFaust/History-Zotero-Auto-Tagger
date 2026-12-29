# Recommended research workflows

[All documentation](../index.md)

Use these recipes as routes through the detailed guides. Begin with a small,
representative selection and review proposals against publications before expanding.
Classification saves proposals; applying tags always requires a separate explicit
operation. No universal hardware specification, model ranking or batch throughput
is established.

## A. Install and configure for the first time

**Prerequisites:** a trusted XPI, Zotero within the declared 11.0–11.x range, and a
running trusted OpenAI-compatible chat-completions server with an available model.
**Entry:** Zotero **Tools → Plugins**.

1. Follow [Getting started](getting-started.md) to install the XPI and find settings.
2. In **Connections**, add/name a saved connection, enter the actual server base
   and model identifier, and supply Bearer authentication only if required.
3. Check valid autosave, use **Test Connection…**, inspect the generation result,
   then **Set Active**. Leave optional semantic retrieval off initially.
4. Classify one original fictional publication; inspect and accept supported terms,
   then preview and explicitly confirm additions if appropriate.

**Expected result:** a retained proposal and, only after confirmation, applied tags.
Declared compatibility does not certify every platform/server version. A model list
alone does not establish generation support. See [Connections](connections.md).

## B. Classify a newly acquired publication

**Prerequisites:** a working active connection and bibliographic parent item;
locally readable PDF/EPUB text improves evidence. **Entry:** select the publication
and right-click **Classify with AI**.

1. Check title, abstract and item type; confirm Zotero can open its local attachments.
2. Run the appropriate batch-selection mode, even for one publication.
3. In Manager results, inspect text availability, dimensions, evidence and notices.
4. Review proposals, accept supported terms and use **Apply Accepted Tags** followed
   by the additions preview/confirmation.

**Expected result:** reviewed controlled assignments with a recorded application if
confirmed. A selected child resolves the parent and does not limit extraction to
that attachment. Metadata-only and sampled-text results need particular scrutiny;
image-only PDFs need separately prepared OCR text. See [Classification](classifying.md)
and [Review and tags](review-tags.md).

## C. Classify a large existing library

**Prerequisites:** working configuration, appropriate library/profile backups,
storage and time to review a pilot. **Entry:** a bounded Zotero publication selection
→ **Classify with AI**.

1. Pilot across languages, formats, periods and text conditions. Review successes
   as well as failures before choosing larger groups.
2. Inspect [cache capacity and history retention](settings.md). Export important
   results and prepare embeddings separately if needed.
3. Use **Classify new or changed publications** for incremental work; inspect
   configuration-change inclusion and conservative unknown freshness counts.
4. Monitor the first groups in the Manager; inspect pauses/attention and correct
   causes before retrying affected publications.
5. Review and explicitly apply eligible proposals in manageable groups. Keep enough
   history for later comparisons and recovery.

**Expected result:** sequential durable processing of the selected corpus, with
skipped/reused work distinguished from new results. No safe universal batch size or
completion time is promised. Retention/cache limits affect later reuse. See
[Batches and history](batches-history.md) and [Review and tags](review-tags.md).

## D. Separate embeddings and classification on limited memory

**Prerequisites:** independently configured embedding and classification services,
enough disk capacity for required vectors, and control of model loading in the
server's own interface. **Entry:** semantic settings, then the item-menu embedding
commands.

1. Load the embedding model through its server controls. Check endpoint, model,
   input style/guidance and capacity before **Generate embeddings**.
2. Inspect preparation results and local status. Both required vocabulary and
   exact-passage document caches must be complete and compatible for offline reuse.
3. Unload the embedding model and load the classification model using server
   controls. Keep embedding configuration unchanged; enable meaning-based retrieval.
4. Classify the same publications with compatible passage preparation settings.
   Inspect semantic diagnostics for actual reuse or fallback.

**Expected result:** complete compatible cache hits avoid embedding transport while
classification runs. Partial retention, changed passages or configuration can need
a live embedding server; unavailable embeddings may cause lexical fallback.
**Regenerate embeddings** is an explicit refresh, not a model-memory command. The
plugin does not orchestrate server load/unload. See [Embeddings](embeddings.md).

## E. Use a private-network inference server

**Prerequisites:** a trusted operator, permitted literal private-network endpoint,
network reachability and any required token. **Entry:** **Connections** settings.

1. Enter the actual API base and model; authorize that exact private LAN endpoint
   with **Trust this private LAN endpoint (trust does not encrypt HTTP)**.
2. Prefer supported encrypted transport with valid native TLS verification. Decide
   whether the server may receive selected metadata and excerpts; ask its operator
   about logging, retention and model routing.
3. Test explicitly, then activate the connection. Configure embedding endpoint,
   trust and credentials separately if used.
4. Classify a fictional item first and inspect behavior before sending research.

**Expected result:** requests go to the explicitly authorized server. Trust is not
encryption; plain HTTP exposes text and tokens on the network. Public-cloud and
arbitrary hostname endpoints are outside the implemented connection policy. See
[Connections](connections.md) and [Privacy and security](privacy-security.md).

## F. Recover an interrupted overnight job

**Prerequisites:** retained queue/results, original vocabulary and compatible
execution settings/revision, working credentials and accessible source items.
**Entry:** **Classification Manager → Queue** or saved **History**.

1. Open the interrupted/paused job and inspect its reason and completed rows.
2. Restore the original saved connection, vocabulary, classification/embedding
   settings and endpoint permissions where needed. Check server availability.
3. Use the offered explicit recovery/resume action; use retry for failed/incomplete
   publications after correcting their cause. Pending/retried sources are read again.
4. If compatibility cannot be restored, create a new batch with current settings;
   preserve completed history and inspect changed-source warnings.

**Expected result:** retained completed work remains; eligible pending work continues
only on explicit recovery. Resume does not bypass incompatible revisions or invent
missing sources. Closing Manager alone does not stop a worker. See
[Batches and history](batches-history.md) and [Troubleshooting](troubleshooting.md).

## G. Compare classification models

**Prerequisites:** alternative tested saved connection and retained original results;
keep source, vocabulary and non-model method settings comparable. **Entry:** item
menu **Classify with another model...** or saved-job alternative-model command.

1. Choose the saved alternative for this job; inspect previous identity/preflight.
2. Complete and review both source results without erasing the originals.
3. Open **Compare saved job…**, choose the two result sets and inspect differences,
   dimension filters and compatibility limitations.
4. Save/export the comparison, or choose an explicit consolidation strategy and
   preview actual tag changes. Confirm only a reviewed compatible operation.

**Expected result:** retained parallel classifications and an inspectable comparison;
no tags change merely from comparison. Agreement is overlap, not correctness.
Accepted-source consolidation can differ from displayed assigned-term overlap.
See [Comparing models](comparing-models.md).

## H. Replace or reorganize tags safely

**Prerequisites:** reviewed accepted proposals where needed, appropriate backups,
and a small verified scope. **Entry:** **Tag Management…** or application preview.

1. Distinguish additive application, replacement of proven generated assignments,
   generated-only removal and broader clear actions. Inspect ownership limits.
2. Select the intended operation/scope; for clears, choose exact **Tags to preserve**
   and **Update exclusions and preview**.
3. Read additions/removals, exclusions and conflicts. Broad full-library clearing
   requires the exact library, verified recovery snapshot and typed confirmation;
   its scope includes eligible child items, unlike publication selection.
4. Confirm only the intended changes. Inspect actual tags and recorded outcomes;
   use conflict-aware undo/restore if needed, understanding their boundaries.

**Expected result:** explicit journaled changes with preservation/conflicts reported.
Matching a vocabulary label alone is not proof of generated ownership. Undo does not
force overwrite later manual changes; snapshots are not complete library backups.
See [Review and tags](review-tags.md) and [Privacy](privacy-security.md).

## I. Use an alternative vocabulary

**Prerequisites:** schema-compatible JSON within 8 MiB, scholarly review and an
independent copy. **Entry:** **Classification → Controlled Vocabulary**.

1. **Import JSON…**, correct validation errors and inspect the retained version in
   **Vocabulary Explorer…**, including capability notices.
2. Explicitly **Use Vocabulary**. Check active identity; prepare matching vocabulary
   embeddings if semantic retrieval is used.
3. Classify a representative pilot and review before applying. Preserve prior
   versions needed for history/recovery.
4. Use **Restore Built-in Default** if appropriate; explicitly reclassify to adopt
   changed meanings rather than assuming old tags are translated.

**Expected result:** future jobs use the selected vocabulary. Validation is not
scholarly endorsement; missing chronology/structural capabilities remain limitations.
Different vocabulary fingerprints block compatible consolidation and saved-job
resume. See [Vocabulary](vocabulary.md).

## J. Diagnose an unsuccessful classification

**Prerequisites:** retained result/status and relevant configuration information.
**Entry:** Manager **View results** / saved **Open results**, then individual review.

1. Read the exact outcome, attention reason and evidence availability. Separate
   informational notices from failed/incomplete processing and unresolved issues.
2. Follow the [symptom guide](troubleshooting.md): check generation rather than
   discovery alone, auth/routing, context/output, budgets, source text and embeddings.
3. Correct the identified cause. Retry a transient failure; restore configuration
   for recovery; regenerate incompatible embeddings or explicitly reclassify changed
   sources/poor proposals as appropriate.
4. Export a reviewed share-safe support report first. Use compact diagnostics
   privately for evaluated/unresolved detail; capture full reports before a deliberate
   synthetic reproduction if deeper traces are needed.

**Expected result:** an explained limitation or reproducible problem with a focused
report. Repeated retry cannot repair missing text or incompatible configuration.
See [Reports and statistics](reports-statistics.md).

## K. Upgrade while preserving compatible data

**Prerequisites:** trusted same-identity XPI, release/compatibility notes and a backup
covering library and relevant profile-local plugin files. **Entry:** **Tools → Plugins**.

1. Record current version, active connections/vocabulary and unfinished work. Export
   important history as a supplementary record.
2. Install the supported newer XPI; restart if requested. Current automatic updates
   are disabled; a public distribution/update policy remains a release decision.
3. Verify version/settings, retained history/vocabulary and cache status. Check
   queue compatibility before choosing explicit recovery.
4. If an algorithm or stored identity changed, preserve old history and start a new
   compatible job as directed rather than bypassing guards or resetting the profile.

**Expected result:** compatible same-identity upgrades retain profile-local stores
and Zotero tags; replacing the XPI itself does not clear them. Arbitrary upgrades,
downgrades and complete cross-version restoration are not certified. Sync is not
proof of a backup of plugin files. See [Getting started](getting-started.md),
[Batches and history](batches-history.md) and [Privacy](privacy-security.md).

## Related guides and how it works

Use [Settings](settings.md) for exact bounds and effects and
[Limitations](limitations.md) for evidence boundaries. The
[Architecture overview](../architecture/overview.md) follows one publication through
the pipeline. For workflows A/B/J, see [Documents and evidence](../architecture/documents-evidence.md)
and [Classification](../architecture/classification.md); for D,
[Embeddings and caches](../architecture/embeddings-caches.md); for I,
[Vocabulary and retrieval](../architecture/vocabulary-retrieval.md). For C/F, read
[Jobs and history](../architecture/jobs-history.md); for G/H,
[Tags and comparison](../architecture/tags-comparison.md); for E/J,
[Connections and privacy](../architecture/connections-privacy.md) and
[Reporting](../architecture/reports-statistics.md); for K,
[Integration and storage](../architecture/integration-storage.md).
The [architecture index](../architecture/index.md) supplies the full reading order.
