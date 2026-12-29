# Architecture overview

[All documentation](../index.md)

This guide describes the 0.8.19 implementation (classification revision 8b1.4,
built-in vocabulary 0.2.2). History Zotero Auto-Tagger turns local publication
evidence into **reviewable classification proposals** drawn from a controlled
vocabulary. A proposal is a saved interpretation; applying Zotero tags is a
separate, explicit user action. For the workflow, start with
[Getting started](../user-guide/getting-started.md) or
[Classifying publications](../user-guide/classifying.md).

The architecture is useful beyond history because it separates domain authority
(the vocabulary), finding plausible terms (retrieval), judging their scholarly
relevance (adjudication), checking those judgments (validation), retaining results
(storage), and changing the library (application). Adjudication means assessing a
specified candidate against supplied evidence; it does not authorize a tag write.

## Components and boundaries

[Bootstrap](../../src/bootstrap.ts), [plugin integration](../../src/zotero/plugin.ts)
and [Phase4Commands](../../src/zotero/phase4.ts) connect Zotero menus, preferences,
selection, extraction, queues, review and persistence. Zotero's privileged APIs
supply bibliographic metadata and local attachment readers. The algorithm lives
largely outside those adapters: [classifyPublication](../../src/classification/pipeline.ts)
accepts metadata, extracted evidence, a vocabulary engine and a model client.
This separation permits deterministic functions and mocked service tests without
starting Zotero.

```mermaid
flowchart TD
  subgraph local[Local Zotero and plugin processing]
    Z[Publication and local attachments] --> M[Metadata and PDF or EPUB extraction]
    M --> P[Attributed passages and representative evidence]
    V[Validated controlled vocabulary] --> L[Lexical retrieval]
    P --> L
    P --> C[Optional semantic cache lookup]
    V --> C
    C --> S[Local vector similarity ranking]
    L --> A[Candidate admission]
    S --> A
    A --> Q[Bounded candidate and evidence packets]
    R[Response ID and evidence validation] --> D[Calendar and publication rules; implication closure]
    D --> H[Saved classification proposal]
    H --> U[User review and accepted terms]
    U --> T[Explicit authorized tag application]
    T --> Z
  end
  subgraph servers[Configured inference servers]
    E[Embedding endpoint]
    I[Classification LLM endpoint]
  end
  C -->|Term or passage inputs; only when live work is needed| E
  E -->|Vectors| C
  Q -->|Selected metadata, candidates and evidence| I
  I -->|Untrusted model response| R
```

The evidence packet is bounded, not a promise that every extracted word is read
by the classification model. The diagram's validation-to-rules path summarizes
interleaved validation and deterministic derivation; validated chronology and
structural forms can already exist before ordinary candidate requests.
[Classification](classification.md) explains the actual ordering.

Extraction, lexical search, cache checks, similarity calculations, response
validation, hierarchy evaluation and proposal retention run locally. Configured
classification servers receive selected bibliographic context, candidate
information and evidence passages. Optional embedding servers receive term input
strings and eligible passage text when required. A complete compatible cache hit
avoids embedding-server contact; classification still requires its own LLM.
“Local model” can mean a configured private-network service, not necessarily a
process on the Zotero computer. Consult [privacy](../user-guide/privacy-security.md)
and [connections](../user-guide/connections.md) for transport and server trust.
Documents and attachment labels are untrusted evidence, not plugin instructions.

## One fictional publication through the system

Suppose a researcher selects _Harbor Workers and Municipal Power, 1882–1894_,
a fictional journal article published in 2024, with a full-text PDF, a supplement
and an attached review. These are illustrative inputs and possible decisions,
not an observed classification or an accuracy claim.

1. **Resolve the publication.** Selecting the PDF resolves to its parent article;
   selecting parent and child together does not create duplicate work. Zotero
   identity includes library and item key. The metadata adapter loads required
   bibliographic fields and creator roles. See [ingestion](documents-evidence.md).
2. **Read available local evidence.** Supported direct PDF/EPUB attachments are
   processed sequentially. Missing or unreadable siblings are recorded. The plugin
   infers source roles conservatively, chunks readable text and preserves passage
   identifiers and attachment provenance. An attributable review statement about
   the book or article can supply context; the review's own form and the reviewer's
   method do not describe the parent publication.
3. **Select and retrieve.** Representative passages support preliminary concept
   and temporal-scope analysis. Lexical search uses the broader eligible passage
   pool, metadata and analysis hypotheses. Optional semantic retrieval compares
   term vectors with individual eligible passages. Each dimension receives a
   protected lexical allocation; qualified semantic terms are additional, and
   adaptive admission can add scope-supported candidates. See
   [vocabulary and retrieval](vocabulary-retrieval.md).
4. **Adjudicate bounded questions.** The LLM receives approved candidate IDs,
   definitions, dimension rules and selected evidence. It may judge a labor-related
   subject significant while treating a named official as incidental. A returned
   label or valid JSON object alone cannot establish an assignment. Expected-ID
   checks detect omitted, duplicate or unknown decisions; positive judgments need
   eligible citations and dimension-specific support. Bounded focused repair can
   address recoverable gaps. See [classification](classification.md).
5. **Map dates and publication form.** Publication year 2024 is identification
   context, not historical subject evidence. If the title's 1882–1894 scope is
   validated, calendar mapping can select approved 1880s and 1890s bins and their
   required century. Reliable Zotero `journalArticle` metadata supports the
   structural Journal Article form. A review attachment does not establish Book
   Review. Named periods still require their own substantive evidence.
6. **Construct and save the proposal.** Deterministic and validated direct
   assessments enter vocabulary evaluation. Only approved implication paths
   produce inherited assignments; disagreement and blocked implications remain
   visible. Candidate, dimension and evidence coverage contribute to completion
   status. The controller retains proposals and review state through the history
   and queue adapters; see [batches/history](../user-guide/batches-history.md).
7. **Review, then apply.** The researcher inspects uncertainty and accepts terms.
   Explicit application enters the tag operation service, with eligibility,
   preview and recovery safeguards. Saving or finishing classification does not
   itself mutate item tags. See [review and tags](../user-guide/review-tags.md).

## Why vocabulary authority and multiple dimensions matter

The built-in dimensions cover geography, calendar chronology, named periods,
subjects, analytical concepts, events, institutions, persons, methods, publication
type and discipline. They separate questions such as “where?”, “when?”, “about
what?” and “using which scholarly approach?”. A historical actor employing a
practice is different from the historian employing it as a research method.
The [vocabulary engine](../../src/vocabulary/engine.ts) supplies IDs, definitions,
scope rules and relationships; the LLM cannot extend this authority by inventing
a plausible label. Custom vocabularies can adapt supported dimensions, with
capability limits described in [retrieval](vocabulary-retrieval.md).

Sending the entire vocabulary to a model would put every definition and decision
inside finite context and output budgets. The implemented approach instead
retrieves a bounded inventory, protects important lexical and deterministic
questions, and checks explicit responses. This is a rationale supported by the
architecture, not a measured comparison with a full-vocabulary alternative.
Retrieval can miss relevant terms, and full semantic scoring of vocabulary terms
does not guarantee their admission or correct classification. Validation catches
specific failures; it cannot prove a scholarly interpretation.

## Implementation evidence and limits

The algorithm and service boundaries above are source-inspected. Existing
[unified workflow tests](../../tests/unified-classification-8b4.test.ts),
[adjudication tests](../../tests/adjudication.test.ts),
[application tests](../../tests/application.test.ts) and
[offline cache tests](../../tests/offline-semantic-cache.test.ts) exercise mocked
or pure behavior across those boundaries. They establish specific contracts,
not native rendering, all-server compatibility, throughput or scholarly accuracy.
Each detailed page identifies its more focused tests.

Current safeguards address recognizable failure classes: sampled or unattributed
text, incomplete structured responses, incidental terms, unsupported temporal
scope and incompatible vectors. Those are visible in source and regression tests;
no undocumented development story is assumed. Potential future improvements,
such as broader language-specific parsing or evaluated sampling strategies,
would need implementation and independent validation. They are not current
features. Continue with [integration/storage](integration-storage.md),
[jobs/history](jobs-history.md), [tags/comparison](tags-comparison.md),
[connections/privacy](connections-privacy.md) and [reporting](reports-statistics.md),
or use the [architecture index](index.md). See
[limitations](../user-guide/limitations.md) for the operational boundaries.
