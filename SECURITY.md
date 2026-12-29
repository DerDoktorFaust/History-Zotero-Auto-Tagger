# Security policy

Do not disclose exploitable details, credentials or private research material in
public issues, discussions or attachments.

## Reporting route and publication requirement

A verified private security-reporting channel has **not yet been established**.
No security contact email or platform private-reporting feature is claimed here.
Before public publication, the owner must designate and verify a private route,
check who can access it and update this policy with concrete instructions.
This is an outstanding publication requirement.

Until that route is confirmed, withhold sensitive technical details. If you
already have an established private contact with the owner, ask how to deliver a
report securely before sending evidence. Otherwise wait for a verified route;
do not use public reporting as a fallback for secrets or exploit details.

Once a route is agreed, provide affected version(s), a concise impact description,
synthetic reproduction steps and the smallest adequate evidence. Coordinate
handling and disclosure with the recipient. No response deadline, bounty or
supported historical-version window has been established. Version 0.8.19 is the
current development version; public 1.0 is upcoming.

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
