# Vocabulary and candidate retrieval

[All documentation](../index.md)

The controlled vocabulary defines what the plugin can assign. Retrieval finds
plausible approved terms; admission decides which questions receive adjudication.
Neither stage establishes scholarly relevance. This page describes 0.8.19; see
[Vocabulary](../user-guide/vocabulary.md) for browsing/importing and
[Classifying](../user-guide/classifying.md) for the researcher workflow.

## Schema, relationships and retained meaning

[types.ts](../../src/vocabulary/types.ts) and
[parseVocabulary](../../src/vocabulary/validation.ts) define schema **1.1.0**.
The top level contains schema/vocabulary versions, descriptive metadata,
classification rules, facets, term count, terms and contextual search expressions.
A term has a stable canonical `id`, preferred `label`, `facet`, definition,
`scope_note`, `aliases` (synonyms/search names), `broader`, `implies`, `related`
and authority references. Optional geographical scopes and historical dates add
structured meaning. Scope notes constrain assignment; aliases do not create
separate assignable concepts. Authority references are recorded assertions, not
live authority-service retrieval.

A **facet** is a classification dimension with its own definition and assignment
rule. The built-in [vocabulary JSON](../../vocabulary/scholarly-vocabulary.json)
uses geography, chronology, period, subject, concept, event, institution, person,
method, genre and discipline. Their scholarly purposes are described in
[classification](classification.md). Terms can be related without implying one
another. `broader` supplies a hierarchy; `implies` is the explicit subset of
broader links authorized for assignment propagation. `related` and
`geographical_scope` can inform retrieval but do not automatically assign tags.

Validation rejects duplicate JSON keys, invalid/duplicate identifiers, ambiguous
normalized labels/aliases, unknown targets, self-links and cycles. It checks facet
use, relationship restrictions, date shapes and implication containment. Built-in
validation additionally verifies the released calendar scheme; custom validation
accepts supported bin shapes without requiring the complete built-in calendar.
This establishes structural consistency, not scholarly correctness.

[VocabularyEngine](../../src/vocabulary/engine.ts) freezes validated data and
builds ID/name, contextual-expression and child indexes. Its identity includes
ID, name, version and a content fingerprint from
[fingerprint.ts](../../src/vocabulary/fingerprint.ts). A display version alone
is insufficient to identify retained meanings.
[VocabularyCatalog](../../src/vocabulary/catalog.ts) retains original import
sources and built-in snapshots so historical results can resolve against their
original vocabulary. Import, activation and removal are separate actions;
removal hides selection while retaining historical resolution. Catalog/storage
failure can fall back to built-in without overwriting the unreadable catalog.

Custom JSON imports are bounded at 8 MiB, use known dimension IDs, and can supply
alternative terms and rules within that schema. They cannot introduce an
arbitrary new dimension/algorithm. Calendar support requires compatible chronology
terms. Specialized publication-type rules use a unique same-facet match of
reference definition and scope note, allowing changed IDs but not familiar labels
with unrelated meanings. Missing capabilities produce notices while generic
controlled adjudication remains available. See the validated synthetic example
in the [user vocabulary guide](../user-guide/vocabulary.md).

## Lexical search: the implemented score

[VocabularyRetrieval](../../src/vocabulary/retrieval.ts) combines phrase signals
with weighted word postings. [normalize](../../src/vocabulary/normalization.ts)
applies NFKC compatibility normalization, whitespace normalization and Unicode
case folding (including explicit full-fold exceptions). Phrase matching preserves
punctuation/token boundaries. Short all-capital acronyms require original-case
matching and are removed from generic word postings. This is not unrestricted
substring search or a general language stemmer.

Contextual expressions nominate specified term IDs with a scope note; if an
expression also appears as a label/alias, its contextual entry takes precedence.
Generic word tokens have at least three characters and omit the implemented
English/German stop-word set. Each indexed word keeps the **maximum** applicable
field weight per term:

| Field                      | Weight |
| -------------------------- | -----: |
| Preferred label or aliases |      4 |
| Definition                 |      2 |
| Distinctive scope note     |      1 |
| Facet name                 |   0.25 |
| Facet definition           |   0.15 |

A scope note identical to the facet assignment rule is not indexed again. For
query text `q` and term `t`, the base score is:

```text
S(t,q) = sum over matched phrase signals for t:
           32 for label, 30 for alias, 24 for contextual expression
       + sum over distinct non-stop query words w indexed for t:
           weight(t,w) * log(1 + termCount / postingCount(w))
       + 2 per one-hop relationship contribution, when expansion is enabled
```

Phrase occurrences are recorded, but the phrase contribution above is once per
matched indexed expression, not multiplied by occurrence count. One-hop expansion
starts only from exact/contextual phrase seeds and considers broader, narrower
and related terms; it is not recursive. Scores are rounded to three decimal
places, sorted descending, then by canonical ID. Search supports facet filtering
and pagination. This algorithm is a weighted inverted index (words map to matching
terms), not BM25, TF-IDF vector cosine or neural lexical scoring.

## Pipeline retrieval is more than one search

[retrieveCandidates](../../src/classification/pipeline.ts) merges per-facet
searches by the maximum of `baseScore + sourceBoost`, not their sum:

| Evidence/query source                                    |              Search limit per facet | Added boost |
| -------------------------------------------------------- | ----------------------------------: | ----------: |
| Scoped document text excluding publication-form passages | 14 for subject/concept; 7 otherwise |           0 |
| Strategic passages                                       |                                   5 |          15 |
| Title                                                    |                                   4 |          35 |
| Abstract                                                 |                                   4 |          20 |
| Preliminary concept hypothesis                           |                                   4 |          45 |
| Preliminary evidence query                               |                                   3 |          12 |

Concept hypotheses cross-search subject and concept facets. Priority candidates
include exact title/abstract expressions, literal calendar expressions, compatible
exact analysis concepts and up to eight partial title-label matches whose
nontrivial title words occur in no more than four term labels. Named title
period/event geographical scopes nominate locations (excluding global scope),
not assignments.

Recurring approved expressions (at least two occurrences) set a floor of
`250 + min(30,count)` in subject/concept and `100 + min(30,count)` elsewhere.
[sourceWordForms](../../src/classification/wordforms.ts) adds conservative English
plural and selected noun/adjective variants for thematic retrieval: repeated
variants set floors of 250 or 275 plus bounded count. It deliberately does not
merge ideological `-ism`/`-ist` schools. A confident short subject/concept
hypothesis whose words occur in the corpus can raise its best match to
`160 + baseScore`. These are retrieval heuristics, not substantive-evidence tests.

Calendar candidates are constrained by literal eligible date/label observations
in title, abstract or body after bibliographic/background filtering. Semantic
neighbors cannot create calendar questions. Priority IDs precede a round-robin
merge of facet rankings; diagnostic rankings retain source signals and evidence
references for later admission.

## Optional semantic retrieval

[SemanticService.prepare](../../src/semantic/service.ts) embeds eligible title,
abstract and body passages and the vocabulary's term representations. It excludes
item-type and contents passages from vector scoring. Formatting, normalization
and exact cache identities are described in [embeddings and caches](embeddings-caches.md).
A multilingual embedding model may connect source language to vocabulary language;
there is no automatic translation layer or language-independent recall guarantee.
Lexical aliases and English/German rules complement that model but do not cover
all inflections or languages.

[rankSemantic](../../src/semantic/retrieval.ts) computes clamped dot products of
unit vectors for every term/passage pair:

```text
similarity(t,p) = clamp(sum_i termVector[t,i] * passageVector[p,i], -1, 1)
rawTermScore(t) = max over eligible passages p of similarity(t,p)
```

This is cosine similarity because vectors are L2-normalized. It compares each
passage separately, not a mean document vector. Scoring the full term set is
followed by quality filtering and bounded admission; it is not guaranteed recall.

[contextualSemanticEvidence](../../src/semantic/quality.ts) first keeps finite
similarities at least **0.3**, a retrieval floor, not an assignment threshold.
Substantive passage profiles require text/letter length and eligible kind;
explicit research framing, sufficiently substantial title/abstract scope and
attributed secondary parent-scope statements can supply scope support. Duplicate
text and common secondary source groups count once. Eligibility needs one scope
passage or at least two distinct substantive supports. A fragment peak also needs
scope support or a substantive peak at least 75% as high. Qualified score is:

```text
bestSubstantiveSimilarity
  + (scopeSupport ? 0.03 : 0)
  + 0.02 * min(2, max(0, independentSupportCount - 1))
```

Up to eight evidence entries retain substantive support and eligible fragment
context. Geography, institution and person expansions require approved literal
identity grounding; person-specific identity rules supplement exact expressions.
Chronology receives no semantic admission. Consequently a high metaphor/fragment
score or nearby named entity is insufficient by itself.

`fuseRankings` uses reciprocal-rank fusion as a ranking signal:
`(lexicalRank ? 1/(60+lexicalRank) : 0) +
(semanticRank ? 1/(60+semanticRank) : 0)`, with ranks starting at one.
Admission is an independent union; fused rank never defines the quota.

## Admission and exclusion

[createInventory](../../src/classification/adjudication.ts) retains candidates,
ranks, evidence and reasons, including excluded questions.
[lexicalEligible](../../src/classification/admission.ts) protects priority and
deterministic IDs and the lexical-only per-dimension allocation:

| Dimension           | Balanced | Thorough |
| ------------------- | -------: | -------: |
| Subject and concept |  10 each |  14 each |
| Other dimensions    |   5 each |   7 each |

Semantic expansion adds qualified nonbaseline candidates: defaults are 3 each
for subject, concept and method, 2 each for other noncalendar dimensions and 0
for chronology. Baseline duplicates never consume independent addition slots.
Qualified additions can be semantic-only discoveries or existing low lexical
ranks. Diagnostic raw nominees/overflow need not be admitted. Required semantic
and identity evidence accompanies admitted questions.

[protectEssentialCandidates](../../src/classification/essential.ts) protects
source-supported title/abstract/framing, identity and other essential questions;
[publication-type recognition](../../src/classification/publication-types.ts)
adds protected or deterministic forms. Validated temporal mapping likewise
protects required calendar decisions. These protections are evidence-driven
routes, not a command to assign every exact phrase.

[adaptiveAdmission](../../src/classification/adaptive.ts) then considers
unadmitted noncalendar inventory terms. Title, abstract, contents, grounded
principal hypotheses, term-associated research framing, cross-section body
coverage or genre guidance can qualify. Ranking uses bounded signals:

```text
64*principalHypothesis + 48*title + 32*abstract + 24*contents
 + 24*scopedBody + 24*genreGuidance
 + min(3, bodySectionCount) + min(2, retrievalCorroboration)
```

Each named cue is an indicator, not a frequency. Repeated occurrences and cosine
values do not accumulate adaptive points. Queues sort by this score, lexical/rank
position and ID; per-dimension rounds spend a truncated global round on strongest
leaders. Defaults allow 160 overall, 32 additional and 8 additional per dimension.
Capacity is `min(maxAdditional, max(0,maxCandidates-protectedCount))`.
Already admitted lexical/semantic/deterministic questions remain protected even
when their count exceeds the nominal overall budget. Adaptive admission cannot
manufacture an absent inventory term or calendar scope.

```mermaid
flowchart TD
  L[Lexical rankings] --> B[Protected lexical baseline]
  S[Semantic rankings] --> Q[Context and identity quality gates]
  Q --> E[Independent semantic additions]
  B --> U[Admitted union]
  E --> U
  D[Essential and deterministic evidence routes] --> U
  U --> A[Bounded adaptive additions]
  A --> J[Adjudication inventory]
  J --> V[Evidence validation before assignment]
```

Candidates can be excluded for rank, semantic context, named identity, prohibited
semantic calendar admission or exhausted adaptive allocations. Admitted questions
can still remain unoffered when context/request budgets end. The diagnostics
separate those cases; exclusion is not a model rejection and omission is not a
negative scholarly judgment.

## Consequences and verification

The adjudicator evaluates admitted questions, not all vocabulary terms. Lexical
matches preserve explicit terminology; semantic additions can recover conceptual
language without that terminology. Both depend on extraction, attribution,
vocabulary wording, language coverage and budgets. A relevant term can be missed,
excluded, unresolved or withheld even when its vector was scored. Similarity does
not prove significant treatment, scholarly practice or parent-work identity.

The algorithms above are source-inspected. Existing
[vocabulary tests](../../tests/vocabulary.test.ts) cover normalization, lexical
search, relationships and validation;
[custom vocabulary tests](../../tests/configurable-vocabulary-5k.test.ts) cover
catalog identity/capabilities;
[additive retrieval tests](../../tests/additive-retrieval.test.ts) cover adverse
fused ranks, baseline protection, independent additions, fragment rejection,
identity/calendar exclusions and constrained expanded inventories.
[Relevance tests](../../tests/relevance-5e3.test.ts) and
[essential validation tests](../../tests/essential-validation-5g1.test.ts) cover
adaptive/protected questions and coverage. These are fixture-based regression
contracts, not a corpus recall measurement. Potential improvements include
additional language-aware lexical forms and evaluated allocation strategies;
neither is claimed as implemented. See [limitations](../user-guide/limitations.md).
