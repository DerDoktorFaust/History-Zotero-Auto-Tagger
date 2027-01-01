# Classification and adjudication

[All documentation](../index.md)

Classification in 1.0.0 constructs an evidence-checked proposal over approved
vocabulary IDs. Retrieval, model judgment, local validation, deterministic rules
and hierarchy closure are separate operations. This page follows
[classifyPublication](../../src/classification/pipeline.ts) and
[adjudicate](../../src/classification/adjudication.ts); it complements
[Classifying publications](../user-guide/classifying.md),
[Review and tags](../user-guide/review-tags.md) and
[Settings](../user-guide/settings.md).

## Dimensions and execution order

The engine's active facets determine required dimensions, including when a custom
vocabulary supplies only a supported subset. The built-in vocabulary asks eleven
kinds of question:

| Dimension ID  | Scholarly question                                                       |
| ------------- | ------------------------------------------------------------------------ |
| `geography`   | Which places/regions are substantive settings or objects?                |
| `chronology`  | What calendar scope is investigated?                                     |
| `period`      | Which named historical periods are substantively treated?                |
| `subject`     | What is the publication about?                                           |
| `concept`     | Which analytical concepts frame its interpretation?                      |
| `event`       | Which events receive substantive treatment?                              |
| `institution` | Which institutions/organizations matter to the work?                     |
| `person`      | Which identifiable people receive substantive treatment?                 |
| `method`      | Which research methods are employed or substantively engaged?            |
| `genre`       | What is the parent publication's form, structure or scholarly character? |
| `discipline`  | What scholarly orientation/framework does the work establish?            |

A dimension does not need a positive assignment to be evaluated. “Not applicable”,
“no applicable approved terms”, uncertain and not fully evaluated have different
meanings. [dimensions.ts](../../src/classification/dimensions.ts) defines dimension
records/coverage; the current adjudicator derives statuses from admitted decisions,
deterministic results and explicit checks for empty dimensions. A missing check
is not a negative answer.

```mermaid
flowchart TD
  E[Eligible source passages] --> S[Optional semantic preparation]
  S --> A[Representative concept and temporal analysis]
  A --> T[Validate initial scope and derive calendar bins]
  T --> C[Lexical and semantic inventory]
  C --> P[Essential and publication-form rules; adaptive admission]
  P --> B[Dimension-balanced candidate batches]
  B --> R[Structured response and evidence checks]
  R --> F[Focused bounded repair for recoverable gaps]
  F --> R
  R --> D[Refresh deterministic calendar and inherited decisions]
  D --> H[Reduce redundant ancestors and evaluate implication closure]
  H --> O[Reconcile coverage and save proposal]
```

The repair loop is bounded. Derived decisions also refresh between batches,
allowing verified scope/ancestors to resolve required questions without asking the
model to assess them independently. Excluded inventory terms remain diagnosable.
See [retrieval](vocabulary-retrieval.md) and [documents](documents-evidence.md)
for admission and passage selection rather than duplicating those algorithms here.

## Application responsiveness

Zotero's PDF worker extracts text asynchronously. The add-on gives Zotero event
loop turns during local PDF text counting, passage preparation, cache
validation, semantic and lexical ranking, adjudication preparation, and compact
diagnostic capture. Yielding points check the current cancellation signal.
Lexical retrieval ranks each repeated query once and takes the same per-facet
results. Candidate evidence ranking reuses normalized passage features.

The Classification Manager coalesces progress updates. The worker still commits
each publication's checkpoint before advancing. Large JSON reads, writes, and
individual native operations can still delay input. See the
[cooperative scheduling helper](../../src/cooperative.ts).

## LLM questions, schemas and budgets

Initial analysis asks for short facet-specific concepts, evidence refs, a few
retrieval queries and structured subject ranges. `parseAnalysis` limits and
normalizes this output. Concepts are retrieval hypotheses, not approved tags.
An initial malformed/truncated scope analysis can receive a smaller repair when
remaining requests permit; it does not gain an unlimited retry loop.

`planBatches` processes protected essential candidates before ordinary admitted
candidates, rotating facet queues in groups of up to four within the configured
batch size. A partially filled essential batch can accept ordinary questions.
Dimensions with no admitted candidates get explicit applicability checks.
Verified deterministic decisions can be removed from model questions while
remaining in coverage accounting.

For each batch the model sees dimension assignment/relevance/scholarly rules,
expected IDs, candidate labels/definitions/aliases/distinctive scope, required
references, selected passage text and location, contextual-source attribution and
bounded parent identification context. Recovery adds the prior judgment and
validation issues where appropriate. Chronology-bearing requests expose observed
calendar expressions and frame constraints. Authoritative rubric and schema code
is in [adjudication.ts](../../src/classification/adjudication.ts),
[responses.ts](../../src/classification/responses.ts) and
[temporal-scope.ts](../../src/classification/temporal-scope.ts).

`adjudicationSchema` uses flat required decision objects rather than conditional
facet-specific object shapes. It specifies one decision per expected ID, evidence
reference enums, rationale and a scholarly relationship/explanation object. Scores
mean **0 inapplicable**, **1 incidental**, **2 significant**, **3 central**, or
**null uncertain**. A score of 2 or 3 is only a positive judgment awaiting local
validation; it is not an assignment probability.

[LocalModelClient.complete](../../src/llm/client.ts) uses the configured
OpenAI-compatible chat endpoint. Automatic structured mode can negotiate away
unsupported optional schema/reasoning controls within at most two transport
attempts per logical request; forced schema mode retains its contract. Specific
transient HTTP responses can receive one delayed retry. Transport loss/timeouts
do not start an overlapping retry that might leave two server generations running.
JSON parsing accepts the supported object/fence form, not arbitrary prose as a
successful decision. Finish reason `length` records truncation and throws.

`RequestBudget` counts every transport attempt, including negotiation/retry,
against configured request and elapsed-time limits. Each timeout is bounded by
both the per-request timeout and remaining deadline. `fitsContext` estimates
UTF-8 bytes divided by 2.5 (rounded up), includes serialized messages/schema plus
128 overhead tokens, reserves generation tokens, and adds a margin of
`max(384,ceil(0.1*contextTokens))`. This is a conservative heuristic, not the
server's tokenizer or proof of backend context fit.

The pipeline estimates usable characters from context minus output reserve and
margin. Batch size also adapts to output capacity and **reported** reasoning-token
share, rather than guessed model identity. Required candidate evidence is preserved
while optional evidence is removed; if necessary candidates move to later batches.
If one candidate plus its rules/evidence cannot fit, it becomes context-blocked,
not silently rejected. Embedding preprocessing has a separate request/time budget;
its elapsed time is offset from the classification deadline. Extraction, packet
preparation and storage mean neither budget is a strict whole-operation timeout.
See [embeddings/caches](embeddings-caches.md) and the settings reference.

## Expected decisions, repair and unresolved work

`validateBatch` compares expected IDs with returned IDs independently of JSON
syntax. Unknown/unsupplied IDs cannot enter the assigned set. Missing objects,
duplicates (even matching duplicates), invalid score types, missing/empty rationale,
missing/nonstring evidence arrays and duplicate evidence refs fail structural
coverage. Evidence refs outside the offered packet are recorded as evidence
issues even when the decision object is otherwise structurally valid. The local
validator remains necessary when the server claims schema compliance.

`recoverPartialDecisions` salvages only complete JSON objects from a truncated
`decisions` array. It never completes partial fields, invents a score or treats
omission as rejection. Valid earlier judgments remain available. Later judgments
that would turn a preserved positive into a nonpositive are recorded as
disagreement rather than silently erasing it. A preserved positive still requires
validation; preservation is not automatic acceptance.

Focused recovery considers missing/invalid candidates and withheld positives,
not already valid negatives. Candidates are ordinarily offered at most twice.
A withheld positive needs additional relevant evidence or a repairable scholarly
relationship contract; resending an unchanged evidence packet is not a repair.
Recovery requests have an allowance initialized to
`min(4,max(1,floor(remainingRequests/2)))`, still subject to the global budget.
Two consecutive recovery responses with no structurally valid decisions stop
recovery. Context blocks, service failure, cancellation and exhausted budgets
leave explicit unresolved/not-offered states.

The following pseudocode summarizes the actual stages; helper names encompass
the detailed checks rather than implying every candidate always reaches a call:

```text
make eligible passages; optionally prepare semantic matches
analyze representative evidence; validate/map initial temporal claims
retrieve rankings; create inventory
protect essential questions; recognize publication forms; add adaptive questions
plan protected-first, dimension-balanced batches and empty-dimension checks
while initial or permitted recovery work remains and service is usable:
    refresh derived calendar/ancestor decisions
    preserve essential evidence; shrink/defer questions to fit context/output
    if context or request budget blocks work: record unresolved state
    otherwise request decisions; recover only complete partial JSON objects
    compare expected IDs; validate positive evidence and dimension contracts
    retain judgment, validation, disagreement and provenance separately
derive dimensions; reduce redundant explicit ancestors; evaluate implications
reconcile selected IDs, conflicts, coverage and completion; return proposal
```

## Evidence and scholarly validation

[citations](../../src/classification/responses.ts) resolves IDs against supplied
passages. A bare reference cites the complete short passage. An explicit quotation
must occur literally after NFC/whitespace normalization in that reference; it is
not silently repaired or borrowed from another passage. Item-type evidence is
eligible only for genre. Contents can corroborate but cannot alone make the
citation set substantive. Secondary evidence must be attributable; for method
and discipline it also needs parent-practice attribution. It cannot establish
genre through this citation gate.

Sufficiency requires a title/abstract or other eligible scope statement, at least
two body references, or body plus primary contents. Explicit primary research
argument and attributed secondary parent-scope statements can supply scope.
Repeated contextual descriptions are deduplicated, and secondary reviews of a
parent share one corroboration group. Valid location/text references establish
provenance, not truth of interpretation.

`validateDecisions` combines citation validity/sufficiency, a nonempty rationale,
[scholarlySupport](../../src/classification/scholarly.ts),
[genreSupport](../../src/classification/genre.ts), calendar support and specific
purpose/identity checks. For example, a reference list does not make a publication
a Bibliography; citing sources does not make it a Primary Source Collection;
reviewing prior scholarship in an introduction does not alone establish a research
review. Ambiguous place/period names need locality evidence. Named-person/city
corroboration can add verified inventory references with explicit provenance;
semantic proximity alone cannot establish identity.

Method positives require actual employment, theoretical engagement, substantive
evaluation or scholarly discussion as allowed by the method contract. Discipline
positives require disciplinary orientation, theoretical engagement or substantive
evaluation; `employed` by itself is incompatible with the discipline contract.
A substantive explanation is required. Historical actors' practices, source
materials/products alone, reviewers' own methods and incidental mentions do not
establish the author's method or orientation. Relationship repair must return a
compatible supported contract rather than relabel an incompatible value silently.

An unsupported positive is **withheld**, retaining its model score, rationale,
citations and issues for review. It does not become an accepted direct assignment.
A null judgment remains pending/uncertain; 0 and 1 are nonpositive assessments,
with incidental score 1 marked `direct_only` so it need not veto valid inheritance.
These local tests reduce identifiable mistakes but do not implement a universal
semantic proof that a passage supports a term.

## Calendar scope

Dates can describe publication, cited scholarship, background, reception or the
historical object being investigated. Calendar classification therefore needs
validated **temporal scope**, not extraction of every year. Named periods also
carry contested/conventional meanings and must not supply invented exact dates.

[temporal-scope.ts](../../src/classification/temporal-scope.ts) parses supported
numeric, decade, ordinal-century, English/German natural-language range,
approximate and open expressions, including BCE/CE markers. It handles forms
such as “between 1882 and 1894”, “from 1882 to 1894”, “1880s” and explicitly named
centuries. Unsupported language or ambiguous expressions can fail parsing.
Each new classification runs a chronology-only request before topical analysis.
It shares the publication time and request budget and reserves at most one recovery.
The model returns typed interval endpoints and offered evidence references. The
validator maps supported intervals to canonical calendar tags and ancestors.
Topical requests omit calendar candidates and temporal output. Validated named
periods can supply independently dated conservative evidence through the same
mapping rules without another request. Review diagnostics retain chronology
request counts, elapsed time, and outcome across provider modes.
Existing connection profiles use this workflow automatically. Saved results
retain the original assignments and diagnostics.

Historical years are positive integers plus era; year zero is prohibited.
Temporal interval arithmetic uses `BCE -> 1-year`, `CE -> year`, keeping 1 BCE
and 1 CE adjacent. Vocabulary interval lookup uses signed historical endpoints;
no historical year zero is introduced by either representation.

The dedicated request asks for endpoints and evidence references. Each endpoint
states its unit, value, era and qualifier. An unknown endpoint represents open
or unverified coverage, and a point repeats its endpoint. Separate rows represent
disjoint intervals. The adapter supplies the internal version 2 representation,
including the proposed substantive role and inclusive boundary convention. The
validator derives effective precision and calendar granularity from the
expression and evidence. The same mapper still understands earlier recorded
date strings. Source-date recognition normalizes Unicode decimal digits and
preserves the original citation. Font-specific private-use numbers need
independently verified readable evidence.

The internal representation also retains role, certainty, basis and continuity.
Principal, secondary,
historiographical and reception roles can support coverage, with the last two
requiring that the work investigates scholarship or reception itself. Background, incidental,
publication and uncertain roles are excluded from substantive mapping. Publication
context, bibliography, archival identifiers and ineligible secondary text cannot
supply principal endpoints. `principalFrameConstraints` detects explicit title
frames; these limit consistency but do not count as observed subject dates.

[mapSubjectRanges](../../src/classification/chronology.ts) checks structure,
parseability, eligible cited provenance, sufficient scope, continuity and
independently observed endpoints. Literal authoritative parent-scope expressions
can corroborate claims. Confident synthesized endpoints need a substantive
rationale and separate body evidence; they cannot bridge a large unobserved gap.
Discontinuous scope needs separate intervals. Principal claims outside an explicit
frame are withheld. Open scope never gains an invented present-day endpoint;
only an exact released open bin can map directly from an appropriate expression.

```text
for each temporal claim:
    validate shape, substantive role, scope certainty and expression
    resolve eligible parent evidence and check scope/endpoint support
    reject unsupported, contradictory, discontinuous or out-of-frame scope
    if open: map only a supported exact approved open bin, else withhold
    else choose approved overlapping bins at supported precision:
        exact narrow scope up to 50 inclusive years -> decades where available
        broad or century scope -> centuries, without blanket decade expansion
        approximate or uncertain endpoints -> coarse support with boundary safeguards
    retain mapped/excluded/withheld trace and source provenance
corroborate supported principal bins and conservative fallbacks where warranted
preserve deterministic calendar results and required ancestors
```

The fine/coarse rule also prevents broad century proof from promoting a contained
short hypothesis to decades. If decades do not cover a validated interval's
portion in a century, the mapper retains the relevant coarser bin. Explicit
century expressions nominate only the stated century labels; separate centuries
do not fill the gap. Explicit authorial evidence can verify a model's proposed
approximate years. Genuinely approximate continuous coverage supports only the
centuries reached by its conservatively buffered interior. Exclusive boundaries
require explicit source support before adjusting endpoints.
The main mapper and observed-year recovery share the inclusive span policy.
A verified century can be retained when narrower coverage or exact endpoints remain
uncertain. In that case chronology can be partial while the verified tags remain
available for review.

`mapSupportedPrincipalBins` can recover independently dated principal bins without
inventing exact continuous ranges. `calendarScopeFallback` is narrower still:
literal supported decade hypotheses or a central validated named period can
constrain independently observed dates. It requires corroborating references and
distinct observations, stays within approved coarse bins (or a supported decade),
and does not fill unobserved intervening bins. It does not rescue arbitrary
fabricated endpoints. A positive calendar term judgment without verified scope
remains withheld. Verified scope can supersede weak ordinary calendar negatives;
raw judgments and derivation provenance remain inspectable.

### Released operational calendar boundaries

The actual [vocabulary](../../vocabulary/scholarly-vocabulary.json) and
[validator](../../src/vocabulary/validation.ts) define these inclusive bins:

| Calendar class       | Implemented boundaries                            |
| -------------------- | ------------------------------------------------- |
| BCE centuries        | 5000–4901 BCE through 100–1 BCE, in 100-year bins |
| First CE century bin | 1–99 CE                                           |
| Later CE centuries   | 100–199 through 2000–2099 CE                      |
| Decades              | 1800–1809 through 2020–2029 CE                    |
| Open early bin       | Before 5000 BCE (ending at 5001 BCE)              |

There are 94 closed bins (71 centuries and 23 decades) plus the open bin. CE
00–99 boundaries differ from conventional 01–00 century wording. For example,
1900 belongs to the released 1900–1999 bin, while explicit “nineteenth century”
wording nominates that century label without adding a boundary-only twentieth
century. Boundary notices preserve this distinction rather than silently changing
the vocabulary. Decades imply their containing century; century bins do not imply
named periods. Named period/event extents have `inherit_calendar:false` and are
not automatic calendar assignments. Calendar overlap likewise does not establish
a named period's substantive relevance.

## Publication type and parent identity

[recognizePublicationTypes](../../src/classification/publication-types.ts) maps
reliable parent item types to available structural terms: journal article, book
chapter, book, thesis, conference paper and report. This is deterministic
bibliographic form evidence, not a claim that item metadata is always correct.
It does not infer Book Review from `journalArticle`.

Other forms distinguish bibliographic form, scholarly structure and intellectual
character. Explicit parent-work self-description plus required corroboration can
establish an edited scholarly collection or focused authored monograph. Tentative
attachment roles and secondary reports can nominate protected questions, but
cannot make those forms deterministic. Conflicting collection/monograph/edition
or chapter cues remain conflicts for adjudication. Documentary editions, review
purpose, biography, synthesis, historiographical intervention and state-of-field
character require interpretive assessment under the implemented rules.
[genre.ts](../../src/classification/genre.ts) additionally checks purpose and
consistency. A chapter does not inherit its containing edited volume's genre;
a review attached to a monograph does not turn that monograph into a review.

## Final assignments, provenance and completion

`reduceRedundant` removes redundant direct ancestor assessments where appropriate;
[VocabularyEngine.evaluate](../../src/vocabulary/engine.ts) delegates to
[evaluateAssessment](../../src/vocabulary/classification.ts). The result stores
assessments and inference paths per term. Direct decisions include locally
validated model decisions and deterministic calendar/form assessments; their
origin remains in inventory/history/trace records. Inherited terms come from
approved `implies` closure. A merely broader/related relationship cannot propagate
an assignment. Conflicting direct statuses become uncertain. An explicit uncertain
or substantive rejected target blocks implication and records a conflict;
`direct_only` incidental rejection can yield to inheritance. Only direct and
inherited statuses enter `assignedTermIds`.

Final dimension selections are reconciled with the surviving assigned set and
hierarchy conflicts. Accepted inheritance can classify a valid dimension without
independent significance for each ancestor. An empty final selection or conflict
can leave a dimension unresolved.

`candidateCoverage` counts retrieved, admitted, excluded, offered, valid,
deterministic, missing, invalid, positive, withheld and unresolved questions.
Decision coverage means each admitted question has a structurally valid judgment
or deterministic result. Full completion additionally requires evidence and
dimensional resolution. It says nothing about unseen vocabulary terms. The
proposal separately records extraction completeness and evidence sampling.

[classificationCompletion](../../src/classification/completion.ts) returns:

| Internal outcome                 | Meaning                                                                                               |
| -------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Incomplete                       | Admitted decision coverage or required dimension evaluation is missing.                               |
| Completed with unresolved issues | Decisions exist but uncertainty, withholding, conflicts, invalid IDs or incomplete validation remain. |
| Completed with notices           | Coverage/validation resolved, with recorded warnings such as sampling.                                |
| Completed                        | Required processing resolved without recorded warnings.                                               |

Exceptions/no usable retained result can produce Failed at the controller/queue
boundary. Partial work can retain valid proposals for explicit review; a completed
job can contain failed or incomplete publications.
[processingPresentation](../../src/classification/presentation.ts) separately maps
material extraction/service/coverage loss to **Needs Attention**. It does not turn
every notice or small unresolved set into an operational failure. Consequently
attention, internal completion, source coverage, scholarly confidence and applied
tag state must not be treated as synonyms. Completed classification never means
proven scholarly accuracy. Saving the proposal does not apply tags; the separate
[review/application workflow](../user-guide/review-tags.md) requires authorization.

## Source evidence and known limits

The described algorithms are source-inspected. Existing
[adjudication](../../tests/adjudication.test.ts) and
[essential validation](../../tests/essential-validation-5g1.test.ts) tests cover
missing/duplicate/malformed decisions, bounded grouped recovery, preserved
positives and evidence withholding. [Candidate evidence](../../tests/candidate-evidence.test.ts),
[relevance](../../tests/relevance-5e3.test.ts) and
[consistency](../../tests/consistency-5e31.test.ts) tests cover scholarly grounding
and inheritance conflicts. [Dedicated chronology](../../tests/dedicated-chronology-5j2.test.ts),
[final chronology](../../tests/final-chronology.test.ts) and
[chronology reliability](../../tests/chronology-reliability.test.ts) cover BCE/CE,
operational boundaries, coarse scope, fabricated endpoints and source exclusions.
[Publication form](../../tests/publication-types-5j1.test.ts),
[bibliographic form](../../tests/bibliographic-forms-5j12.test.ts) and
[attention](../../tests/attention-8a1.test.ts) tests cover structural and presentation
contracts. These synthetic/mocked regressions demonstrate failure cases addressed
by the current design, not an independently measured accuracy claim or an invented
history of design decisions.

Finite context, missed retrieval, heuristic attribution/temporal parsing, incorrect
metadata and fallible model interpretation remain limits. Broader language support,
evaluated evidence selection and calibrated model-quality studies are possible
future work requiring separate implementation/evidence. No new classification
experiment is part of this documentation. See [limitations](../user-guide/limitations.md).
