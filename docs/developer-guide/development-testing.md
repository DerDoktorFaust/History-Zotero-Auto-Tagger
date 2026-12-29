# Development and testing

[Developer guide](index.md) · [Release packaging](release-packaging.md) · [Contributing](../../CONTRIBUTING.md)

## Portable setup

Use Node.js **24 or later**, npm and the committed lockfile. Python 3 is needed
only for the vocabulary validator/renderer. Ordinary automated development needs
neither Zotero nor a model server nor any research library. From a working copy:

```sh
npm ci
npm run check
npm run build
```

`npm ci` installs the exact locked dependency graph. `check` runs type checking,
ESLint, Prettier checks and the automated test command. `build` creates a production
XPI under `dist/` and unpacked files under `build/production/`; it does not install
or publish them. Read the immutable-artifact rules below before rebuilding a
version whose XPI already exists. The established
[source repository](https://github.com/DerDoktorFaust/History-Zotero-Auto-Tagger)
remains private pending publication. After publication, clone that repository or
download a tagged source archive. Production downloads will be in
[GitHub Releases](https://github.com/DerDoktorFaust/History-Zotero-Auto-Tagger/releases).

## Repository structure

| Area                                                                       | Responsibility                                                         |
| -------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `src/bootstrap.ts`, `src/zotero/`                                          | Host wiring, Zotero adapters, settings and UI                          |
| `src/application/`, `src/classification/`, `src/document/`, `src/pdf/`     | Orchestration, model decisions, validation and evidence extraction     |
| `src/vocabulary/`, `src/semantic/`                                         | Controlled terms, retrieval, embeddings and cache identities           |
| `src/history/`, `src/comparison/`, `src/statistics/` and queue/tag modules | Saved work, comparisons, metrics and authorized mutations              |
| `plugin/`                                                                  | Manifest, preferences, review markup and styles                        |
| `vocabulary/`                                                              | Released vocabulary data (schema contracts live in validators)         |
| `tests/`                                                                   | Automated tests, synthetic fixtures and mocked host/transport surfaces |
| `scripts/`, `config/`                                                      | Build, package/source verification and guarded native launcher         |
| `docs/`                                                                    | User, architecture, developer and supporting documentation             |

See the [architecture index](../architecture/index.md) for specific source symbols
and regression suites rather than treating directory names as the whole design.

## Automated tests and fixtures

Run individual checks with `npm run typecheck`, `npm run lint`,
`npm run format:check` and `npm test`. The test script uses Node's built-in test
runner with TypeScript transformation on `tests/*.test.ts` and `tests/*.test.mjs`.
For a focused suite, for example:

```sh
node --experimental-transform-types --test tests/selection.test.ts
```

TypeScript tests cover classification/retrieval rules, embedding compatibility,
queues/history, review/tag operations, comparisons and mocked Zotero/UI adapters.
JavaScript tests cover packaging, immutable artifact retention, source boundaries
and launcher guards. Check the actual scripts before running a broad command:
`npm run check` includes all matched automated tests, whereas private historical
`live-*`, replay and native harness files are not portable public entry points.
They are excluded from the public snapshot.

Use constructed records and original fictional publication text, following
[existing synthetic fixtures](../../tests/fixtures/multidimensional.ts) and
[mocked adjudication fixtures](../../tests/fixtures/adjudication.ts). Inject model
responses and transport/host adapters in unit tests; do not require a real server,
secret, endpoint, model download or personal library. Include malformed responses,
missing evidence and interruption/conflict paths when relevant. Do not copy
copyrighted publication passages, private exports or real credentials into fixtures.
Automated model responses test contracts; they do not measure scholarly accuracy.
Some launcher tests may skip where nested macOS sandboxing is unavailable; record
that boundary instead of treating it as native acceptance.

## Builds and vocabulary maintenance

`npm run build:dev` produces a separate `-dev.xpi` with inline source maps and
unminified code. It is for local debugging; production `npm run build` strips maps
and minifies. Neither command installs the plugin. A changed artifact cannot
overwrite different bytes at an existing versioned output path. Use a new candidate
version consistently in package, lockfile and manifest for changed software;
never delete a retained XPI just to bypass the guard. See
[release packaging](release-packaging.md).

For vocabulary changes, run:

```sh
python3 -B scripts/validate_and_render.py
```

This validates the released JSON and **rewrites** the human-readable vocabulary
reference. Inspect that diff. `--previous-vocabulary PATH` additionally checks
retention of earlier IDs; PATH must be an authorized local vocabulary file.
Keep stable IDs and supplied notices, document vocabulary changes, and review
[provenance](../provenance.md) and [engine semantics](../vocabulary-engine.md).
Do not regenerate the reference for unrelated prose edits.

## Optional native Zotero testing

Native tests require an **explicitly authorized disposable environment**. The
existing launcher is macOS-only and expects registered profiles named `default`
and `AutoTaggerTest`, with the ordinary default preserved as startup default.
This is a guard contract, not permission to inspect or run the production profile.
Contributors can do all automated work without setting it up. Do not bypass the
guard or improvise an unguarded launch on another OS.

When native testing is authorized, prepare a separate, signed-out AutoTaggerTest
profile and independent disposable data directory. Populate it only with synthetic
items and original test attachments. Copy the
[example policy](../../config/zotero-test.example.json) to ignored
`local-data/zotero-test.json`. Replace every example with canonical absolute paths:

| Field                       | Meaning                                                                    |
| --------------------------- | -------------------------------------------------------------------------- |
| `authorizedTestEnvironment` | Set true only for the explicitly authorized test setup                     |
| `home`                      | Local user home used by the guarded process                                |
| `registry`                  | Zotero registry directory containing profile/install registration          |
| `data`                      | Disposable test data directory, separate from registry and production data |
| `productionData`            | Protected deny boundary; never a source to inspect                         |
| `executable`                | Local Zotero executable                                                    |

Retain machine-specific production protections in locally loaded safety
instructions. Do not copy the original owner's paths or configuration. Keep
production and test paths separate, without links/shared files. Test preferences
must explicitly select the exact test data directory and remain signed out;
all Zotero processes must be closed before launch. The launcher rejects ambiguous
registration, unsafe preferences, active processes and unsafe filesystem layouts.
It does not repair startup defaults automatically.

```sh
npm run zotero:test:check
npm run zotero:test
```

Even `:check` accesses the configured test environment/registry; run it only within
authorized native work. Missing authorization/configuration fails before registry
access. The launcher applies a filesystem sandbox denying production access,
monitors owned-process files and verifies actual test-profile lock/database use.
Wait for its **READY** message and keep the monitor active. Quit the test instance
normally; let the after-session checks finish. Treat isolation errors as blockers,
not instructions to disable guards. See the
[launcher source](../../scripts/zotero-test.mjs) for exact checks.

Native testing of a given host does not certify every declared Zotero version or
server. Record exact versions, synthetic state and remaining limitations. Do not
upload native logs, profile backups, harness outputs or research material.

## Local-only data and architectural boundaries

Keep research PDFs/EPUBs, databases, credentials, model/server configuration,
exports and test profiles in ignored local storage. Ignoring a file is not a
publication boundary: the [explicit inclusion map](../../config/public-source.json)
and content checks govern source publication. Runtime adapters use Zotero APIs
for the open library and attachments; never add owner database paths.

When adding features, keep pure retrieval and validation independent of the host.
Route model requests through connection/credential policy, preserve cache and
history identity checks, and route tag changes through explicit preview,
authorization, journaling and recovery. Keep schemas/revisions and migration
behavior explicit. Startup recovery must not silently authorize inference or tag
changes. Use focused tests of meaningful behavior and failure boundaries.

## Documentation maintenance

Update task guides, settings, architecture and user-facing changelog when behavior
changes. Maintain [documentation navigation](../index.md), reciprocal technical
links and source/test references. Add each new public file explicitly to the
source inclusion map; a local link must resolve inside that mapped tree.
Keep planning/verification records separate from ordinary user routes. Use
synthetic examples and the most private adequate report type; see
[report guidance](../user-guide/reports-statistics.md). Format edited Markdown
with the locked local Prettier, check relative paths/anchors and `git diff --check`.
A Markdown parser or Mermaid source check does not establish rendered layout;
verify diagrams on the intended documentation host during presentation review.
