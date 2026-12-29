# Semantic retrieval and embeddings

[All documentation](../index.md)

[Classifying publications](classifying.md) · [Model connections](connections.md) · [Batches and history](batches-history.md) · [Privacy](privacy-security.md)

This guide describes development version **0.8.19**. Semantic retrieval is optional;
you can classify using text matching without configuring an embedding model.

## Meaning and text matching

An **embedding** is a numerical representation of text produced by a model. Texts
with related meanings can have similar representations even when they use different
words. For example, a passage about municipal borrowing might be relevant to a
vocabulary concept about public finance without repeating that exact label.
Similarity is a clue to relevance, not proof that the concept describes the work.

**Lexical retrieval** finds candidate terms through words, phrases, labels and
aliases. **Semantic retrieval** compares the meanings of source passages and
vocabulary terms. The two complement each other: text matching preserves explicit
terminology, while semantic matching can suggest additional relevant candidates.
Semantic retrieval does not displace protected lexical candidates or assign tags
by itself. A separate **classification LLM** assesses the evidence and candidate
terms. An embedding model supplies comparisons; it does not replace that LLM.

## Configure the embedding connection

1. In your model server, make an embedding-capable model available through an
   OpenAI-compatible embeddings interface. Choose a model that supports your
   document languages and the server's interface. This guide establishes no model
   ranking or hardware minimum.
2. Open the plugin's **Semantic Retrieval** settings. Enter **Embedding server
   address** and the exact **Embedding model** identifier. These are independent
   of the active classification connection, even if both use the same server.
3. Set **Embedding authentication** and, if required, **New embedding API token**.
   Private-network trust is separate from the classification connection; follow
   [connection and transport guidance](connections.md).
4. Use **Find Embedding Models…** to discover identifiers, or enter one manually.
   Listing a model does not establish that it is loaded or can embed text. Use
   **Test Embedding Connection** for an explicit synthetic embedding check.
5. Enable **Enable meaning-based retrieval alongside text matching** when you want
   classification to use semantic retrieval. Uncheck it to use lexical retrieval
   without semantic preparation during classification. Disabling it does not clear
   saved vectors. Standalone preparation can run without enabling this checkbox
   and without a configured classification connection.

Valid settings save automatically without server contact. Tests and discovery are
explicit network actions. Model-specific retrieval guidance is available under
**Advanced**; changing the instruction mode or instruction text can change cache
compatibility. Use the configuration appropriate to your embedding model.

## Prepare embeddings without classifying

1. Select one or several eligible publications, or child attachments that resolve
   to their parents, as in [classification selection](classifying.md).
2. Right-click and choose **Generate embeddings…**. The plugin reads local metadata
   and PDF/EPUB evidence, prepares selected passages and generates or reuses the
   required vocabulary and document vectors. It saves per-publication checkpoints.
3. Read the final counts: **newly embedded**, **previously embedded**, **partially
   embedded**, **failed** and **unprocessed**. Partial does not mean ready for
   complete offline semantic retrieval. Capacity, extraction and persistence
   problems can all prevent complete preparation.
4. Inspect **Semantic Retrieval → Local embedding caches**, using **Refresh Local Status** as needed. Check document/vocabulary availability, compatibility,
   usage and the document limit. Resolve partial or failed work before relying on
   the prepared corpus. The pane is not a live per-publication completeness audit.
5. If interrupted, reselect the desired publications and run **Generate embeddings…**
   again. Compatible completed preparation can be reused; there is no need to
   discard all earlier work. The context-menu **Cancel classification or embedding
   preparation** requests cancellation and retains completed cached vectors.

**Regenerate embeddings…** deliberately recomputes the relevant document inputs
instead of taking the ordinary preparation shortcut. It is not a command to erase
all document vectors, rebuild every vocabulary cache or classify publications.
Use it when the selected publications need fresh preparation. Both commands leave
classification results and Zotero tags in place.

Preparation's complete-publication check requires readable processed attachment
evidence and durable required vectors. Metadata-only or incompletely extracted
publications can be reported as partial even when some usable vectors exist.
A completed embedding job can therefore still contain partial or failed publications.

## What is cached and when it can be reused

The **vocabulary cache** holds representations of vocabulary terms. The
**document cache** holds representations of exact source passages, including their
text. These are local research data, not merely anonymous numbers; read
[privacy guidance](privacy-security.md#profile-local-research-data).

Reuse depends on the actual embedding inputs and configuration. The server address,
model identifier, instruction mode and instruction text matter. Vocabulary identity
and term inputs matter for vocabulary reuse; document passages must match exactly.
Compatible vectors can be reused across publications when inputs match. Changed
metadata, source text, extraction or passage selection can introduce missing inputs.
A different vocabulary may need new term vectors; compatible additive vocabulary
extensions can reuse unchanged terms rather than necessarily rebuilding everything.

When missing inputs require the server, a compatibility check helps detect a
changed underlying model even if its identifier is unchanged. Vector dimensions,
reported model identity and saved compatibility information must agree. A complete
local hit cannot independently discover that an operator changed a server model
behind an unchanged name. Deliberately changing the actual embedding model should
prompt regeneration/rebuilding as appropriate, rather than assuming the old
vectors represent it.

Clearing, corruption, incompatible configuration, missing compatibility metadata
or eviction can prevent reuse. Historical **Embedded** in the optional
**Classification** column records matching preparation history; it does not scan
all current vectors. Classification status takes precedence when a saved
classification exists. Neither that marker nor a vocabulary cache marked compatible
alone proves that every required passage remains available.

## Capacity and cache management

The document cache starts at **32 MiB** until explicitly changed. **Document cache
capacity** offers 256 MiB, 512 MiB, 1 GiB, 2 GiB, 4 GiB and 8 GiB presets, plus
**Custom limit…** and **Custom limit (MiB)**. Choose a limit appropriate to free
storage and your corpus; no tested number of publications per preset is promised.
The vocabulary cache is separate from this document limit.

Ordinary new document-cache writes can evict least recently used vectors to fit
the limit. Lowering the limit does not immediately delete vectors; later writes
can enforce it. Standalone bulk preparation is stricter: it refuses a write that
would lose existing compatible inputs or fail to retain the publication's required
inputs. It reports partial preparation rather than claiming complete retention.
Increase capacity and rerun preparation if needed. Limit changes affect new
retrieval instances; change capacity before starting work rather than relying on
a change to enlarge an already running classification job's captured limit.

| Control in Local embedding caches | Effect                                                                                                                             |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Clear document cache…             | Removes saved passage vectors; preserves vocabulary vectors and classification results. Missing vectors require preparation again. |
| Clear vocabulary cache…           | Removes vocabulary vectors; preserves document vectors and classification results.                                                 |
| Rebuild vocabulary cache…         | Uses the embedding server to regenerate vocabulary vectors for the selected vocabulary/configuration.                              |
| Open cache folder                 | Opens local cache storage for inspection; it is not a readiness test or a recommended manual editing workflow.                     |

The pane reports sizes, vector counts and compatibility details. It has no
independent historical hit-rate series. Keep adequate disk space for caches,
classification history, diagnostics and recovery snapshots as well as Zotero data.
**Disk cache capacity is different from model RAM/VRAM requirements.** Increasing
the disk limit does not make a model fit into memory, and stored vectors do not
keep the embedding model loaded.

## A laptop workflow with one model loaded at a time

This workflow can avoid keeping the embedding and classification models in memory
together. The plugin does not load or unload models; use your server's own controls.

1. **Load the embedding model** in the model server. Set and test the independent
   embedding connection, choose the vocabulary you intend to use and set enough
   document cache capacity before preparing the corpus.
2. **Generate embeddings** for the desired publications using the standalone
   command. Work in manageable selections and leave metadata, documents,
   vocabulary and embedding configuration stable.
3. **Verify preparation results and cache availability.** Resolve partial, failed
   and unprocessed counts, inspect cache compatibility and usage, and rerun
   preparation if needed. Do not rely solely on historical Embedded markers.
4. **Unload the embedding model** using the model server. Avoid clearing caches,
   rebuilding the vocabulary, changing embedding settings or doing other work
   that could evict required vectors.
5. **Load the classification model** using the server. Confirm its classification
   connection is active and available. Keep the embedding settings unchanged;
   do not replace the embedding model identifier with the chat model identifier.
6. **Classify the prepared publications** with meaning-based retrieval enabled.
   Review any semantic fallback or coverage notices and then inspect proposals.

No embedding-server contact is needed only when **all exact required document
inputs and the complete corresponding vocabulary vectors are locally available,
valid and mutually compatible**, including saved model/dimension/compatibility
metadata, under the current settings. This complete-hit path can operate without
initializing embedding credentials or transport. Do not run discovery, connection
tests or vocabulary rebuilding as part of an offline reuse check: those are
explicit server actions. Classification still contacts its own LLM server.

If even some required vectors or compatible metadata are missing, the plugin may
need the embedding server for verification and missing inputs. Partial cache
availability does not guarantee offline semantic use of the remaining subset.
If that server is unavailable, semantic preparation reports the limitation and
classification continues with lexical retrieval. That fallback can change the
candidate set; it is not equivalent to a successful semantic run. Restore the
embedding service and prepare again when semantic coverage is important.

## Related guides and how it works

See [Settings](settings.md), [Troubleshooting](troubleshooting.md) and
[Recommended workflows](workflows.md).

See [Batches and history](batches-history.md) for processing/restart recovery and
[Review and tags](review-tags.md) for application. For technical detail, read
[Embeddings and caches](../architecture/embeddings-caches.md) and
[Vocabulary and retrieval](../architecture/vocabulary-retrieval.md).
