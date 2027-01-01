# Scholarly vocabulary changelog

## 0.2.7 — Historical geography

- Ruhr Region recognizes Ruhr and Ruhr Area for the industrial region. [Ruhr
  University Bochum](https://www.ruhr-uni-bochum.de/mam/content/intoff/welcomecentre/guide_for_international_researchers__pdf_.pdf#page=60)
- Belgian Congo and Congo Free State are distinct historical entities. Both
  inherit Central Africa and have related links to the independent Democratic
  Republic of the Congo. [Royal Museum for Central Africa](https://www.afrikamuseum.be/en/discover/history)
- Tanganyika covers the historical mainland territory. It inherits East Africa
  and is related to Tanzania. [Library of Congress](https://www.loc.gov/item/a22000970)

## 0.2.6 — Principal subject discovery

All existing term IDs remain stable. The vocabulary adds **Environmental
Policy**, with English and German aliases, for substantive studies of
environmental regulation, conservation policy, and administration. The subject
is distinct from environmental movements, material environmental change, and
environmental history as a scholarly approach.

- Environmentalism → Environmental Change, Food History → Everyday Life and
  Material Culture, and War Aims → Foreign Policy are now related links.
  A study of a movement, food provisioning, or the aims of an internal conflict
  need not investigate those associated subjects.
- Repatriation inherits Migration. Nazi Racial Policy reaches Politics through
  Racial Persecution and Political Repression.

The classifier retains independently evidenced subject assignments alongside
their inheritance paths. Chapter topics named in a table of contents and
corroborated in the principal text compete ahead of body repetition within the
existing subject allocation. Both kinds of evidence still require adjudication.

## 0.2.5 — Historical periodization

All 1,562 term IDs remain stable. Among the 81 period entries:

- Ancien Régime, Confessional Age, and the European Enlightenment period now
  inherit Early Modern Period. Allied Occupation of Germany and Divided Germany
  inherit Postwar Germany. GDR Period reaches Postwar Germany through Divided
  Germany.
- Late Antiquity → Antiquity and Neolithic → Prehistory support browsing.
  Their transitional or regionally variable scopes warrant separate assessment.
  Renaissance and the Migration Period span different periodization frames.
  Nazi Period and Weimar Republic overlap the interwar era without implying
  it. Event, state, and period identities remain separate.
- Selected German names include *Frühe Neuzeit*, *Antike*, *Spätantike*,
  *Zwischenkriegszeit*, *Reformationszeit*, and *Sowjetzeit*. *Early Modern*
  can designate a period in a title such as *Warfare in Early Modern Europe*.

Early Modern Period has a conservative 1500–1800 CE window for candidate
retrieval. It makes the term available for adjudication when verified principal
coverage fits, taking confirmed title geography into account when available.
The window makes no assignment and supplies no calendar tags.

## 0.2.4 — Geographic title evidence

The inventory and inheritance relationships are unchanged. The revision adds
English and German geographic aliases and twelve contextual expressions for
the American South, Nazi-era Germany, the two German states during division,
and the German Reich. The existing controlled period aliases remain available.

The optional `title_geography` rule supplies an eligible geographic target
for an expression in a substantive title position. Where specified, the title
dates must fit the configured interval. An undated title can resolve a divided
German identity when it names an approved historical cue such as the Iron
Curtain. *Deutsches Reich* requires a dated scope within 1871–1918 to establish
German Empire. The classifier evaluates other uses from publication evidence.

## 0.2.3 — Geographic discovery

All 1,562 term IDs and schema 1.1.0 are retained.

- United States inherits North America and then Americas. Its scope covers the
  United States in its North American geographic and historical frame, including
  Alaska. For work centered solely on Hawaiʻi, overseas territories or U.S.
  activity abroad, assign the places substantively studied.
- Afghanistan inherits Asia through South Asia. Anatolia inherits Asia through
  West Asia and retains its Middle East implication.
- Prussia, the Holy Roman Empire, Austria-Hungary, the Austrian Empire, the
  Habsburg Monarchy, the Kingdom of Hungary and the Polish-Lithuanian Commonwealth
  inherit Europe. Their Central Europe associations remain available through
  related links. The corresponding scopes distinguish European polity coverage
  from constituent regions, successor states and overseas activity.
- The Qing Empire inherits Asia, with East Asia available as a related link.
- Assyrian Empire → West Asia and Carthage → North Africa remain browse-only.
  The empire-wide Assyrian term includes phases of rule in Egypt, and the
  Carthage term also covers the wider Punic polity.

Constantinople and Istanbul, the historical uses of Sudan, and more granular
German polity and borderland terms remain candidates for future scope work.
Previously saved results retain their vocabulary identity. Applied Zotero tags
require a separate reviewed reconciliation to reflect new inheritance paths.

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
