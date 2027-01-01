# Documentation

[Project home](../README.md) · [Current status](../STATUS.md)

These guides describe version **1.2.1**, classification revision **8b1.13** and
built-in vocabulary **0.2.7**. See the [version 1.2.1 release notes](releases/1.2.1.md).

## Suggested reading routes

- **First-time users:** Getting started → Connections → Classifying → Review and
  tags. Read Privacy before sending publication material to a server.
- **Large libraries:** Workflows → Embeddings → Batches and history → Review and
  tags → Reports and statistics. Begin with a small inspected selection.
- **Advanced users:** Settings → Vocabulary → Comparing models → Troubleshooting
  and limitations, followed by the matching architecture topics.
- **Developers and digital humanities researchers:** Architecture overview →
  evidence/retrieval/classification topics → Developer guide → Development and
  testing → Release packaging. Consult provenance before redistributing material.

The links for every route are grouped below.

## User documentation

| Need                                      | Read                                                                                                                           |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Getting started                           | [First installation, first publication and upgrades](user-guide/getting-started.md)                                            |
| Installation and connection configuration | [Installation prerequisites](user-guide/getting-started.md#before-you-install), [model connections](user-guide/connections.md) |
| Classification and research workflows     | [Classifying publications](user-guide/classifying.md), [recommended workflows](user-guide/workflows.md)                        |
| Embeddings and semantic retrieval         | [Preparation, caching and offline reuse](user-guide/embeddings.md)                                                             |
| Batch processing and history              | [Selection, Manager, recovery and retained results](user-guide/batches-history.md)                                             |
| Safe tag management                       | [Review, application, replacement, removal and undo](user-guide/review-tags.md)                                                |
| Model comparison                          | [Comparing and consolidating saved results](user-guide/comparing-models.md)                                                    |
| Controlled vocabulary                     | [Explorer, custom imports and term relationships](user-guide/vocabulary.md)                                                    |
| Reports and statistics                    | [Metrics, report choices and export boundaries](user-guide/reports-statistics.md)                                              |
| Settings reference                        | [Settings, defaults, limits and timing](user-guide/settings.md)                                                                |
| Troubleshooting and limitations           | [Symptoms and recovery](user-guide/troubleshooting.md), [known limitations](user-guide/limitations.md)                         |
| Privacy and security                      | [Processing, storage, transport and backups](user-guide/privacy-security.md), [security reporting policy](../SECURITY.md)      |

## Technical architecture

The [architecture index](architecture/index.md) gives a recommended order,
source/test references and reciprocal task links for all ten topics:

- [Overview](architecture/overview.md)
- [Zotero integration and storage](architecture/integration-storage.md)
- [Documents and evidence](architecture/documents-evidence.md)
- [Vocabulary and retrieval](architecture/vocabulary-retrieval.md)
- [Classification and validation](architecture/classification.md)
- [Embeddings and caches](architecture/embeddings-caches.md)
- [Jobs and history](architecture/jobs-history.md)
- [Tags and model comparison](architecture/tags-comparison.md)
- [Connections and privacy](architecture/connections-privacy.md)
- [Reports and statistics](architecture/reports-statistics.md)

## Developer documentation

- [Developer guide](developer-guide/index.md)
- [Development and testing](developer-guide/development-testing.md)
- [Release packaging and publication safeguards](developer-guide/release-packaging.md)
- [Automatic Zenodo archiving and DOI updates](developer-guide/zenodo-archiving.md)
- [Contributing](../CONTRIBUTING.md) and [security policy](../SECURITY.md)
- [Public-source snapshot and one-time repository transition](public-source.md)
- [Compact diagnostics v1 schema](compact-diagnostics-v1.schema.json)
- [Legacy developer setup entry](plugin-development.md) and [release entry](releasing.md)

## Licensing, provenance and citation

- [Component licenses and attribution](../LICENSING.md), [MIT license](../LICENSE)
  and [CC BY 4.0 text](../LICENSES/CC-BY-4.0.txt)
- [Third-party notices](../THIRD-PARTY-NOTICES.md),
  [locked dependency license inventory](dependency-licenses.json) and
  [provenance and owner approval](provenance.md)
- [Scholarly History Vocabulary reference](scholarly-vocabulary.md),
  [vocabulary changelog](vocabulary-changelog.md) and
  [deterministic vocabulary engine reference](vocabulary-engine.md)
- [Citation metadata](../CITATION.cff) and
  [How to Cite](../README.md#how-to-cite).
  Version 1.0.0, published **2026-12-29**:
  [10.5281/zenodo.25764298](https://doi.org/10.5281/zenodo.25764298).
  [Concept DOI for all versions](https://doi.org/10.5281/zenodo.25764297) and
  [verified archive metadata and contents](planning/zenodo-metadata.md).

Supporting vocabulary files: [released JSON](../vocabulary/scholarly-vocabulary.json) and
[schema/capability explanation](architecture/vocabulary-retrieval.md).

## Project roadmap and status

[Software changelog](../CHANGELOG.md) · [Roadmap](roadmap.md) ·
[Current status and blockers](../STATUS.md).

[Version 1.2.1 release notes](releases/1.2.1.md).

## Implementation planning and traceability

These are planning/verification records, separate from the user reading routes:

- [Documentation plan and verification ledger](planning/8c2-documentation-plan.md)
- [Feature coverage matrix](planning/8c2-feature-inventory.md)
- [Settings inventory](planning/8c2-settings-inventory.md)
- [Architecture coverage matrix](planning/8c2-architecture-inventory.md)
- [Phase 8C.6 final verification report](planning/8c6-documentation-verification.md)
- [Phase 8C.5B screenshot capture checklist](planning/8c5b-screenshot-checklist.md)

Repository safety/configuration references: [repository safety instructions](../AGENTS.md)
(the public snapshot uses the [generic contributor policy](../config/public-AGENTS.md)),
[generic test configuration](../config/zotero-test.example.json) and
[exact public-source inclusion map](../config/public-source.json).

## Visual examples and capture provenance

The [README](../README.md) introduces three native visual examples. The
[screenshot inventory](assets/screenshots/README.md) records all eight approved
images, synthetic sources, destinations and individual privacy reviews. The
[visual review](planning/8c5b-visual-review.md) records omitted interfaces, diagram
review and open native session safety closure.
