# Developer guide

[All documentation](../index.md) · [Project home](../../README.md)

Start with [development and testing](development-testing.md) for a portable setup,
mocked tests, optional isolated native testing and documentation maintenance.
Use the [terminal release workflow](release-packaging.md#publish-a-release-from-the-terminal)
to prepare, review, and publish a release. Read the [packaging safeguards](release-packaging.md)
before changing dependencies, package inclusion, or version metadata.
Follow [Zenodo archiving and DOI updates](zenodo-archiving.md) for citation
metadata before and after an authorized GitHub release.

The [architecture index](../architecture/index.md) explains all ten runtime topics.
In particular, keep retrieval, model adjudication, evidence validation and explicit
tag mutation as separate responsibilities. The
[compact diagnostics schema](../compact-diagnostics-v1.schema.json) is a technical
contract, not permission to share reports containing research material.

[Contribution guidelines](../../CONTRIBUTING.md), [security policy](../../SECURITY.md),
[licensing](../../LICENSING.md) and [provenance](../provenance.md) apply to code,
fixtures, documentation and vocabulary contributions. No personal research library,
owner configuration or private historical test harness is needed for ordinary
development. The source map includes portable automated tests and synthetic fixtures.

Version 1.0.0 is published. The independent workspace cutover
is complete; the [one-time repository transition](../public-source.md) records it.
See [status](../../STATUS.md) and [roadmap](../roadmap.md) before publication work.
