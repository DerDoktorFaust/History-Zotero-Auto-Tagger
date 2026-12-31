# Working with the controlled vocabulary

[All documentation](../index.md)

A controlled vocabulary is a shared set of preferred terms, definitions and
relationships. It helps researchers find related publications consistently despite
synonyms, spelling differences and varying terminology. It is a scholarly aid:
valid terms and consistent identifiers do not establish a correct interpretation.

## The built-in vocabulary

The built-in **Scholarly History Vocabulary**, version **0.2.6**, contains **1,563
terms** across eleven classification dimensions: geography and historical political
entities; universal calendar chronology; historical periodization; historical
subjects; analytical concepts and intellectual traditions; events and processes;
institutions, organizations and social actors; named individuals; historiography,
theory and methodology; scholarly publication types; and other disciplines.

The [rendered vocabulary](../scholarly-vocabulary.md) gives definitions and rules.
See [licensing](../../LICENSING.md), [provenance](../provenance.md) and the
[vocabulary changelog](../vocabulary-changelog.md) for attribution, review boundaries
and version changes. Inclusion does not imply an exhaustive or neutral account of
all historical fields, languages or traditions.

A preferred label is the text rendered as a Zotero tag. Its stable identifier
separates identity from spelling. Definitions and scope notes explain what belongs
under a term; aliases capture synonyms or alternate names. Contextual expressions
nominate candidates that still require evidence. A word appearing in a publication
is not sufficient grounds to assign its matching term.

**Broader** and narrower relationships support browsing. Only the explicit
**implies** subset permits automatic inheritance; a broader relationship alone
does not. **Related** links connect associated terms without inheritance. Inherited
terms follow validated relationships from accepted evidence-led assignments; they
are not independent observations. Explicit rejections and conflicts matter.

When a subject has independent support, the proposal retains its direct
assessment and any paths that also reach it by inheritance. For example,
Slavery can remain a directly supported subject of a book that also investigates
Slave Trade. A controlled subject named in a table of contents and corroborated
in the main text receives priority for review. Direct assignment still depends
on substantive evidence.

Bavaria inherits Germany, Central Europe and Europe. United States inherits
North America and Americas when the publication substantively covers the
United States in its North American frame. Assess the places studied directly
when coverage centers solely on Hawaiʻi, overseas territories or activity abroad.
An uncertain model judgment about a broader place by itself leaves the inherited
tag in the proposal. A cited disagreement about scope is visible in review.

The title or subtitle can establish direct geography when it clearly names
where the subject is studied. For example, *Industrialization in Bavaria*
establishes Bavaria, and *A History of France and Germany* establishes both
countries. The classification retains that title evidence if inference fails.
Content analysis can add places that the title omits. A place used in the name
of a person, institution or quoted work needs independent scope evidence.

A title can establish a named historical period as a research setting. For
example, *Environmental History during the Cold War* establishes Cold War Era.
The Cold War event is assessed separately. Verified dates may nominate a broad
period for adjudication. A span of 1919–1939 by itself does not establish
coverage of the Weimar Republic.

Calendar chronology describes substantive historical coverage, not publication
date. The built-in calendar uses inclusive operational bins: its first CE century
is 1–99 CE, later CE centuries begin at the hundred (for example 1800–1899), and
BCE centuries follow descending BCE years with no year zero. Read the displayed
ranges. Named periods have interpretive scope and descriptive dates; overlap with
a date range does not assign a period or imply calendar tags. A broad date statement
does not demonstrate continuous treatment of every finer interval.

Publication form and scholarly character also differ. A journal article or book
chapter is a format; a specialized monograph, edited scholarly collection or review
requires the relevant structural/scholarly evidence. A title or Zotero item type
alone need not establish all of these. [Classification](classifying.md) explains
how these distinctions affect review.

## Browse and inspect

Open **Vocabulary Explorer…** in settings under **Classification → Controlled
Vocabulary** (also available from the plugin's tools). Choose a **Retained
vocabulary** to inspect, then search **Search vocabulary**, filter **Classification
dimension**, or enable **Hierarchy roots**. Search includes labels, identifiers,
definitions and equivalents. Use pagination for longer lists.

Select a term to read its definition, scope note, aliases, authority references
where present, and broader/narrower, related and implication links. Follow links to
inspect neighboring terms. Copy a label or ID when needed; use the term's actions
to find tagged publications or open usage statistics. Usage reports reflect the
chosen library and retained evidence, not scholarly importance or completeness.
See [Reports and statistics](reports-statistics.md) for current-tag, proposal and
ownership counts. Browsing or selecting a retained vocabulary in the Explorer
**does not activate it** for classification.

![Citizenship search results and selected term detail show classification dimension, definition, scope note, equivalents and child term.](../assets/screenshots/vocabulary-explorer.png)

_Search and inspect the built-in vocabulary before choosing terms. This frame uses public vocabulary content only._

## Import, validate and activate a custom vocabulary

1. Prepare a UTF-8 JSON file using the supported schema (example below). Keep it
   within the **8 MiB** import limit. Keep an independent copy of your original.
2. In **Classification → Controlled Vocabulary**, choose **Import JSON…**. Import
   checks format, unique identifiers and normalized labels/aliases, known dimensions,
   references, date structures, relationships and cycles. Unsupported fields and
   dimensions are rejected. Read validation errors and fix the source file.
3. Select the imported version under **Retained vocabulary**. Inspect its summary,
   terms and capability notices with **Vocabulary Explorer…**. Import retains a
   validated version; it neither activates it nor contacts a model server.
4. Choose **Use Vocabulary** to activate it for future work. Check the active
   identity before classifying or preparing vocabulary embeddings.
5. Use **Export JSON…** to save a retained version. To return, choose **Restore
   Built-in Default**. **Remove Imported Vocabulary** removes an import from the selection list. Removing
   the active import returns to the built-in default. Its source remains retained
   internally for historical resolution; this is not secure erasure. Export versions
   you need to select again before removal (reimport can restore selection). The
   built-in default cannot be removed. Removal does not undo tags.

Format validation establishes internal consistency, not scholarly quality,
coverage, rights clearance or suitability for your corpus. Review definitions and
relationships with domain expertise before applying results to a library.

## Minimal original example

Save this synthetic example as a JSON file. It deliberately offers just one subject,
so it cannot meaningfully classify a general research library. Schema field names
are included here because they are required to author an import; these are not
plugin preferences.

```json
{
  "schema_version": "1.1.0",
  "vocabulary_version": "example-1",
  "created": "2026-12-28",
  "name": "Synthetic Harbour Studies",
  "description": "An original one-term teaching vocabulary.",
  "status": "Synthetic example; not a research authority",
  "facets": [
    {
      "id": "subject",
      "name": "Historical subjects",
      "definition": "Objects of historical inquiry.",
      "assignment_rule": "Assign only for substantive treatment."
    }
  ],
  "classification_rules": ["Require substantive evidence for assignment."],
  "term_count": 1,
  "terms": [
    {
      "id": "subject.harbour-recordkeeping",
      "label": "Harbour Recordkeeping",
      "facet": "subject",
      "definition": "Historical practices of maintaining harbour administrative records.",
      "scope_note": "Use for substantive study of recordkeeping, not incidental archival citations.",
      "aliases": ["Port Administrative Recordkeeping"],
      "broader": [],
      "implies": [],
      "related": [],
      "authority_refs": []
    }
  ],
  "contextual_search_expressions": []
}
```

This example passes the implemented custom-vocabulary parser. It intentionally
produces capability notices: no calendar mapping and no specialized publication-type
rules. Its definition and alias are original teaching text; no private development
report or authority text is required.

## Capabilities and version effects

Custom dimensions are limited to the implemented set: geography, chronology,
period, subject, concept, event, institution, person, method, genre and discipline.
A subset is allowed, but declared dimensions must be used by terms. Relationships
must point to existing terms; implications must also be broader links, and related
links must be reciprocal. Arbitrary new dimensions or classification algorithms
cannot be added by importing JSON.

Chronology terms need supported calendar date structures. Without compatible
chronology terms deterministic calendar mapping is unavailable; a period dimension
alone does not provide it. Specialized publication-type rules require uniquely
matched structural meanings against the built-in reference (definition and scope
note in the same dimension); reusing a familiar label or ID alone is insufficient.
Generic controlled adjudication can still work. Read capability warnings instead
of assuming a successfully imported vocabulary has every built-in capability.

| Change                                | Consequence                                                                                                                                       |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Browse another retained version       | Inspection only; no activation or model request                                                                                                   |
| Activate/imported or restore built-in | Future jobs capture that exact identity; old proposals and applied tags are not rewritten                                                         |
| Change vocabulary identity            | Vocabulary vectors require the matching partition; document vectors can remain reusable for exact text under unchanged embedding settings         |
| Reopen old history                    | Uses retained vocabulary identity/snapshots where available; old labels/meanings should not be interpreted through a different current vocabulary |
| Compare results                       | Different/unknown vocabulary fingerprints prevent compatible consolidation, even if term IDs happen to match                                      |
| Resume saved job                      | Original vocabulary fingerprint and compatible execution settings/revision required; otherwise create a new job                                   |

Retained imports permit returning to prior versions. History snapshots and retained
catalog versions have different roles; keep versions you still need. Activation
does not translate previous assignments to a new vocabulary. To adopt changed
meanings, explicitly reclassify, review, and preview tag changes. See
[Embeddings](embeddings.md), [Comparison](comparing-models.md) and
[Batches and history](batches-history.md).

## Related guides and how it works

See [Settings](settings.md), [Workflows](workflows.md) and
[Limitations](limitations.md). For technical detail, read
[Vocabulary and retrieval](../architecture/vocabulary-retrieval.md) and
[Classification](../architecture/classification.md).
