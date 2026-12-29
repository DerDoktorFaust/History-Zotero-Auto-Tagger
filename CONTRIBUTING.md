# Contributing

Contributions to code, documentation, synthetic tests and vocabulary are welcome.
Start with the [developer guide](docs/developer-guide/index.md) and
[development/testing instructions](docs/developer-guide/development-testing.md).
You can develop with the public source and mocked tests without a personal
research library or live model server.

## Bugs and feature proposals

For a non-sensitive bug, describe the trigger, expected/actual behavior, plugin
and Zotero versions, operating system and a minimal synthetic reproduction.
Include only the relevant non-secret settings and report type. Use the
[issue tracker](https://github.com/DerDoktorFaust/History-Zotero-Auto-Tagger/issues)
in the [source repository](https://github.com/DerDoktorFaust/History-Zotero-Auto-Tagger).
The repository remains private until authorized publication; access is currently
limited to authorized collaborators.

For a feature, explain the research workflow, desired outcome and current
limitation. Discuss large or architectural changes before substantial work where
possible. Do not post security details as a public bug; follow [SECURITY.md](SECURITY.md).

## Changes and review

Fork the source repository after it becomes public, create a focused branch,
and submit a pull request against `main`. Authorized collaborators can work from
their existing private checkout before publication.

Keep changes focused and explain what users will observe. Reference related
issues if available, describe validation and disclose remaining limits. Follow
the existing architecture and code style. Run the relevant automated checks and
`npm run check` for code changes; add regression coverage for meaningful behavior
or failure boundaries. Native testing is optional and requires an explicitly
authorized disposable profile and guarded launcher. Never use production data.

Update affected user/settings/architecture guides and the user-facing changelog.
For documentation-only changes, check links, labels, claims and formatting; a
plugin build or live model run is unnecessary. Add new public files to the exact
source inclusion map. Review may request changes for correctness, maintainability,
research usefulness, privacy or licensing. No response-time, acceptance guarantee
or additional governance structure is established here.

## Vocabulary contributions

Explain the proposed scholarly meaning, facet, scope, aliases and relationships;
provide relevant source/authority references and examples written in your own
words. Preserve stable IDs and distinguish `broader` from explicit `implies`
inheritance. Use the validator/renderer and update the vocabulary changelog for
accepted data changes. See [vocabulary usage](docs/user-guide/vocabulary.md),
[engine semantics](docs/vocabulary-engine.md) and [provenance](docs/provenance.md).
Do not copy restricted authority definitions, subscription content or publication
text. Identify adapted material and its rights/attribution requirements. Retain
supplied notices and respect the [component licenses](LICENSING.md); unresolved
provenance needs review rather than an assumption of clearance.

## Protect research data and choose diagnostics carefully

Use original fictional records, abstracts and attachments for reproductions.
Keep credentials, actual endpoints, private configuration, library/profile copies,
research PDFs/EPUBs and exports out of submissions. Start with a reviewed
**share-safe support report** when diagnostics are useful; it minimizes information
but still needs inspection. Compact batch diagnostics are private and can contain
publication-level information. Full developer diagnostics can contain source text,
paths, prompts and model output; do not post them publicly. Detailed private data
requires an explicitly agreed secure route and scope. See
[reports](docs/user-guide/reports-statistics.md) and [privacy](docs/user-guide/privacy-security.md).
