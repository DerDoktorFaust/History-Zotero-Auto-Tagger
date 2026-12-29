# Settings reference

[All documentation](../index.md)

Open Zotero **Settings → History Zotero Auto-Tagger**. The sections are **Overview**,
**Connections**, **Classification**, **Semantic Retrieval** and **Advanced**.
Defaults here are developer-selected starting values, not tested hardware advice.
Saved/migrated connections can retain older valid choices. A classification model
and a working connection are required; semantic retrieval and developer capture
are optional. Hardware and server capabilities determine usable capacity.

Valid values save automatically, usually after a short text-entry delay (about
450 ms), on leaving the field, or immediately for selectors/checkboxes. Invalid
values leave the last valid saved value in place and show feedback. There is no
separate Save button. Opening the pane, browsing tabs and saving settings do not
contact a server. Explicit discovery, tests, cache rebuild and processing commands
can do so.

## Timing, credentials and compatibility

The **Classification** and per-profile **Advanced** controls edit the connection
selected by **Edit a saved connection**, even if that connection is not active.
Use **Set Active** separately. New jobs capture their settings; changing settings
does not change a running job or rewrite saved proposals. Saved queue recovery
compares its original execution configuration, vocabulary and algorithm revision.
Restore compatible settings or explicitly create a new job. A different saved
connection for an alternative-model job need not change global activation.

Token inputs never display the saved secret. Blank means retain, not delete.
Changing inference provider, address or authentication mode forgets that profile's
token; the embedding address/authentication has its own token binding. Valid new
tokens save encrypted; already captured running credentials may remain in use.
Duplicating a connection clears trust and does not copy its saved token.

In the tables, **Profile** means future jobs using the edited connection;
**Embedding** means future jobs capturing global embedding settings; **Job** means
future jobs capturing global classification settings; **Local** means the stated
management/display action. Running snapshots remain captured. **Both vector
caches** means the change makes old vocabulary/document vectors incompatible,
without necessarily deleting their bytes. **Vocabulary vectors** means activation rechecks vocabulary input compatibility;
changed term inputs use a different partition, while unchanged inputs can reuse
compatible vectors. Exact-text document reuse can remain valid. **Unchanged**
means vector identity is unaffected, although future classifications can change.
There is no inference-response cache: saved classifications are history.

Model/profile, vocabulary, candidate admission and semantic configuration changes
can count as configuration changes in change-aware batch selection. Credentials,
retention, cache capacity and display/capture choices are not source changes.
Freshness checks and queue-resume compatibility are separate; not every freshness
change blocks recovery. Interactive extraction and diagnostic capture changes alone
do not block batch resume; saved execution retains its capture flag.

## Overview

**Refresh Local Overview** refreshes local stored status. **Local cache
compatibility** and **Explicit connection checks** distinguish local evidence from
session-only explicit test results. They do not perform background model tests.
Use [Connections](connections.md) or [Embeddings](embeddings.md) for explicit checks.

## Connections

| Setting                                                           | Default and allowed values                                                                                           | Purpose and trade-offs                                                                                                                                                                                            | Takes effect; vector compatibility                                                  |
| ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| **Edit a saved connection**                                       | Initial migrated local connection; any retained profile                                                              | Chooses editing target only; Set Active selects use.                                                                                                                                                              | Local selection; Unchanged                                                          |
| **Connection name**                                               | LM Studio / Basalt / OpenAI-compatible according to preset; trimmed nonempty, ≤100 characters, no control characters | Human-readable profile label. Rename is not endpoint/model change or token deletion.                                                                                                                              | Profile; Unchanged                                                                  |
| **Server type**                                                   | LM Studio; LM Studio, Basalt, Generic OpenAI-compatible                                                              | Provider compatibility identity; suggested addresses differ. Changing provider invalidates its token; presets do not establish vendor/version certification.                                                      | Profile; Unchanged                                                                  |
| **Server address**                                                | LM Studio `http://127.0.0.1:1234/v1`; Basalt port 8080; generic port 8000                                            | HTTP(S) loopback or explicit private LAN address; ≤2,048 characters; normalized base, no userinfo/query/fragment/ambiguous path or operation suffix. Private LAN needs exact trust. Address change forgets token. | Profile; Unchanged (classification URL is not embedding URL)                        |
| **Trust this private LAN endpoint (trust does not encrypt HTTP)** | Untrusted/unset; boolean bound to normalized endpoint                                                                | Authorizes that LAN destination; neither TLS nor global network permission. Removing trust can make saved configuration invalid/unusable.                                                                         | Profile; Unchanged                                                                  |
| **Authentication**                                                | None; None or Bearer token                                                                                           | Bearer requires a saved token for the profile endpoint. Changing mode forgets previous token.                                                                                                                     | Profile; Unchanged                                                                  |
| **New API token**                                                 | Empty input; token absent initially; ≤4,096 characters and validated Bearer syntax, no spaces/newlines               | Blank retains saved token; new value encrypted in profile. Forget Saved Token deletes. Auth must be Bearer.                                                                                                       | Token store immediately on valid save; captured running token may remain; Unchanged |
| **Classification model**                                          | Empty; trimmed ID ≤500 characters without control characters; required to classify                                   | Type ID or choose discovery result. Model must actually serve completions; listed is not loaded/tested. Server model availability/loading remains the operator’s responsibility.                                  | Profile; Unchanged                                                                  |

**Add…**, **Duplicate…**, **Delete…** manage saved connections. Delete removes the
selected profile and its token, so preserve a connection required for saved-job
recovery. **Set Active** changes future ordinary job selection. **Forget Saved
Token** explicitly deletes that profile's saved secret; it does not clear history
or vector caches. Reenter a valid token when authentication is required.

**Find Models…** explicitly lists server models. **Test Connection…** can perform
a synthetic generation check with permission. Discovery success does not establish
generation compatibility or classification quality. See [Connections](connections.md).

## Classification

### Controlled Vocabulary

| Setting                 | Default and allowed values                                       | Purpose and trade-offs                                                                                                                       | Takes effect; vector compatibility                          |
| ----------------------- | ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| **Retained vocabulary** | Built-in 0.2.2 initially; retained validated imports or built-in | Selects inspection/action target. Use Vocabulary explicitly activates; Import JSON… does not. Restore Built-in Default reactivates built-in. | Job; Vocabulary vectors checked on activation, not browsing |

**Vocabulary Explorer…** and **Classification Statistics…** inspect local data.
**Import JSON…** validates and retains an import (maximum 8 MiB) without activating
it. **Use Vocabulary** explicitly activates the selected retained version;
**Restore Built-in Default** reactivates the built-in version. **Export JSON…**
writes the selected version. **Remove Imported Vocabulary** removes an import from the selection list and
returns to built-in if that import was active. Its source remains available for
historical resolution; this is not secure erasure. Export before removal if you
need to select that version again. These
actions do not translate existing applied tags. See [Vocabulary](vocabulary.md).

### Publication analysis and model capacity

| Setting                                            | Default and allowed values              | Purpose and trade-offs                                                                                                                                                                                                                 | Takes effect; vector compatibility                                          |
| -------------------------------------------------- | --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| **Analysis depth**                                 | Balanced; Balanced or Thorough          | Thorough increases lexical candidate allowances (subject/concept 10→14, other dimensions 5→7) and the resulting candidate inventory; may spend more context/requests/time. Existing budgets still limit work; not a quality guarantee. | Profile; Unchanged                                                          |
| **Wait for each response (seconds)**               | 90; integer 10–600                      | Higher permits slower responses before timeout; lower fails slow requests sooner. Interacts with total time and cancellation.                                                                                                          | Profile; Unchanged                                                          |
| **Maximum requests for each publication**          | 5; integer 2–64                         | Higher permits more classification passes/retries; lower can leave unresolved/unreviewed candidates. Discovery/test and embedding operations are separately bounded.                                                                   | Profile; Unchanged                                                          |
| **Processing time for each publication (seconds)** | 240; integer 20–1,800                   | Higher permits more classification processing; lower can stop coverage. Embedding preprocessing has a separate budget; this is not an exact end-to-end wall-time ceiling.                                                              | Profile; Unchanged                                                          |
| **Available model context (tokens)**               | 8,192; integer 4,096–131,072            | Must reflect server capacity; higher expands prompt/passages/candidate room, lower forces tighter packing. Raising UI value does not enlarge the actual model context. Output must be ≤half.                                           | Profile; Unchanged; changed passage selection can need new document vectors |
| **Maximum response length (tokens)**               | 1,400; integer 256–8,192 and ≤context/2 | More output room can reduce truncated responses but leaves less input space; lower can truncate JSON/decisions. Actual server output/reasoning behavior varies.                                                                        | Profile; Unchanged; changed passages may cause misses                       |

Loaded context capacity is the total context the server actually makes available,
including prompt, evidence and output. **Available model context (tokens)** must
reflect that capacity; never set it above the server's supported/loaded allocation.
Raising the field cannot allocate server memory. **Maximum response length (tokens)**
is a generation/output allowance, not extra input context. Longer output leaves
less prompt room and may still be truncated by the server's own limits or reasoning
behavior. Context/output validation is coupled: output must be at most half the
configured context.

**Wait for each response (seconds)** bounds individual waits. **Maximum requests
for each publication** bounds classification passes and bounded retry work.
**Processing time for each publication (seconds)** limits classification processing;
extraction and embedding preparation are separate stages, with separate embedding
budget handling. Storage, preparation and requests mean this is not a strict
whole-operation wall-clock ceiling. Increasing requests without sufficient time,
or increasing candidate count without output/context capacity, may not help.

**Balanced** has lexical allowances of 10 for subjects/concepts and 5 for other
dimensions; **Thorough** raises these to 14 and 7. More candidates create more work,
not guaranteed better assignments. Representative evidence remains bounded in
both modes. Start from observed limitations rather than raising every budget.

## Semantic Retrieval

These optional settings are independent of the classification connection. Enabling
retrieval can send passage and vocabulary inputs to the embedding endpoint during
processing; disabling it does not delete caches. Standalone preparation is a
separately invoked command. See [Embeddings](embeddings.md).

| Setting                                                                     | Default and allowed values                                                                                          | Purpose and trade-offs                                                                                                                                                                                       | Takes effect; vector compatibility                                                    |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- |
| **Enable meaning-based retrieval alongside text matching**                  | Off; boolean                                                                                                        | Enables semantic preparation alongside lexical retrieval; off avoids classification embedding requests. Standalone embedding preparation is separately invoked. Failures can fall back to lexical retrieval. | Embedding; Unchanged (toggling does not delete vectors)                               |
| **Embedding server address**                                                | `http://127.0.0.1:1234/v1`; same strict URL policy as Server address                                                | Separate embeddings API base. Change forgets embedding token; server receives passage/vocabulary inputs on live operations.                                                                                  | Embedding; Both vector caches                                                         |
| **Trust this private LAN embedding endpoint (trust does not encrypt HTTP)** | Untrusted/unset; exact endpoint-bound boolean                                                                       | Separate authorization from inference trust; saved trust does not test reachability or encrypt transport.                                                                                                    | Embedding; Unchanged                                                                  |
| **Embedding model**                                                         | `text-embedding-qwen3-embedding-0.6b`; trimmed ID ≤500 characters, no controls, nonempty to save validated settings | Explicit implementation default, not endorsed minimum. Must support embeddings with valid dimensions/vector output. Changing alias contents may only be detected on live compatibility verification.         | Embedding; Both vector caches                                                         |
| **Embedding authentication**                                                | None; None or Bearer token                                                                                          | Separate auth/token identity; changes forget old embedding token. Complete compatible offline cache use need not initialize authenticated transport.                                                         | Embedding; Unchanged                                                                  |
| **New embedding API token**                                                 | Empty input, absent saved secret initially; same syntax/4,096-character bound as New API token                      | Blank retains; Forget Embedding Token deletes. Stored separately from classification tokens.                                                                                                                 | Valid save immediately; existing captured credentials may remain; Unchanged           |
| **Document cache capacity**                                                 | Keep current limit (32 MiB by default); presets 256 MiB, 512 MiB, 1 GiB, 2 GiB, 4 GiB, 8 GiB, Custom limit…         | Preset selector saves capacity, not preallocation or RAM limit. Larger retains more passage vectors/disk data; smaller can reduce offline readiness. Vocabulary cache is separate.                           | Local; future retrieval instances capture new limit, no immediate eviction; Unchanged |
| **Custom limit (MiB)**                                                      | Current saved limit, initially 32; integer 1–8,589,934,591                                                          | Enabled for Custom limit…; theoretical safe-integer ceiling is not tested practical capacity. Ordinary writes evict LRU as needed; bulk preparation refuses incompatible eviction/incomplete retention.      | Local; future retrieval instances capture new limit; Unchanged                        |

### Local embedding caches and explicit actions

Capacity is a disk-retention allowance, not model RAM or immediate preallocation.
The unusual maximum Custom limit is an implementation integer bound, not a usable
hardware recommendation. A larger limit can preserve more document vectors;
a smaller limit can reduce offline readiness. A changed limit is captured by future
retrieval instances, including future publications during standalone preparation;
it does not enlarge a running batch's already captured limit or immediately evict
files. Ordinary writes use least-recently-used eviction; bulk preparation refuses
writes that cannot retain its required set instead of silently claiming complete
readiness. The vocabulary cache is separate from this document capacity.

**Forget Embedding Token** deletes only the embedding secret. **Find Embedding
Models…** and **Test Embedding Connection** are explicit network actions; they do
not establish full cache readiness. **Refresh Local Status** is local;
**Open cache folder** uses available native folder support.

**Clear document cache…** and **Clear vocabulary cache…** are confirmed deletion
actions, affecting only the named vector cache. Clearing documents invalidates
recorded embedding readiness; saved classifications, Zotero tags and the other
cache are preserved. Missing vectors require regeneration for semantic/offline use.
**Rebuild vocabulary cache…** explicitly sends vocabulary descriptions to the
embedding server. Avoid changing/clearing caches during preparation: they are
shared resources and can affect that work.

## Advanced

### Classification history

| Setting                                           | Default and allowed values | Purpose and trade-offs                                                                                                                                                                                                                        | Takes effect; vector compatibility                                             |
| ------------------------------------------------- | -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| **Maximum retained jobs**                         | 500; integer 1–10,000      | Higher retains more completed history/disk data; lower prunes eligible finished jobs on storage retention passes. Unfinished and comparison-pinned records can exceed the nominal cap. This does not delete library tags or embedding caches. | Local; subsequent retention passes, not immediate UI-field deletion; Unchanged |
| **Enable optional Classification library column** | Off; boolean               | Registers/unregisters column; user may then use Zotero's column picker. Classification status can include Embedded for recorded preparation without a saved classification. No live embedding coverage guarantee.                             | Local display change; Unchanged                                                |

Retention acts on subsequent storage passes, not just by editing the field. Pruned
history cannot supply later reviews, reports or comparisons; important results
should be exported first. Unfinished and comparison-pinned jobs can exceed the
nominal limit. The optional column is a historical display, not a continuous audit
of attachment/cache readiness, tag state or scholarly accuracy.

### Review size and server compatibility

| Setting                          | Default and allowed values                                                                              | Purpose and trade-offs                                                                                                                                                                    | Takes effect; vector compatibility |
| -------------------------------- | ------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| **Candidates reviewed together** | 12; integer 4–24                                                                                        | Higher groups more IDs per adjudication request but consumes context/output and can increase omissions; lower may need more requests for coverage. Expected-ID validation/retries remain. | Profile; Unchanged                 |
| **Response format**              | Automatic (recommended); Automatic (recommended), Strict structured responses, Plain JSON compatibility | API schema/JSON compatibility mode; automatic can use bounded compatibility paths. Strict may fail unsupported servers; plain still requires valid structured content.                    | Profile; Unchanged                 |

Adjudication is the model's assessment of candidate terms against evidence. Larger
batches reduce the number of groups but put more expected decisions in each reply;
smaller batches need more requests. Neither bypasses response/expected-ID validation.
Automatic compatibility uses bounded fallback paths. Strict structured output
requires server support; Plain JSON still requires valid complete JSON, not prose.

### Adaptive candidate admission budgets

| Setting                                | Default and allowed values | Purpose and trade-offs                                                                                                                                              | Takes effect; vector compatibility |
| -------------------------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| **Overall candidate target**           | 160; integer 32–512        | Higher leaves more room for bounded adaptive candidates; lower constrains additions. Protected lexical/semantic admissions can exceed target and are not truncated. | Job; Unchanged                     |
| **Maximum extra candidates**           | 32; integer 0–128          | Limits adaptive additions across dimensions; lower/zero reduces additional coverage, higher may cost requests. Interacts with overall and per-category limits.      | Job; Unchanged                     |
| **Extra candidates for each category** | 8; integer 0–32            | Per-dimension adaptive allowance; same budget/evidence constraints, not guaranteed assignments.                                                                     | Job; Unchanged                     |

Adaptive admission permits bounded additional candidates when evidence suggests
coverage gaps. Overall target, total extra allowance and per-category allowance
interact; a target is not a forced number of tags. Protected lexical and semantic
admissions can exceed the target and are not truncated to meet it. More admissions
still require evidence, review requests and processing time.

### Embedding retrieval guidance

| Setting                                        | Default and allowed values                                                                                        | Purpose and trade-offs                                                                                                                                                                        | Takes effect; vector compatibility |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| **Model input style**                          | Instruct / Query (instruction-aware models); Plain input (generic) or Instruct / Query (instruction-aware models) | Wraps vocabulary term queries with instruction for query mode; must match model semantics. Document cache identity also includes it.                                                          | Embedding; Both vector caches      |
| **Retrieval guidance for the embedding model** | Exact default quoted below; trimmed ≤1,000 characters, no controls; nonempty in query mode                        | Disabled in plain mode. Changes query meaning, not classification system instructions; longer is not inherently better. Persisted instruction participates in cache identity even when plain. | Embedding; Both vector caches      |

The exact default guidance is:

> Given a scholarly historical classification, retrieve passages that substantively investigate its scope, analytical role or scholarly practice.

Plain input sends generic inputs; Instruct / Query wraps vocabulary queries with
retrieval guidance. Choose what the embedding model expects. Guidance changes
semantic query meaning, not the classification model's system instructions.
Changing model, endpoint, input style or saved instruction makes both vector
caches incompatible, including a saved instruction change in plain mode. Prepare
new compatible embeddings before expecting offline reuse. A server-side alias
swap may be detected on a live compatibility probe; complete offline hits cannot
detect an unannounced replacement model.

### Additional semantic candidates per dimension

| Setting                                          | Default and allowed values | Purpose and trade-offs                                                                                                                           | Takes effect; vector compatibility |
| ------------------------------------------------ | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------- |
| **Subject additions**                            | 3; integer 0–12            | Raises/lowers maximum independent qualified semantic subject candidates; zero keeps lexical baseline. More may require more adjudication budget. | Embedding; Unchanged               |
| **Analytical concept additions**                 | 3; integer 0–12            | Same effect for analytical concepts; no replacement of protected lexical admissions.                                                             | Embedding; Unchanged               |
| **Method additions**                             | 3; integer 0–12            | Same effect for methods; does not bypass source evidence requirements.                                                                           | Embedding; Unchanged               |
| **Additions in each other applicable dimension** | 2; integer 0–12            | Other applicable dimensions; calendar chronology gets zero semantic admissions regardless. More allowances can increase adjudication work.       | Embedding; Unchanged               |

These optional independent semantic admissions supplement protected lexical
candidates. They differ from adaptive coverage-gap additions above. Zero reduces
the extra allowance, not the lexical baseline. Calendar chronology receives no
semantic admissions regardless of these values. Higher allowances can spend more
adjudication work without improving evidence or correctness.

### Large documents and developer diagnostics

| Setting                                                                                 | Default and allowed values                                                                  | Purpose and trade-offs                                                                                                                                                                      | Takes effect; vector compatibility                                                                                                           |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| **Embedded-text extraction**                                                            | Automatically read available embedded text; or Ask during single-publication classification | Interactive large-document confirmation policy. Current Classify with AI and standalone preparation are unattended even for one publication, so Ask does not prompt there; no OCR/download. | Job; Unchanged; classification/preparation remain unattended. Queue captures it but changing ask/automatic alone does not block batch resume |
| **Include source excerpts, model responses and validation traces in developer reports** | Off; boolean                                                                                | Captures extra private diagnostics without extra model calls. Off does not make compact/history exports universally safe; cannot reconstruct unrecorded full traces later.                  | Job capture; queue resume does not compare this capture flag, saved execution retains it; Unchanged                                          |

The extraction option controls interactive large-document confirmation, not OCR,
download or exhaustive reading; batch extraction is automatic in either mode.
Developer capture increases retained private detail and storage, without additional
model calls. Compact diagnostics can remain sensitive with capture off. Enable
full detail before a deliberate reproduction when needed; it cannot recover past
traces. See [Reports](reports-statistics.md).

The option **Ask during single-publication classification** retains its current
interface label, but **Classify with AI** uses unattended batch extraction even
for one publication. Standalone embedding preparation is also unattended. Selecting
Ask therefore does not introduce a large-file prompt in either workflow. Interactive
extraction paths, such as the EPUB diagnostic, can still use the confirmation
policy for files at least 100 MiB. The label is a known interface mismatch, not
a separate interactive classification workflow.

## Job and window controls

These controls choose scope, display or a subsequent explicit action. They do not
silently alter a running job, invalidate vector caches or write applied tags.

### Batch selection and Manager

| Control                                                                                           | Default/options and effect                                                                                                                                                                                                                                                                              |
| ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Batch processing mode**                                                                         | Initially **Classify all selected publications**, then retains last choice. Also **Classify new or changed publications**, **Reclassify changed publications only**, **Retry failed or incomplete classifications**. Applied at **Run selected mode** to the original selection.                        |
| **Include classification configuration and vocabulary changes**                                   | On and retained; alternative-model preflight forces inclusion. Changes change-aware selection, not existing results.                                                                                                                                                                                    |
| **When retrying, include completed classifications with unresolved scholarly review issues**      | Off and retained; enables broader explicit retry scope.                                                                                                                                                                                                                                                 |
| **Force reclassification of every selected publication**                                          | Off, reset and never retained; deliberately bypasses ordinary reuse/skip policy for this new job.                                                                                                                                                                                                       |
| Alternative saved connection prompt                                                               | Choose a saved connection for this job; global activation stays unchanged. Initial prompt selection is the first profile.                                                                                                                                                                               |
| **Search saved jobs**, **Search publication titles and creators**, **Filter publication results** | Blank searches and **All publications** initially; filters also **Successful**, **Need attention**, **Failed**, **Unapplied classifications**, **Applied classifications**. **Select all matching** / **Clear selection** control explicit result scope; selection persists across pages in the window. |

### Review, comparison and Tag Management

| Control                                                                                             | Default/options and effect                                                                                                                                                                                                                                                                        |
| --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Filter proposed tags** and term/category acceptance                                               | Blank filter; retained review decisions or initial proposal state. **Accept all valid**, **Reset decisions**, acceptance/rejection update review. **Apply Accepted Tags** is a separate explicit confirmed tag operation.                                                                         |
| **Original results**, **Alternative results**, **Saved comparisons**                                | Choose eligible retained results/references; reading them makes no inference request.                                                                                                                                                                                                             |
| **Publication title or creator**, **Filter comparison dimension**, **Significant differences only** | Blank search, **All dimensions**, off. Inspection filters, not accuracy measures.                                                                                                                                                                                                                 |
| **Consolidation strategy**                                                                          | Initially **Choose a consolidation strategy…**; explicit choice of **Keep original classifications**, **Use alternative classifications**, **Merge classifications**, **Keep shared classifications only** before preview. Requires accepted compatible sources.                                  |
| **Consolidation publication scope**                                                                 | **Entire compatible comparison** initially, or **Selected publications**; actual tag writes require Tag Management confirmation.                                                                                                                                                                  |
| **Tags to preserve**, **Find an exact tag to preserve**, **Preserve exact tag …**                   | Initially operation-specific exact exclusions, empty when none supplied. **Update exclusions and preview** is required after edits; durable per-operation state, not a global preference. Whole-library clear requires exact library selection, verified snapshot/preview and typed confirmation. |

### Vocabulary Explorer and statistics

| Control                                                                                                             | Default/options and effect                                                                                                                                                                  |
| ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Retained vocabulary**, **Search vocabulary**, **Classification dimension**, **Hierarchy roots**                   | Explorer opens at active vocabulary; blank search, all dimensions, roots off. Inspection does not activate a different vocabulary.                                                          |
| **Library**, **Vocabulary usage**, **Use selected collection**, **Whole library**                                   | Statistics opener supplies initial scope where available; vocabulary selection interprets usage, not activation. Refresh for a new snapshot.                                                |
| **Search terms**, **Dimension**, **Count source**, **Sort**, **Unused in this source**                              | Blank, **All dimensions**, **Current tags**, **Most used first**, off. Other count sources: **Saved proposals**, **Proven ownership**. Other sorts: **Least used first**, **Alphabetical**. |
| **Model**, **Connection**, **Batch**, **Historical vocabulary / version**, **From (inclusive)**, **To (inclusive)** | All retained values/blank dates initially; valid dates and selected identities filter operational records without a model request.                                                          |
| Export format and selected/entire/attention scope                                                                   | Explicit history JSON/Markdown, comparison JSON/CSV, statistics JSON/CSV and diagnostic JSON commands depend on surface/availability. Format size or extension does not establish privacy.  |

Use [Batches and history](batches-history.md) for preflight modes, force/retry,
Manager selection and recovery; [Review and tags](review-tags.md) for acceptance,
exclusions and explicit tag mutations; [Comparing models](comparing-models.md) for
strategy/scope; [Vocabulary](vocabulary.md) for Explorer; and
[Reports](reports-statistics.md) for statistics/report filters and export privacy.
Tag-clear, token-forget, profile-delete, vocabulary-remove, cache-clear and history
pruning actions change or delete stored data; read the named guide and preview or
confirmation before invoking them. They are not routine prerequisites to saving.

## Related guides and how it works

See [Connections](connections.md), [Embeddings](embeddings.md),
[Workflows](workflows.md) and [Troubleshooting](troubleshooting.md).
For technical detail, read [Classification](../architecture/classification.md) and
[Embeddings and caches](../architecture/embeddings-caches.md),
[Connections and privacy](../architecture/connections-privacy.md) and
[Persistent jobs and history](../architecture/jobs-history.md).
