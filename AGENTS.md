# Development safety

Never access, launch or modify a production Zotero profile or data directory.
Native operations require an explicitly authorized disposable test environment,
local-data/zotero-test.json and the guarded scripts/zotero-test.mjs launcher.
Missing configuration must fail closed; never fall back to an ordinary profile.
Keep machine-specific protected paths and Codex authorization locally loaded and
outside the public snapshot. Do not weaken registry, symlink, sandbox or runtime
identity checks. Synthetic automated tests require no Zotero access.

DEVONthink databases and externally indexed originals are read-only. Use only the
existing authorized DEVONthink MCP connection for requested research, scope to the
intended database, respect AI exclusions and never modify records or originals.

Keep private reports, diagnostics, credentials, research files and native harness
artifacts outside public source and release packages. Use the explicit snapshot
and production XPI gates. Do not publish, migrate repositories or rewrite history
without separate authorization. See docs/roadmap.md and STATUS.md for current work.
