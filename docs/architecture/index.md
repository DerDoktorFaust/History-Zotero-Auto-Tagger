# Technical architecture

[All documentation](../index.md)

These ten topic pages describe the 0.8.19 implementation, classification revision
8b1.4 and built-in vocabulary 0.2.2. They link to authoritative source symbols and
focused automated tests, distinguish implementation contracts from unverified
native guarantees, and explain failures alongside the normal path. For tasks and
settings, start with [Getting started](../user-guide/getting-started.md),
[Workflows](../user-guide/workflows.md) or [Settings](../user-guide/settings.md).

## Recommended technical reading order

Read the overview first, then follow evidence through retrieval/classification
and embeddings. Continue with host/storage, durable work, library changes and the
cross-cutting connection/privacy and reporting boundaries.

| Order | Topic                                                                                                                            | Corresponding user guidance                                                                                      |
| ----- | -------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| 1     | [Overall architecture](overview.md): components, service boundaries and one synthetic publication                                | [Getting started](../user-guide/getting-started.md), [Workflows](../user-guide/workflows.md)                     |
| 2     | [Document ingestion and evidence](documents-evidence.md): selection, metadata, local PDF/EPUB, roles, attribution and sampling   | [Classifying](../user-guide/classifying.md), [Limitations](../user-guide/limitations.md)                         |
| 3     | [Vocabulary and retrieval](vocabulary-retrieval.md): schema/capabilities, lexical/semantic ranking and candidate admission       | [Vocabulary](../user-guide/vocabulary.md), [Classifying](../user-guide/classifying.md)                           |
| 4     | [Classification and validation](classification.md): requests, budgets, evidence, chronology/forms, implications and completion   | [Classifying](../user-guide/classifying.md), [Review and tags](../user-guide/review-tags.md)                     |
| 5     | [Embeddings and caching](embeddings-caches.md): exact identities, compatibility, offline hits, capacity and preparation          | [Embeddings](../user-guide/embeddings.md), [Settings](../user-guide/settings.md)                                 |
| 6     | [Zotero integration and storage](integration-storage.md): lifecycle, adapters, profile data, retention and schema boundaries     | [Getting started](../user-guide/getting-started.md), [Privacy](../user-guide/privacy-security.md)                |
| 7     | [Persistent jobs and history](jobs-history.md): captured configuration, state transitions, checkpoints, recovery and freshness   | [Batches and history](../user-guide/batches-history.md), [Troubleshooting](../user-guide/troubleshooting.md)     |
| 8     | [Tag operations and model comparison](tags-comparison.md): review, ownership, authorization, journals, undo and consolidation    | [Review and tags](../user-guide/review-tags.md), [Comparing models](../user-guide/comparing-models.md)           |
| 9     | [Connections, authentication and privacy](connections-privacy.md): profiles, direct transport, credentials, trust and data flows | [Connections](../user-guide/connections.md), [Privacy](../user-guide/privacy-security.md)                        |
| 10    | [Reporting and statistics](reports-statistics.md): retained projections, diagnostic schemas, exports and distinct populations    | [Reports/statistics](../user-guide/reports-statistics.md), [Comparing models](../user-guide/comparing-models.md) |

For a persistence problem, read 6–7 and then the relevant service page. For an
endpoint/privacy question, read 9 before 5 or 10. For a library modification or
recovery question, read 8 and its task guide before interpreting history labels.
The diagrams include storage authorities, job states/recovery, authorized tag
operations and network trust boundaries; they are supported by the surrounding
prose rather than serving as independent guarantees.

## Supporting references and evidence boundaries

- [Compact diagnostic JSON Schema](../compact-diagnostics-v1.schema.json) is the
  detailed report contract; [reporting](reports-statistics.md) explains its scope.
- [Vocabulary engine reference](../vocabulary-engine.md),
  [scholarly vocabulary](../scholarly-vocabulary.md) and
  [vocabulary changelog](../vocabulary-changelog.md) retain domain/schema context.
- [Component coverage A01–A24](../planning/8c2-architecture-inventory.md#phase-8c4b-coverage-completion--2026-12-28)
  and [verification ledger](../planning/8c2-documentation-plan.md#phase-8c4b-verification-ledger--2026-12-28)
  record documentation evidence and remaining questions. These are planning and
  traceability records, not workflow prerequisites.
- [Developer guide](../developer-guide/index.md),
  [development/testing](../developer-guide/development-testing.md),
  [release packaging](../developer-guide/release-packaging.md) and
  [public-source procedure](../public-source.md) cover infrastructure component A25.
  The [documentation hub](../index.md) exposes all public documentation.
- [Licensing](../../LICENSING.md), [third-party notices](../../THIRD-PARTY-NOTICES.md)
  and [provenance](../provenance.md) describe rights boundaries; architecture
  completion is not publication clearance.

The pages use targeted implementation/test inspection. No live inference,
embedding experiment, native compatibility/recovery test or renewed security
audit is implied. Exact native compatibility, full backup/restore/cross-version
certification and owner/release decisions remain tracked separately. Development
and release component A25 is covered by the developer guides. See
[status](../../STATUS.md) and [roadmap](../roadmap.md) for remaining presentation
and publication work.
