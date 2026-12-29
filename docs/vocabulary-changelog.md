# Scholarly vocabulary changelog

## 0.2.2 — 27 December 2026

Phase 5J.1.2 adds **Book** (`genre.book`), **Dissertation or Thesis** (`genre.dissertation-thesis`), **Conference Paper** (`genre.conference-paper`) and **Report** (`genre.report`), with scope notes and English/German aliases. The vocabulary contains **1,562 terms**, including **31 publication types**. All 1,558 previous term records, definitions, relationships, facets and classification rules are unchanged. New forms are independent top-level entries without automatic implications.

Reliable parent bibliographic metadata establishes the new forms, independently of scholarly structure and intellectual character. Conference papers exclude oral presentations and whole proceedings volumes; publications discussing reports do not acquire Report. Compatible caches use the existing additive extension to retain document and term vectors while embedding four additions.

## 0.2.1 — 27 December 2026

Application-independent bibliographic supplement (Phase 5J.1.1). Adds **Journal Article** (`genre.journal-article`) and **Book Chapter** (`genre.book-chapter`) to Scholarly publication types, with explicit definitions, parent-publication scope notes, synonyms and German equivalents. Both are independent top-level forms with no automatic implications. Reliable parent bibliographic metadata can establish these two forms; interpretive genre rules remain unchanged. The vocabulary now contains **1,558 terms**, including **27 publication types**. All 1,556 prior term records, facet definitions and classification rules are preserved.

Existing document vectors remain reusable; compatible vocabulary caches extend with only the two new term queries after model verification. Other proposed fundamental forms require separate approval.

## 0.2.0 — 22 December 2026

Reviewed vocabulary revision for plugin development. All 1,544 existing term IDs and their facets are preserved. The release contains 1,556 terms in the same 11 facets. Schema 1.1.0 adds a contextual search index.

### Historical and conceptual changes

- Corrected 18 automatic relationships covering geographical containment, anti-Jewish persecution, rehabilitation, disability classification, military injuries, pensions, veteran reintegration, transfer history, network analysis, writing, slavery, documentary editions, imagined communities, coloniality and state capacity. Added the 15 warranted implications in the review, including Racial Citizenship → Citizenship, Racial Hygiene → Eugenics and Large Language Models → Language Models. Political Ideologies is a browse-only parent for National Socialism.
- Clarified the dates, identities or scope of Soviet Period, Postwar Germany, Gleichschaltung, German colonial territories, Kraków, Warsaw, Volksgemeinschaft, General Staff, Bundesrat and modern Reichstag. Distinguished historical subjects, approaches and scholarly genres using targeted scope notes and associations.
- Split ambiguous historical concepts with stable successor IDs. Berlin Blockade, First Battle of the Marne (1914), Migrations of Late Antiquity and Victims and Survivors retain their original IDs. Their distinct new concepts are Berlin Airlift, Second Battle of the Marne (1918), Migration Period (Era), and the separate entries Victims and Survivors. Existing assignments involving these concepts need contextual review before narrowing.
- Added seven substantively warranted concepts from the review. Nazi Murder of Disabled People, Forced Sterilization, Nazi Genocide of Roma and Sinti, Military Comradeship, Repatriation, Recognition of States and Monetary History. Aktion T4 now denotes the centralized killing program and inherits the umbrella event. Broader studies of Nazi patient killings can receive the umbrella directly.
- Added 34 contextual search expressions, including historically ambiguous names, German usages, former aliases and short organizational acronyms. Exact aliases remain uniquely normalized. Free-text matches suggest candidates, with original case and contextual evidence required for acronyms.
- Retained the 71 century bins, earlier open bin and 23 decade bins. Deferred optional earlier decades, additional named periods, general geographic and biographical expansion and SKOS export changes.


## 0.1.0 — 22 December 2026

Initial faceted vocabulary. Original historical evaluation reports remain private.
Public attribution and original-content licensing are described in [provenance](provenance.md).
