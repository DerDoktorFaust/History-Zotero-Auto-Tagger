# Classifying publications

[All documentation](../index.md)

[Getting started](getting-started.md) · [Embeddings](embeddings.md) · [Batches and history](batches-history.md) · [Review and tags](review-tags.md)

This guide describes development version **0.8.19** and built-in vocabulary
**0.2.2**. Classification saves proposals for review; it does not apply Zotero tags.

## Classify one or several publications

1. Check the publication's Zotero metadata, especially its title, abstract and item
   type. Open its attachments in Zotero to check that the intended text is local
   and readable. Configure an active [model connection](connections.md).
2. Select the bibliographic publication in the library list. You may instead select
   a child attachment whose parent is an eligible publication. Selecting a parent
   and several of its attachments still produces one publication target; selecting
   one child does not restrict analysis to that child alone.
3. Right-click and choose **Classify with AI**, or **Classify with AI (N
   publications)** for multiple publications. Ordinary Zotero regular bibliographic
   items are eligible, including books, book sections, journal articles, theses
   and other regular item types. Notes, annotations, feed entries, deleted items
   and standalone attachments are not publication targets. Unsupported or
   inaccessible selected items are reported rather than turned into publications.
4. In **Batch classification selection**, choose a processing policy and inspect
   the local counts and per-publication reasons. For an initial run, choose
   **Classify all selected publications**, then **Run selected mode**. See
   [selection policies](batches-history.md#choose-what-to-process) for repeat work.
5. Follow progress in the **Classification Manager**. One publication uses this
   same workflow as a batch. Closing the Manager leaves processing running.
6. Choose **View results**, select exactly one result with a proposal, and choose
   **Review selected results**. Read its outcome, evidence limitations and proposals.
   Continue with [review and safe application](review-tags.md).

To process several publications, select them together before step 3. The worker
processes them sequentially and saves each publication's outcome. Do not infer
that every publication succeeded from the fact that the job finished.

## What information is used

Bibliographic evidence includes the title, abstract, item type, authors, editors,
book authors, contributors and translators, together with publication date, place,
publisher, journal or book container and language where available. A good abstract
can clarify the argument that a short title leaves ambiguous. Creator names and
publishing places are context, not automatic evidence that the work studies those
people or places. Zotero notes, annotations and existing tags are not ingested as
classification evidence.

The plugin discovers the publication's local **PDF and EPUB** attachments through
Zotero. Both stored files and linked files can supply text if they are accessible.
A linked URL or an attachment that exists only remotely is not a readable local
file. The plugin does not download missing files, perform OCR or bypass DRM.
Other attachment formats do not supply document text for this workflow.

PDF extraction reads embedded text. Scanned, image-only pages can yield little or
no useful text; damaged or inaccessible files may fail. EPUB extraction reads its
text sections; protected, malformed or unreadable EPUBs may be unavailable. A file
opening successfully in a reader does not guarantee useful extracted text.

Multiple PDF/EPUB attachments are considered together, with source identities and
individual outcomes. These might be volumes, chapters, supplementary material or
reviews, rather than interchangeable copies of the complete work. Local cues infer
source roles; filenames and titles alone do not establish identity with certainty.
Check source notices when the attachments have ambiguous relationships.

A review attached to a book may provide attributable discussion of that book. It
must not redefine the parent as a book review, transfer the reviewer's own methods
to the book or count repeated commentary as independent primary evidence.
Supplements require relevance and attribution to the parent work. If the selected
bibliographic publication is itself a review, classification concerns that review
as a publication, rather than simply copying the form of the work reviewed.

## Selected evidence and missing text

The classification model receives **representative passages**, bounded by the
available text and processing limits. It does not necessarily receive every word
or page. Selection attempts to represent the work's subject and argument, but can
miss a theme concentrated in an unsampled chapter. Multiple attachments, unusual
layout, weak extraction and long works make source and coverage notices especially
important. Extraction coverage and model evidence coverage are different things.

When no readable full text is available, metadata can still support a proposal.
A metadata-only result is limited by the quality and scope of the title and
abstract. Missing or unreadable expected attachments can trigger attention;
missing text does not mean that the work has no relevant subjects. If only some
attachments succeed, remaining evidence may be partial. Correct the metadata or
make readable text available through your normal Zotero workflow, then classify
again when more evidence is needed. No automatic OCR repair is provided.

## Scholarly dimensions, rather than a list of words

A historian needs to distinguish _what a work studies_, _how it interprets it_ and
_what kind of publication it is_. An incidental reference to a city or thinker is
not necessarily a subject. Classification assesses terms from a controlled
vocabulary with definitions and relationships, seeking substantive scholarly
relevance rather than copying frequent words.

For an original fictional publication such as _Canals, Credit and Provincial
Government, 1760–1830_, useful questions would include whether credit is a central
analytical concept, which places are actually studied and what period the argument
covers. The title alone cannot settle those questions or guarantee particular tags.

| Dimension   | Question it helps answer                                   |
| ----------- | ---------------------------------------------------------- |
| Subject     | What substantive topics does the work study?               |
| Concept     | Which analytical ideas organize its interpretation?        |
| Geography   | Which places or regions are part of its subject?           |
| Chronology  | What calendar span does the subject concern?               |
| Period      | Which named historical periods are substantively relevant? |
| Event       | Which historical events are studied?                       |
| Institution | Which organizations or institutional bodies are studied?   |
| Person      | Which people are objects of study?                         |
| Methodology | Which research or analytical methods does the work use?    |
| Discipline  | Which scholarly disciplines characterize the work?         |
| Genre       | What scholarly or publication form does it have?           |

Availability depends on the selected vocabulary's terms and supported capabilities.
An empty dimension can mean no supported assignment was found; check whether that
dimension was evaluated before treating it as a negative conclusion. Neither the
vocabulary nor the model guarantees every relevant term or historical accuracy.

**Subject chronology is distinct from publication date.** A book published recently
about eighteenth-century taxation should be assessed for its historical subject
span. Calendar chronology and named periods also serve different purposes: a year
range is not automatically evidence for every conventional period it overlaps.
Chronological proposals can be too broad, narrow or based on a misread passage;
review them against the work's actual scope.

Publication-type classification considers the bibliographic item and evidence
about the parent work. A journal article, book section, monograph, edited collection
or review has a structural identity distinct from its historical subjects. An
attachment's form should not silently override that identity.

The vocabulary relates narrower terms to broader ones and can imply related
assignments. A broader proposal may therefore be **inherited** from a narrower
assignment, rather than independently assessed. Inspect its inheritance explanation.
A broad term does not imply that every narrower term applies. The
[vocabulary guide](vocabulary.md) gives further context.

![Review of a fictional book lists ten proposed tags and eleven evaluated dimensions.](../assets/screenshots/classification-review-dimensions.png)

_The synthetic example separates direct and inherited proposals from accepted terms. Dimension validation does not certify historical accuracy._

## Interpret completion and attention

| Indicator                                     | How to use it                                                                                                                                                       |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Successful classification / Completed         | Processing produced a result under its limits; review remains a scholarly responsibility.                                                                           |
| Completed with informational notices          | Read the notices. Not every warning requires a rerun.                                                                                                               |
| Needs Attention                               | Inspect the stated reason, such as failed primary extraction, unavailable service or substantial decision/analysis coverage loss.                                   |
| Incomplete / Completed with unresolved issues | The retained processing outcome records missing coverage or unresolved judgments. The presentation may distinguish significant problems from informational notices. |
| Failed                                        | Inspect the error; a usable proposal may be absent. Fix the cause before retrying.                                                                                  |
| Partial evidence or partially embedded        | Describes a limited source/cache condition, not proof of complete classification or applied tags.                                                                   |

The Manager's presentation summarizes practical attention needs; it does not
replace the saved outcome or certify the scholarship. Review individual results
when evidence is metadata-only, sources are ambiguous, chronology or publication
form looks implausible, important dimensions were not evaluated, judgments are
uncertain or the work matters to a consequential research decision. Also inspect
a representative sample of apparently successful results before bulk application.

Proposals, accepted review decisions and applied Zotero tags are three separate
states. See [Review and safe tag management](review-tags.md) before writing tags.

## Related guides and how it works

See [Vocabulary](vocabulary.md), [Settings](settings.md),
[Troubleshooting](troubleshooting.md) and [Known limitations](limitations.md).

Use [Batches and history](batches-history.md) for repeat processing and recovery,
[Embeddings](embeddings.md) for optional semantic preparation, and
[Privacy and security](privacy-security.md) for evidence transmission and storage.
For technical detail, read [Documents and evidence](../architecture/documents-evidence.md),
[Classification](../architecture/classification.md) and
[Vocabulary and retrieval](../architecture/vocabulary-retrieval.md).
