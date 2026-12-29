# Known limitations and evidence boundaries

[All documentation](../index.md)

Use classification as an aid to organizing research and inspect consequential
assignments against the publications. A completed request, valid JSON or model
agreement cannot establish historical correctness. The plugin does not measure
scholarly precision or recall against independently established ground truth.
No accuracy measurements, universal performance guarantees or model rankings are
provided here; completed classification evaluation is not reopened by this guide.

## Inherent limits of AI-assisted classification

Models can mistake incidental mention for central treatment, infer an approach the
author did not use, miss implied arguments or misunderstand historical language.
Both false positives (unsupported assignments) and false negatives (missed relevant
terms) are possible. Models can agree on the same mistake or disagree for defensible
interpretive reasons. Review uncertain terms, inspect evidence and reject unsupported
assignments. More output, candidates or processing time is not a correctness guarantee.

Multilingual performance depends on the chosen models, available text, terminology
and vocabulary coverage. Aliases help retrieval but do not establish equal performance
across languages or historical spelling. Translation, ambiguous names and short
acronyms can introduce errors. No tested language-by-language quality guarantee is
established. Model aliases and missing backend revisions also limit reproducibility.

Chronology is interpretive: publication date is not historical coverage, a named
period is not a calendar interval, and a broad date statement need not prove continuous
treatment. The built-in vocabulary uses explicit inclusive calendar bins; inspect
the displayed intervals rather than assuming conventional century labels imply a
different range. Dates and period judgments still need scholarly review.

## Implemented retrieval and evidence limits

Classification uses metadata and representative available local text, not an
exhaustive guaranteed reading of every page. Multiple attachments can contribute,
but source roles and bounded sampling can omit relevant sections. A review,
supplement or misleading abstract can skew evidence. Poor item types, missing
abstracts or inaccurate metadata affect both proposals and structural judgments.

Lexical matching and optional semantic retrieval nominate a bounded candidate set.
A relevant term may never reach adjudication; the model cannot assess every possible
vocabulary term for every publication. Adaptive and semantic additions expand
coverage within limits, not exhaustively. Inherited terms reflect validated
implication paths rather than independent evidence for each parent.

Context, output, request and processing budgets constrain passages, candidates,
validation/retries and response completeness. Thorough depth can create more work
than available budgets can complete. Extraction, embedding preparation, classification
and storage have different bounds; the processing-time field is not a strict total
wall-clock limit. Server-side context/output and model reasoning behavior also matter.
See [Settings](settings.md).

## Vocabulary coverage and capabilities

The built-in vocabulary is curated for historical research and has finite coverage.
Definitions, scope notes and relationships embody editorial judgments; it cannot
represent every place, person, tradition, event or scholarly distinction. Controlled
IDs improve consistency without eliminating bias or gaps. Read
[Vocabulary](vocabulary.md) and [Provenance](../provenance.md).

Custom import supports the implemented schema and eleven recognized dimensions,
not arbitrary new algorithms or dimensions. Passing format validation establishes
structural consistency, not scholarly quality or rights clearance. Calendar mapping
needs compatible calendar terms; specialized publication-form rules need matched
structural meanings against the reference vocabulary. A custom vocabulary can be
valid while those capabilities are unavailable. Activation does not translate old
tags, and different fingerprints prevent compatible comparison consolidation/resume.

## Features not currently supported

- Automatic download of missing attachments, OCR of image-only PDFs or DRM removal.
  Classification can proceed from metadata with reduced evidence; it cannot recover
  text that was never accessible.
- Arbitrary public-cloud endpoints or arbitrary hostnames. Connections are governed
  by the implemented HTTP(S) loopback/explicit-private-LAN policy and exact LAN
  trust. OpenAI-compatible API shape does not imply universal server compatibility.
- Automatic orchestration of model loading/unloading or server memory allocation.
  Classification and embedding models/services are configured separately; operators
  control their own servers.
- An automated scholarly ground-truth evaluation or proof of accuracy from
  completion, overlap, throughput, cache hits or vocabulary usage counts.
- Guaranteed reconstruction of diagnostics that were not recorded, or forced undo
  that overwrites later ambiguous/manual changes.

## Storage, recovery and privacy limits

Document cache capacity is disk retention, not model RAM. Ordinary eviction,
clears, changed exact passages or embedding identity can make vectors unavailable;
bulk preparation can refuse insufficient retention rather than promise readiness.
Offline semantic reuse needs complete compatible vocabulary and document hits.
Complete local hits cannot detect an undisclosed model swap behind the same alias.
The Embedded column records preparation, not a continuous readiness audit.

Saved classifications and reports depend on retention and successful local storage.
Comparison pins and unfinished jobs can exceed the nominal history limit. Legacy
or unprocessed work may lack compact diagnostics; full developer traces require
prior capture. Unavailable values are not zeros. Reports describe observed stored
operations, not necessarily current live state. See [Reports](reports-statistics.md).

Interrupted jobs require explicit compatible recovery with retained vocabulary,
execution configuration/revision, current credentials and source access. Completed
results can be retained even when remaining work needs a new job. Same-identity
XPI replacement does not itself clear stores, but arbitrary cross-version upgrades,
downgrades and full backup/restore compatibility are not guaranteed.

Tag operations are explicit and journaled, but generated-only changes require
proven ownership. An exact matching tag label is insufficient. Undo/restoration
preserves later or ambiguous changes and may report conflicts instead of reversing
everything. Broad clears have wider item scope and require verified recovery and
confirmation. A tag snapshot is not a complete Zotero/profile backup, and Zotero
sync does not establish that plugin-local stores are backed up. See
[Review and tags](review-tags.md).

Saved tokens are encrypted separately from research stores. Caches, histories,
queues, excerpts and exports can contain private research and are not equivalently
encrypted. Classification/embedding servers receive the relevant metadata, passages
or vocabulary inputs on live requests. Endpoint trust does not encrypt HTTP or
determine server logging, routing, external processing or retention. Ask the operator;
local/private-network deployment alone is not a guarantee of confidentiality.
Review all reports before sharing. See [Privacy](privacy-security.md).

## Compatibility still requiring evidence or decisions

The manifest declares Zotero **11.0–11.x**. That declaration does not certify every
Zotero version, operating system or architecture. Current native development tooling
is macOS-only; a verified public matrix of exact tested Zotero/OS/server versions,
native host prompts and complete backup/restore behavior remains pending. Automated
source/fixture checks provide different evidence from native use. Server presets
(LM Studio, Basalt and Generic OpenAI-compatible) are configuration choices, not
certification of all vendor releases/models.

No minimum RAM/GPU, practical maximum corpus size or guaranteed throughput is
established. Public release URLs, automatic-update policy, release-specific citation metadata,
provenance clearance and a private security-reporting route remain owner/release
decisions. This documentation makes no future feature or release commitments.

## Related guides and how it works

See [Workflows](workflows.md), [Troubleshooting](troubleshooting.md) and
[Comparing models](comparing-models.md). Technical limitations are explained in
[Documents and evidence](../architecture/documents-evidence.md),
[Classification](../architecture/classification.md) and
[Embeddings and caches](../architecture/embeddings-caches.md).
