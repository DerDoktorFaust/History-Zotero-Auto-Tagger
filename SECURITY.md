# Security policy

Do not disclose exploitable details, credentials or private research material in
public issues, discussions or attachments.

## Private vulnerability reporting

The owner-approved route is **GitHub private vulnerability reporting** for
[History Zotero Auto-Tagger](https://github.com/DerDoktorFaust/History-Zotero-Auto-Tagger).
Private vulnerability reporting is **enabled**, verified on **2026-12-29** through
GitHub's authenticated and anonymous status API and the public reporting entry
point. See
[GitHub's instructions](https://docs.github.com/en/code-security/how-tos/report-and-fix-vulnerabilities/configure-vulnerability-reporting/configure-for-a-repository).

Use **Security → Advisories → Report a vulnerability**, or the repository's
[private reporting form](https://github.com/DerDoktorFaust/History-Zotero-Auto-Tagger/security/advisories/new).
Sign in to GitHub when prompted. If the form is unavailable, withhold sensitive
details until the private route is restored. Do not use public issues or pull
requests as a fallback.
No personal email address is designated for security reports.

In a private report, provide affected version(s), a concise impact description,
synthetic reproduction steps and the smallest adequate evidence. Coordinate
handling and disclosure with the recipient. No response deadline, bounty or
supported historical-version window has been established. This policy accompanies
version **1.0.0**.

## Sensitive information and diagnostic exports

Never post tokens/passwords, credential-store contents, private keys, real server
addresses, saved connection configuration, profile/library backups, private
publication metadata or document text. Prompts, responses, caches, history and
logs may contain research material. Revoke an exposed credential at its server;
removing a local copy does not revoke it.

Start with a **share-safe support report**, which uses a minimized aggregate
allowlist. Inspect even this report before sharing, including model-name choices.
It is not a universal anonymity guarantee. Compact batch diagnostics and full
developer diagnostics are private; they can disclose publication details, source
text, paths or model interactions. Do not attach them publicly. A report requested
for debugging still needs an agreed secure transfer route and minimum scope.

See [user privacy and security](docs/user-guide/privacy-security.md),
[report selection](docs/user-guide/reports-statistics.md),
[connection trust and credential architecture](docs/architecture/connections-privacy.md)
and [release/source safeguards](docs/developer-guide/release-packaging.md).
This public policy does not reproduce private audit findings or assert that all
security risks have been eliminated.
