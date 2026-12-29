# Getting started

[All documentation](../index.md)

[Project home](../../README.md) · [Model connections](connections.md) · [Privacy and security](privacy-security.md)

This guide describes version **1.0.0**, with classification revision **8b1.4** and
built-in vocabulary **0.2.2**. Version 1.0.0 is prepared for publication and is not
yet publicly available. The
[source repository](https://github.com/DerDoktorFaust/History-Zotero-Auto-Tagger)
remains private until owner-authorized publication.

## What the plugin does

History Zotero Auto-Tagger helps professional historians, graduate students,
digital humanities researchers and other scholars organize publications in Zotero.
It reads bibliographic information and available local PDF or EPUB text, then asks
a language model to assess relevant scholarly categories.

A **controlled vocabulary** is an organized set of approved terms with definitions
and relationships. The plugin proposes terms from that vocabulary, rather than
asking AI to invent unrestricted tags. Categories can describe subjects, analytical
concepts, places, chronology, methods and publication forms. Broader terms may
follow from the vocabulary's relationships. See the existing
[vocabulary guide](vocabulary.md).

A **classification proposal** is a suggested set of terms, with explanations and
evidence where available. A proposal is saved for review. Classifying a publication
does not apply its tags: you choose what to accept and explicitly confirm changes.

A **large language model (LLM)** generates and assesses text. A separate program,
called an **inference server**, runs the model and receives requests from Zotero.
The model can run on your computer or on a computer on a trusted private network.
An optional **embedding model** compares meaning using numerical representations
of text. You can begin without one; text matching remains available.

## Before you install

You need:

- Zotero desktop in the declared **11.0–11.x** range.
- A trusted production `.xpi` installation file. After publication, download
  `history-zotero-auto-tagger-1.0.0.xpi` from the repository's
  [Releases page](https://github.com/DerDoktorFaust/History-Zotero-Auto-Tagger/releases)
  and compare its SHA-256 checksum with the release notes before installation.
- A running model server with an OpenAI-compatible chat-completions interface,
  an available classification model and its exact model identifier. A model shown
  in a chat application is not necessarily available through its server interface.
- For text-based evidence, locally available PDF or EPUB attachments that Zotero
  can open. Metadata-only classification is possible, with limited evidence.

The manifest's version range is **declared compatibility**. It does not establish
native testing of every Zotero release, operating system or model server. Existing
native development tooling is macOS-only; a verified public matrix of exact tested
Zotero/OS/server versions is still pending. Source inspection and automated tests
are different evidence from running the plugin in Zotero. This guide adds no
native test claims.

There is no established minimum RAM, GPU specification, model ranking or throughput
benchmark for this plugin. Model and server requirements depend on your choices;
consult their documentation. Start with one publication and inspect the result.

The plugin works automatically with the library open in Zotero and the publications
you select. **You do not configure a database location or attachment directory.**
Stored and linked attachments are resolved through Zotero. The plugin does not
download missing attachments, perform OCR on scanned pages or remove DRM.

## Install the XPI and find settings

1. Save the trusted `.xpi` file on your computer.
2. In Zotero, open **Tools → Plugins** and drag the file onto the Plugins window.
   Follow Zotero's installation prompts; restart Zotero if requested. This is the
   method in [Zotero's official plugin instructions](https://www.zotero.org/support/plugins).
3. Check that **History Zotero Auto-Tagger** is listed and enabled with the expected
   version. If Zotero reports incompatibility, check the declared range above.
4. Open Zotero's **Settings** (from the Zotero menu on macOS or Edit menu where
   provided) and select **History Zotero Auto-Tagger**. The pane contains
   **Overview**, **Connections**, **Classification**, **Semantic Retrieval** and
   **Advanced** sections.

Host installation prompts can vary by Zotero version. The current plugin labels
below are source-verified; installation dialogs have not been newly captured or
natively verified for this guide.

## Configure and test your first connection

For a server running on the same computer as Zotero:

1. Start the server and make a chat model available in the server's own interface.
   See [Model connections](connections.md) for the server/model distinction.
2. In **Connections**, click **Add…** and enter a **Connection name**, such as
   `Local research model`.
3. Choose **Server type**. For an LM Studio server listening on port 1234, enter
   `http://127.0.0.1:1234/v1` as **Server address**. Other servers may need a
   different port or API base path; use the address they actually serve.
4. Set **Authentication** to **None** if the server requires no token. Otherwise
   choose **Bearer token** and enter the server-issued token in **New API token**.
5. Click **Find Models…** and select a chat model, or type its exact identifier in
   **Classification model**. A fictional identifier such as `example-chat-model`
   must be replaced with your server's real identifier.
6. Wait for valid settings to save, or move out of the field. Correct any field
   errors. Click **Test Connection…** and approve the explicit check if prompted.
   Look for **Lightweight inference passed**; a successful model listing alone
   does not prove that the model can generate a response.
7. Click **Set Active**. The saved connection list identifies the active profile.
   Selecting a connection to edit does not activate it.

Valid edits save automatically; there is no separate Save button. Opening settings
does not contact the server. Tests use synthetic input, not a library publication.
For private-network addresses, separate endpoint trust is required; read
[connections](connections.md) and [privacy](privacy-security.md) before proceeding.
Leave meaning-based retrieval off for this first run unless you have configured
and tested its independent embedding connection.

## Classify one publication

For a practice run, use an original fictional entry such as _Harbour Markets and
Municipal Reform, 1820–1870_, with a short abstract you wrote yourself. Do not
expect a particular tag merely from this title.

1. Select one ordinary bibliographic publication in Zotero's library list, then
   right-click and choose **Classify with AI**. Selecting a child attachment can
   resolve its parent publication; standalone files, notes and annotations are
   not publication targets.
2. The **Batch classification selection** window opens even for one publication.
   Choose **Classify all selected publications** for this first example. Check
   that the summary shows one publication to process, then click **Run selected
   mode**. The preflight only checks your original selection locally; it does not
   yet perform model inference.
3. The **Classification Manager** shows the job and its progress. The plugin reads
   metadata and available attachment text, selects evidence and requests a
   proposal. Wait for the result. The server must remain available. Closing the
   Manager does not stop its worker.
4. Click **View results**. Select the publication's result checkbox and click
   **Review selected results**. For a saved job, use the Manager's **History** view
   and **Open results** first. Detailed review requires exactly one selected
   publication with a proposal.
5. Inspect proposed terms, category headings, explanations, source references and
   notices. Check whether evidence is partial or metadata-only. Search proposals
   when needed. Broader or implied terms can reflect vocabulary relationships;
   they are not independent observations of the publication.
6. Use **Accept** or **Reject** for individual terms, or the category controls.
   **Accept all valid** accepts eligible proposals for review; it is not a finding
   that every proposal is historically correct. Pending and uncertain terms are
   not silently accepted for application. Check the **Accepted** summary.
7. Click **Apply Accepted Tags**. Inspect the exact proposed additions, then click
   **Confirm additions**. Existing tags and their types are preserved by this
   additive action. You should see a confirmed application result; check the
   publication's Tags pane in Zotero. Already present tags need no duplicate.
   **Undo tag application** is available for the recorded operation, subject to
   recovery and conflict checks.

If there is no proposal, or the outcome says **Incomplete** or **Failed**, inspect
the reason before retrying. The Manager also has bulk acceptance/application
commands; the first-publication route above lets you inspect terms individually.
Do not infer tag application from a completed processing status.

## What a successful result means

**Completed** describes processing, not a scholarly certification. Other outcomes
include completion with notices or unresolved issues. The plugin may use selected
passages rather than read every page. Missing attachments, image-only PDFs,
limited context or exhausted budgets can restrict evidence and coverage. Models
can misread arguments, miss relevant concepts or propose inappropriate terms.
Check important assignments against the work itself. Controlled terms make
organization more consistent; they do not make classification infallible.

## Upgrade and preserve your work

Upgrades for version 1.0 are manual. After publication, download the production
XPI from the repository’s Releases page, verify its checksum and install it
through **Tools → Plugins** using the same plugin identity. No automatic update
service is configured. Version 1.0.0 retains algorithm **8b1.4** and vocabulary
**0.2.2**; the version number alone does not invalidate saved classifications or
compatible embeddings. Historical job version labels are preserved.

1. Record your installed version and review the new version's compatibility and
   upgrade notes. Make a backup appropriate to your Zotero library **and profile**
   before upgrading; see [backup considerations](privacy-security.md#backup-and-recovery).
2. Install the trusted newer XPI through **Tools → Plugins** using the same plugin
   identity, and restart if requested. Automatic updates are deliberately disabled
   in the current manifest; no working automatic-update service is promised.
3. Confirm the new version, active connection and vocabulary in settings. Reopen
   the Manager's saved history before deciding whether to resume interrupted work.

On compatible same-identity upgrades, settings, saved connection profiles and
encrypted credentials, retained vocabularies, embedding caches, classification
history/review decisions, queues, comparisons and tag-operation records remain
outside the installed XPI in the Zotero profile. Existing library tags remain
Zotero data. Replacing the XPI does not itself clear these stores.

Persistence does not guarantee compatibility with arbitrary upgrades or downgrades.
A queue may require its original execution configuration, vocabulary and algorithm
revision before it can resume; credentials must still be available. Changes to
model, endpoint, vocabulary or embedding inputs can require reclassification or
new vectors. Old proposals are not silently rewritten. Do not use reinstalling as
a method of clearing history or caches, or assume Zotero sync backs up plugin files.

## Related guides and how it works

See [Recommended workflows](workflows.md), [Settings](settings.md),
[Troubleshooting](troubleshooting.md) and [Known limitations](limitations.md).

Continue with [Classifying publications](classifying.md), [Embeddings](embeddings.md),
[Batches and history](batches-history.md), [Review and tags](review-tags.md),
[Model connections](connections.md) and [Privacy and security](privacy-security.md). The existing
[vocabulary guide](vocabulary.md) explains the term system.
For technical detail, read the [Architecture overview](../architecture/overview.md).
Read [Zotero integration and storage](../architecture/integration-storage.md) for
lifecycle, profile-local data and upgrade boundaries.
