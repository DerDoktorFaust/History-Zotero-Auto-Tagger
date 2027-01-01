# History Zotero Auto-Tagger

[![DOI](https://zenodo.org/badge/DOI/10.5281/zenodo.25764297.svg)](https://doi.org/10.5281/zenodo.25764297)

Controlled scholarly tags for historical research in Zotero.

History Zotero Auto-Tagger helps historians, graduate students and digital
humanities researchers organize growing publication libraries. It reads
bibliographic metadata and locally available PDF/EPUB text, retrieves relevant
terms from a controlled vocabulary, and asks a language model to assess them.
Definitions, relationships and attributable evidence support consistent
organization across subjects, places, periods, methods and publication forms.
You review the proposals and explicitly choose when to change Zotero tags.

**Version 1.2.1 · algorithm 8b1.13 · vocabulary 0.2.7.**
[Source repository](https://github.com/DerDoktorFaust/History-Zotero-Auto-Tagger) ·
[GitHub Releases](https://github.com/DerDoktorFaust/History-Zotero-Auto-Tagger/releases) ·
[Pending changes](CHANGELOG.md#unreleased)

The latest published release is **1.2.0**. Published **2027-01-01**. [Download the production XPI](https://github.com/DerDoktorFaust/History-Zotero-Auto-Tagger/releases/download/v1.2.0/history-zotero-auto-tagger-1.2.0.xpi)
and verify its checksum against [SHA256SUMS](https://github.com/DerDoktorFaust/History-Zotero-Auto-Tagger/releases/download/v1.2.0/SHA256SUMS).

[Get started](docs/user-guide/getting-started.md) ·
[All documentation](docs/index.md) ·
[Research workflows](docs/user-guide/workflows.md) ·
[Current status](STATUS.md)

![Classification Manager Current Job shows three completed fictional publications and Accept All & Apply Tags.](docs/assets/screenshots/classification-manager-completed.png)

_A completed synthetic job is ready for review and explicit tag application; processing completion does not apply tags._

## What you can do

- Classify across historical dimensions, including chronology and publication
  type, using the built-in vocabulary or a validated custom vocabulary.
- Combine lexical matching with optional semantic retrieval; prepare embeddings
  separately and reuse compatible cached vectors.
- Connect to local or explicitly trusted private-network model servers, with
  independent classification and embedding connections.
- Use multiple publication attachments with source attribution and evidence
  limits made visible in review.
- Process persistent batches, inspect classification history and statistics,
  and explicitly recover compatible interrupted work.
- Review and apply proposals, replace or remove generated tags, and use recorded
  undo/recovery operations subject to ownership and conflict checks.
- Compare saved model results and preview consolidation; export minimized
  share-safe support reports or more detailed private diagnostics.

## Quick start

1. **Prepare Zotero and a model server.** The manifest declares Zotero
   **11.0–11.x**. Run an OpenAI-compatible chat-completions server with an available
   classification model. Locally available readable PDF/EPUB attachments improve
   evidence; metadata-only classification is possible.
2. **Install the production XPI manually.** Download
   `history-zotero-auto-tagger-1.2.0.xpi` from GitHub Releases and compare its
   SHA-256 checksum with the release notes. Open **Tools → Plugins** in Zotero and drag the
   installation file into that window. Follow the host prompts. Developers can
   [build from source](docs/developer-guide/development-testing.md).
3. **Configure classification.** In **Settings → History Zotero Auto-Tagger →
   Connections**, add a connection, enter its direct API base and real model ID,
   choose authentication, use **Test Connection…**, then **Set Active**. Valid
   settings save automatically. See [connections](docs/user-guide/connections.md)
   for exact endpoint restrictions and private-network trust.
4. **Optionally enable semantic retrieval.** Configure its separate embedding
   connection in **Semantic Retrieval**. You can start with lexical retrieval
   alone. See [embedding preparation and caching](docs/user-guide/embeddings.md).
5. **Classify one publication.** Select an ordinary bibliographic item, choose
   **Classify with AI** from its context menu, then **Classify all selected
   publications → Run selected mode**. Follow progress in **Classification Manager**.
6. **Review, then apply.** Choose **View results**, select one result and
   **Review selected results**. Inspect terms, evidence and notices. Accept suitable
   proposals, choose **Apply Accepted Tags**, review the additions, and use
   **Confirm additions**. Processing completion alone does not apply tags.

The [first-publication walkthrough](docs/user-guide/getting-started.md) covers
installation, synthetic practice data, expected results and upgrade precautions.

![Fictional publication review shows direct and inherited proposals across historical dimensions, with none accepted.](docs/assets/screenshots/classification-review-dimensions.png)

_Review proposals across dimensions before accepting terms. This synthetic historical review is read-only._

![Vocabulary Explorer searches citizenship and shows its definition, scope note and child relationship.](docs/assets/screenshots/vocabulary-explorer.png)

_Explore vocabulary meanings and relationships alongside the classification workflow._

Screenshots show the installed 0.8.18 interface in the isolated test environment,
with fictional publications and fixture results; they are not live model evaluations.
See the [screenshot inventory](docs/assets/screenshots/README.md) for provenance and coverage.

## Compatibility and requirements

Implemented server profiles are **LM Studio**, **Basalt** and **Generic
OpenAI-compatible**. Classification uses chat completions; optional embeddings
use a separate embeddings API. Loopback HTTP(S) and explicitly trusted private
IP endpoints are supported. Public cloud endpoints, ordinary LAN hostnames,
redirects and proxy routing are outside the current connection policy.

The manifest range is declared compatibility. An exact public matrix of natively
tested Zotero, OS, server and model versions is pending; existing native test
tooling is macOS-only. Other servers meeting the API and endpoint contracts are
potentially compatible, subject to explicit testing. There is no established
minimum RAM/GPU specification, model ranking or throughput benchmark. Model size,
context and hardware requirements depend on the server and model you choose.
Read [limitations](docs/user-guide/limitations.md) before planning a large run.

## How it works

```mermaid
flowchart LR
  A[Zotero metadata and local attachments] --> B[Local evidence selection]
  B --> C[Lexical and optional semantic retrieval]
  C --> D[LLM adjudication at configured server]
  D --> E[Evidence validation and vocabulary rules]
  E --> F[Saved proposal and human review]
  F --> G[Explicitly confirmed tag operation]
```

Retrieval proposes candidates; it does not establish scholarly relevance. The
LLM assesses candidates against selected evidence. Validation checks evidence
and vocabulary constraints, but cannot certify historical accuracy. A saved
proposal remains separate from the explicitly authorized operation that changes
Zotero tags. Read the [architecture overview](docs/architecture/overview.md) and
[technical topic index](docs/architecture/index.md) for details.

## Privacy and security

Extraction and plugin storage are local. Selected metadata, passages and candidate
information go to your configured classification server; enabled embeddings send
text to their separately configured service when compatible cached vectors are
unavailable. A server on another private-network computer processes that material
remotely. Its operator controls logging and retention.

Private-endpoint trust authorizes a destination. **HTTP is unencrypted; HTTPS
requires a valid trusted certificate.** Saved tokens use Zotero's credential
protection, while history, caches and exports are not all encrypted. Proposals do
not automatically modify tags. Share-safe reports minimize information; review
them before sharing. See [privacy and security](docs/user-guide/privacy-security.md)
and the [security reporting policy](SECURITY.md).

## Find the right guide

| Need                            | Guides                                                                                                                                               |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Install and connect             | [Getting started](docs/user-guide/getting-started.md), [connections](docs/user-guide/connections.md)                                                 |
| Classify and inspect evidence   | [Classifying](docs/user-guide/classifying.md), [workflows](docs/user-guide/workflows.md), [vocabulary](docs/user-guide/vocabulary.md)                |
| Prepare a large library         | [Embeddings](docs/user-guide/embeddings.md), [batches and history](docs/user-guide/batches-history.md)                                               |
| Change tags safely              | [Review, application and undo](docs/user-guide/review-tags.md), [model comparison](docs/user-guide/comparing-models.md)                              |
| Understand results and settings | [Reports and statistics](docs/user-guide/reports-statistics.md), [settings reference](docs/user-guide/settings.md)                                   |
| Diagnose problems               | [Troubleshooting](docs/user-guide/troubleshooting.md), [limitations](docs/user-guide/limitations.md), [privacy](docs/user-guide/privacy-security.md) |
| Study or extend the system      | [All ten architecture topics](docs/architecture/index.md), [developer guide](docs/developer-guide/index.md)                                          |

The [comprehensive documentation index](docs/index.md) also reaches schemas,
vocabulary references, notices, project policies and supporting technical material.

## Development, licensing and academic use

Contributions can improve code, documentation, tests and vocabulary. Start with
[contribution guidelines](CONTRIBUTING.md) and the
[developer guide](docs/developer-guide/index.md). See the
[changelog](CHANGELOG.md), [roadmap](docs/roadmap.md) and [status](STATUS.md) for
completed work and documented limitations.

Original software is **MIT**; original vocabulary and public documentation are
**CC BY 4.0**. Read [component licensing](LICENSING.md),
[third-party notices](THIRD-PARTY-NOTICES.md) and
[vocabulary provenance](docs/provenance.md) for scope, attribution and the recorded
owner approval. The [vocabulary reference](docs/scholarly-vocabulary.md) preserves
term definitions and authority links.

For academic use, record the project title, exact software
version and vocabulary version, and describe your model/configuration and human
review procedure without exposing credentials or private texts.

Zotero can receive later compatible releases through its plugin updater once
1.1.1 is installed. Version 1.2.1 uses classification revision **8b1.13** and vocabulary **0.2.7**. Saved classifications and compatible
embeddings remain available. Read the
[upgrade instructions](docs/user-guide/getting-started.md#upgrade-and-preserve-your-work).

## How to Cite

<!-- current-release-citation -->

Use [CITATION.cff](CITATION.cff) for the 1.2.1 candidate metadata. For published versions, see [GitHub Releases](https://github.com/DerDoktorFaust/History-Zotero-Auto-Tagger/releases).

<!-- /current-release-citation -->

For version **1.1.1**, cite the version DOI:

> Goodwin, Christopher Thomas. 2026. _History Zotero Auto-Tagger_. Version 1.1.1.
> Zenodo. <https://doi.org/10.5281/zenodo.25823775>.

Version 1.1.1 was published on **December 31, 2026**. See the
[Zenodo record](https://zenodo.org/records/25823775),
[tagged release](https://github.com/DerDoktorFaust/History-Zotero-Auto-Tagger/releases/tag/v1.1.1)
and [CITATION.cff](CITATION.cff).

For version **1.1.0**, cite the [tagged release](https://github.com/DerDoktorFaust/History-Zotero-Auto-Tagger/releases/tag/v1.1.0) using its [CITATION.cff](https://github.com/DerDoktorFaust/History-Zotero-Auto-Tagger/blob/v1.1.0/CITATION.cff).

For research using version **1.0.0**, cite the version DOI:

> Goodwin, Christopher Thomas. 2026. _History Zotero Auto-Tagger_. Version 1.0.0.
> Zenodo. <https://doi.org/10.5281/zenodo.25764298>.

Published **December 29, 2026**. The [Zenodo record](https://zenodo.org/records/25764298)
preserves the source for the existing `v1.0.0` Git tag. See the
[release notes](docs/releases/1.0.0.md) for the associated software release.
Record vocabulary version **0.2.2** and your model, configuration and human review
procedure alongside the software citation.

The [concept DOI, 10.5281/zenodo.25764297](https://doi.org/10.5281/zenodo.25764297),
represents **all versions** and resolves to the latest archived version. Use it
for a general reference to the project. Identify the version used in a
reproducible study by its tag or assigned version DOI. See the
[archive verification](docs/planning/zenodo-metadata.md) and
[future archival workflow](docs/developer-guide/zenodo-archiving.md).

## Author

Christopher Thomas Goodwin, Assistant Instructional Professor, Department of History,
University of Florida. [ORCID: 0000-0003-0723-6369](https://orcid.org/0000-0003-0723-6369).

Institutional affiliation identifies the creator's professional association and
does not imply institutional sponsorship, ownership or endorsement of the software.
