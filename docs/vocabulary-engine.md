# Vocabulary engine developer reference

This reference preserves deterministic lookup, normalization, scoring and inheritance
contracts, with hypothetical examples. For application-level candidate admission,
semantic retrieval and custom-vocabulary capabilities, read
[vocabulary and retrieval architecture](architecture/vocabulary-retrieval.md);
for actual adjudication and chronology, read
[classification architecture](architecture/classification.md). User tasks belong
in the [vocabulary guide](user-guide/vocabulary.md). See also
[provenance](provenance.md), [vocabulary changes](vocabulary-changelog.md) and
[all documentation](index.md).

### Lookup and retrieval

`engine.get(id)` resolves an opaque canonical ID exactly. `lookup(name)` accepts an ID, normalized preferred label or exact alias. `contextualLookup(expression)` separately returns all candidate IDs and the disambiguation note. `facet(id)` lists the entire facet. `relationships(id)` returns broader, narrower, implies and related terms with their definitions and scope notes. The complete approved term list is also available through `engine.vocabulary.terms`.

Controlled names follow the existing Python validator's normalization. The TypeScript normalizer includes full case-fold exceptions derived from Python's Unicode 13.0.0 data, uses per-code-point lowercase for other characters and applies the native runtime's NFKC normalization. This handles German sharp S, composed and decomposed characters, compatibility forms and Greek sigma. Unicode versions can differ for characters newly introduced after Unicode 13.

`engine.retrieval.matchText(text)` tokenizes Unicode letters, marks, numbers, connector punctuation and other nonspace punctuation. It indexes phrases by normalized first token and checks complete token spans with punctuation and spacing preserved after NFKC and whitespace normalization. Standalone all-uppercase letter/digit acronyms of 2–10 characters require the original case. Contextual expressions supersede overlapping canonical-label phrase signals in free prose. Each distinct expression supplies its candidate IDs, original expression, case rule, occurrence count and contextual guidance. For example, lowercase “who” and German “bis” do not produce WHO and BIS acronym signals. “Volksgemeinschaft” returns both the Nazi-specific and generic national-community candidates.

`engine.retrieval.search(text, {limit, offset, facets, expand})` returns ranked candidate records with definitions, distinctive scope, numerical scores, direct phrase signals, lexical matching words and relationship signals. The default page is 40 candidates. A caller can request another page using `nextOffset`, increase the limit, change facets or search all facets again. Each term has weighted lexical postings from labels and aliases (4), definitions (2), distinctive scope (1), facet name (0.25) and facet definition (0.15). Repeated occurrences of a word do not increase its contribution. Matching words receive inverse document-frequency weighting across the vocabulary. Phrase matches receive 32 (label), 30 (alias) or 24 (contextual candidate) points. Common English and German words and acronym tokens are excluded from lexical postings. Optional expansion adds two points per one-hop broader, narrower or related signal from phrase-matched seeds. Results are sorted by score and canonical ID, with scores rounded to three decimals. The full contextual candidate group is retained even if a page includes only some of its terms.

Lexical matches describe candidate relevance and require scholarly evidence before assignment. The retrieval mechanism cannot reliably recognize implicit subjects, paraphrases, complex arguments, inflected German forms, OCR errors or historical relevance in incidental mentions. A sufficiently large lexical score can outrank a phrase signal. Browsing complete facets and the full vocabulary is available for subsequent classification stages. Retrieval pages impose no maximum assignment count. No empirical precision/recall claims are made from the synthetic searches.

## Inheritance and classification decisions

The engine's `evaluate(assessment)` retains the input publication identity, decisions with independent evidence and rationale, and proposed missing concepts alongside the computed result. Each known term has a direct, inherited, uncertain or rejected status, with its original assessments, successful inference paths and blocked paths. The result records vocabulary and schema versions, assigned canonical IDs, conflicts and invalid IDs. Unknown IDs are visible but excluded from traversal. Repeated assessments with the same status retain their independent evidence. Conflicting statuses for the same ID are conservatively marked uncertain, retaining all assessments and recording a review-disagreement conflict.

Only explicit `implies` edges are traversed from accepted direct decisions. Every path is deterministic and deduplicated at the displayed-ID level. An unscoped uncertain or rejected intermediate assessment blocks that path and records a conflict. Another independent path or direct decision can still establish an assignment beyond that term. Calling `evaluate` again with changed decisions recomputes the entire result.

In geography, model judgments of low relevance, uncertainty or insufficient evidence affect direct assignment only. An ancestor reached by implication retains its inherited status and paths unless it has independently accepted evidence, in which case it retains direct status as well as the paths. A model rejection that cites a scope contradiction records a geographic scope disagreement for review, with the cited assessment and the surviving path. Explicit review decisions and the existing direct evidence requirements retain their role.

Deterministic title geography uses exact vocabulary matches in substantive
English and German title positions. A custom vocabulary can use its own
geographic labels and aliases with the same rules. Contextual expressions remain
candidate signals unless an optional `title_geography` rule identifies a
geographic member of the expression's candidate list. The rule accepts a
`term_id`, optional inclusive CE `years` pair, and optional whole-phrase
`context` cues for a title without dates. Direct title evidence and inherited
paths have separate provenance in classification diagnostics.

| Hypothetical direct term               | Automatic result                                                            |
| -------------------------------------- | --------------------------------------------------------------------------- |
| Bavaria                                | Germany → Central Europe → Europe                                           |
| United States in its North American frame | North America → Americas                                                |
| Eastern Front (Second World War)       | Second World War                                                            |
| 1940s                                  | 20th Century                                                                |
| Racial Citizenship                     | Race and Citizenship                                                        |
| Argentina                              | Latin America → Americas and South America → Americas, retaining both paths |
| Argentina with Latin America held in review | The Latin America path stops, while South America → Americas survives  |

Date hints, geographical scope, broader-only and related links never cause tag inheritance. The classification result remains an in-memory data structure. The engine itself does not persist or apply tags; application services handle reviewed writes separately.

## Chronological suggestions

Named period title assignments use the vocabulary's labels, aliases, and
unambiguous contextual expressions. An event or polity title expression can
identify an explicitly related, coextensive period when the expression serves
as a historical setting. The relationship does not imply either term in ordinary
inheritance. Verified title assignments are available independently of model
decisions and can be supplemented by publication evidence.

The optional `period_candidate_years` pair marks a broad period eligible for
protected retrieval when verified principal chronology falls within the window.
Where defined, geographic scope is checked against verified title geography.
Authorial scope and calendar evidence are supplied to ordinary adjudication.
The pair supplies no calendar assignments and does not by itself establish a
historical period.

`calendarCandidates(start, end = start)` accepts explicit positive integer years paired with `BCE` or `CE`. It returns each overlapping released calendar bin and its original date display, plus whether the finite bin is fully encompassed by the input interval. Reversed intervals and year zero are invalid. The open earlier-than-5000-BCE bin is distinct from the 50th Century BCE (5000–4901 BCE). The 1st Century covers 1–99 CE, the 2nd Century 100–199 CE, and 1940–1949 CE overlaps both the 1940s and 20th Century. BCE–CE ranges cross directly from 1 BCE to 1 CE. Years after 2099 CE have no released bins. Named periods and events do not appear in these suggestions. Their dates remain available as descriptive metadata. The caller must independently establish substantive historical coverage, including when a range overlaps several bins.
