# Document ingestion and evidence

[All documentation](../index.md)

This page explains how bibliographic publications become attributable evidence in
0.8.19. Use [Classifying publications](../user-guide/classifying.md) for commands
and [Troubleshooting](../user-guide/troubleshooting.md) for recovery. The
[overview](overview.md) locates this stage in the complete pipeline.

## Selection, identity and metadata

[resolveSelection](../../src/selection.ts) resolves selected child attachments
through their parent IDs, rejects unavailable or ineligible selections, and
deduplicates parents by `libraryID:key`. Eligible publications are regular,
nondeleted, nonfeed bibliographic items. Notes and annotations do not become
publications. Resolving one child selects the parent work; it does not limit
subsequent evidence discovery to that child.

[publicationIdentity](../../src/zotero/pdf-source.ts) carries the Zotero ID, library
ID, item key and display title. [publicationMetadata](../../src/zotero/metadata.ts)
reads base-mapped fields, trims string values, falls back to the display title,
and records the item-type name. It includes title, abstract, publication date and
place, publisher, container and language. Author, editor, book-author, contributor
and translator creators retain their roles. Missing lazy-loaded `itemData` or
`creators` can be loaded and retried; notes, tags and annotations are not loaded
for this metadata operation.

[makePassages](../../src/classification/evidence.ts) makes citable title, abstract
and item-type chunks. `metadataContext` supplies bounded creator and publication
context separately. Publication date/place, publisher, container and language are
identification context, not independent evidence references for historical subject
claims. Thus a 2024 article about 1882–1894 does not acquire 2020s chronology from
its publication date.

## Local attachments and extraction

[ZoteroAttachmentSource](../../src/zotero/pdf-source.ts) discovers direct children,
checks parent/library identity and supported format, and inspects local paths and
file statistics. Stored attachments and modern linked files use Zotero's local
path resolver; the plugin does not download a missing file. Legacy macOS persistent
descriptors are rejected before the resolver's migration branch. Missing,
unreadable, unsafe and unsupported attachments remain diagnostic inventory entries.
Before reading, `resolveLocal` rechecks membership, identity, format and local
availability so an earlier inventory is not treated as permanent authorization.

[DocumentExtraction.extract](../../src/document/extraction.ts) visits discovered
files sequentially, recording status, warnings, timing, sections and inferred
role for each. It deduplicates repeated library/key identities and identical whole
extracted documents after NFC/whitespace normalization; principal sources get
precedence when retaining identical text. Similar filenames or repeated review
descriptions are not whole-document duplicates.

| Format | Implemented extraction                                                                                                                                                                                                                               | Coverage boundary                                                                                                                                                                                                                 |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PDF    | [ZoteroPdfSource.extract](../../src/zotero/pdf-source.ts) calls `PDFWorker.getFullText` with an explicit `null` page limit and normal priority; [PdfExtractionService](../../src/pdf/extraction.ts) validates the response and embedded-text result. | This requests all pages, independently of Zotero full-text indexing. Scanned/image-only, protected, malformed or empty files may yield no usable text. No automatic OCR is provided.                                              |
| EPUB   | [extractEpub](../../src/document/epub.ts) reads detached spine documents, walks text nodes, preserves paragraph breaks, identifies contents/front/back matter and optionally reads guide contents. It closes the parser in `finally`.                | Active elements and referenced media/resources are not read as text. Missing/unsupported spine entries or protected/unreadable files limit coverage; successful spine iteration does not certify every part of the original EPUB. |
| Other  | Retained in the attachment inventory without opening as supported text.                                                                                                                                                                              | No general Word, HTML-snapshot, annotation or image ingestion pipeline.                                                                                                                                                           |

`pdfSections` assigns physical page locations only when form-feed separator count
agrees with extracted-page count. Otherwise it says “PDF extracted passage”,
avoiding fabricated page provenance. EPUB locations identify spine entry and href.
Section kinds come from conservative structural headings and navigation markers.

Files at least 100 MiB enter the large-document policy. The
[policy functions](../../src/document/policy.ts) implement automatic embedded-text
processing by default; “ask” is interactive only. Unattended jobs do not acquire
modal prompts. Current classification and standalone embedding preparation use
unattended extraction even for one publication; the settings option labeled “Ask
during single-publication classification” does not prompt on those paths. Interactive
EPUB diagnostics can use the policy. If extraction fails, other attachments and metadata remain
available. A sole large file declined interactively cancels extraction; declining
one of several available files can leave siblings usable. Cancellation stops
scheduling further work after the current extraction returns; it is not a promise
to interrupt every native reader instantly.

## Parent-work attribution and source roles

[inferSourceRole](../../src/document/roles.ts) uses attachment labels, filenames,
the first two extracted sections (bounded opening text), parent-title matches and
local lexical cues. It returns `primary`, `primary_portion`, `review`, `supplement`
or `uncertain`, plus uncertainty and a reason. Review markers take precedence over
ordinary title correspondence. A sole readable file without a reliable identity
match can remain a tentative primary source for single-file compatibility. These
are heuristics, not a separate LLM role-classification request or verified
bibliographic identification.

`passageSource` adds attachment identity, role uncertainty, parent attribution,
retrieval eligibility, scholarly-practice attribution and parent-scope flags.
Primary text is treated as parent text. Secondary material needs work-directed
attribution: title/author correspondence and statements about the reviewed work
can qualify; comparisons with unrelated works remain uncertain. Reviewers' own
methods do not establish the parent's research method. All secondary descriptions
of one parent share an `independenceKey`, so many reviews cannot masquerade as
many independent sources of significance.

For a fictional monograph _River Courts and Village Claims_, an attached review
saying “The book investigates village petitions” may provide attributable subject
context. “I use network analysis in my own research” describes the reviewer.
“Book review” in the attachment filename describes that attachment. Neither
establishes Network Analysis or Book Review for the monograph. Secondary evidence
cannot establish the parent's genre through the ordinary citation-support gate;
structural recognition can nominate a reported form for adjudication but cannot
make it deterministic from secondary reports alone.

The model receives multi-source instructions when contextual passages exist:
primary evidence has precedence, secondary statements must describe the parent,
and conflicts must preserve uncertainty or receive explicit parent-work
justification. Local checks constrain citations and attribution, but cannot
fully resolve ambiguous identity or scholarly meaning. An uncertain role is
visible and does not automatically discard all otherwise eligible primary text.

```mermaid
flowchart LR
  M[Parent metadata] --> P[Citable metadata passages]
  A[Local attachment inventory] --> X[Sequential PDF and EPUB extraction]
  X --> R[Roles and parent attribution]
  R --> K[Per-file scope and chunks]
  K --> G[Eligible passage pool with provenance]
  P --> G
  G --> L[Lexical and optional semantic retrieval]
  G --> S[Representative and candidate evidence packets]
  L --> S
  S --> V[Adjudication and citation validation]
```

Extraction records can contain passages that never enter `G`: attributable
eligibility and packet selection are distinct filters.

## Passage construction, sampling and budgets

In [evidence.ts](../../src/classification/evidence.ts), `makeSinglePassages`
normalizes NFC/whitespace and chunks at up to roughly 420 characters, preferring
word boundaries. Each file is scoped independently. For sufficiently long PDF
chapter titles, `documentScope` can find the chapter opening and exclude leading
parent-volume matter. It does not infer a chapter boundary for every file.
Strong reference headings, repeated PDF edge headers, download/copyright notices
and citation-dense fragments are suppressed. Later chapter headings can end a
reference run in an edited volume. Ambiguous prose remains; these are heuristic
filters. Explicit book front matter about editorial/publication structure is
retained as publication-form evidence rather than general thematic prose.

Metadata IDs have forms such as `M-title-1`; document IDs combine section and
chunk, such as `P3-2` or `E4-1`. Multiple readable attachments add
`A{libraryID}-{key}-` prefixes. Provenance retains location, section, attachment
identity and role. These references are reproducible for unchanged extraction,
not permanent quotation anchors across edited documents or changed chunking.

`selectPassages` first excludes ineligible attribution. For one source,
`selectSinglePassages` works as follows:

1. Offer metadata first. If all remaining document passages fit, include them in
   reading order.
2. With queries, rank matches independently per query and round-robin up to eight
   hits each within 65% of remaining capacity. Frequent broad terms do not get an
   unlimited packet share.
3. Offer structural/strategic passages within 35% of the then-remaining capacity.
4. Sample evenly spaced remaining passages, then fill remaining room
   deterministically. Restore source order for the final packet.

These percentages apply sequentially, not as fixed fractions of the original
packet. `passageCost` includes text, ID, location and contextual provenance
serialization overhead. Multi-file packets offer metadata, reserve approximately
two thirds of remaining constrained capacity for principal sources (or room for
the first principal passage where possible), round-robin files, and redistribute
unused room. They do not weight a source merely by its number of attached reviews.

The classification pipeline derives a character allowance from configured
context minus generation reserve and context margin. Initial representative
analysis gets 60% of that allowance, followed by actual serialized context checks.
Candidate packets combine required evidence with a query-targeted selection at
48% of the allowance; secondary evidence is removed before essential evidence,
and candidates are deferred if necessary. See [classification](classification.md)
for context and request handling.

`candidatePassages` ranks each candidate's evidence independently over the eligible
pool, using labels/aliases/word forms, definition-word overlap, verified refs and
research-scope cues. Principal text precedes secondary text. This permits relevant
passages outside the initial representative sample to reach adjudication.
Semantic preparation also uses eligible title/abstract/body passages rather than
only that initial sample. None of this guarantees that a decisive passage survives
extraction, filtering, admission and context limits.

The design balances finite inference context and output against coverage of
beginnings, middles, ends and structural signposts. Coverage metrics count
available and actually supplied passages, characters and sections; they do not
measure comprehension or scholarly recall. `fullExtraction` records extraction
completeness, independently of model evidence coverage.

## Evidence validation and degradation

Downstream packets expose passage IDs with text, kind and location; contextual
sources also expose attribution. [citations](../../src/classification/responses.ts)
requires offered, eligible references and literal quotation correspondence when
quotes are supplied. Bare IDs cite complete short passages; the plugin renders
the source text itself. Positive decisions also need sufficient scope or
corroboration and the appropriate dimension relationship. The detailed rules are
in [classification](classification.md).

One failed attachment does not hide successful siblings. Unsupported, missing,
empty and duplicate files receive distinct records; extracted but unattributable
text can stay in diagnostics while being excluded from retrieval. With no readable
supported evidence, the pipeline can classify from title, abstract and item type
with a metadata-only warning. This is a degradation path, not equivalent coverage.
Metadata API failure, cancellation or inference failure can still interrupt work;
metadata-only availability does not guarantee successful classification.

## Evidence and verification limits

The extraction and packet algorithms above are source-inspected. Existing
[multi-attachment tests](../../tests/multi-attachment-5f1.test.ts) cover sequential
files, sibling failures, role uncertainty, reviewer-method exclusion, common
corroboration groups, primary packet allocation and stable per-file references.
[PDF tests](../../tests/pdf-extraction.test.ts),
[native-adapter mocks](../../tests/zotero-pdf-source.test.ts),
[candidate evidence tests](../../tests/candidate-evidence.test.ts),
[selection tests](../../tests/selection.test.ts) and
[chronology reliability tests](../../tests/chronology-reliability.test.ts) exercise
response validation, source scope and citation contracts. These are automated
fixtures/mocks, not a new native extraction or corpus experiment.

Current limitations include imperfect PDF reading order, incomplete native EPUB
coverage visibility, heuristic multilingual role/heading recognition, identity
uncertainty and finite packet capacity. Better source alignment, additional
language-specific cues and evaluated sampling are potential improvements, not
implemented guarantees. See [limitations](../user-guide/limitations.md) and
[embeddings](../user-guide/embeddings.md) for related operational consequences.
