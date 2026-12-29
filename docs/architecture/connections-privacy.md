# Connections, authentication and privacy architecture

[All documentation](../index.md)

This page describes the current 0.8.19 connection and privacy boundaries, including
durable credential invalidation and the aggregate support-report projection.
Use [Model connections](../user-guide/connections.md),
[Privacy and security](../user-guide/privacy-security.md) and
[Settings](../user-guide/settings.md) for configuration steps.

## Profiles and independent services

[ConnectionProfile/ProfileState](../../src/llm/profiles.ts) separate the list of
saved classification profiles from `activeId`. The preferences UI can edit a
different profile without activating it. Validated fields autosave; explicit
activation selects the profile used for future ordinary classification jobs.
Invalid edits produce field/status feedback and do not become valid execution
configuration. [preferences-autosave](../../src/zotero/preferences-autosave.ts)
coordinates delayed/input/blur saves and explicit actions; saving settings is not
an automatic server test. Running work uses its captured configuration.

Presets are LM Studio, Basalt and generic OpenAI-compatible. They supply defaults,
not exclusive protocols or certification of every server version. Generic chat
uses `/chat/completions`; discovery uses `/models`. Model identifiers may be
entered manually. [SemanticSettings](../../src/semantic/settings.ts) configure
`/embeddings` independently, including endpoint/model, auth/trust and input style.
Classification and embeddings can use different services and credentials; an
embedding-capable model is not interchangeable with a chat model.

[LocalModelClient](../../src/llm/client.ts) supports `schema`, `plain` and `auto`
structured modes. Schema requests use a flat JSON-schema response format; auto
can fall back to plain JSON for recognized schema incompatibility. Plain output
still undergoes response parsing, expected-ID and evidence validation. Server
acceptance of one synthetic schema does not prove all classification requests
will be complete or valid. See [classification](classification.md).

## Endpoint authorization and direct transport

[endpoint/trustedBase](../../src/llm/settings.ts) parse and normalize a direct HTTP
or HTTPS base URL, limiting length to 2,048 characters. `localhost` becomes
`127.0.0.1`; permitted literal addresses are IPv4 loopback, RFC1918 private IPv4,
IPv6 loopback and IPv6 unique-local addresses. Public destinations and arbitrary
DNS/local hostnames are refused. Validation rejects userinfo, query/fragment,
escapes, ambiguous/dot paths, duplicated `/v1` and operation suffixes such as
`/models`, `/embeddings` or `/chat/completions` in place of a base. Normalized
scheme, address, port and path identify the endpoint.

Private LAN use requires `trustedEndpoint` to equal that exact normalized base.
Changing endpoint means reviewing trust again; a general private-network checkbox
does not authorize every private service. This authorizes a destination, **not
encryption or server confidentiality**. Loopback eligibility likewise does not
make the model process or its logs inherently trustworthy.

[zoteroTransport](../../src/zotero/local-transport.ts) uses privileged Gecko
channels with explicit method/destination checks: GET only for the captured base's
`/models`, POST only for chat or embeddings as appropriate. It bypasses proxies,
omits cookies/ambient authentication prompts and caches/service workers, disables
alternate-service routing and connection coalescing paths, and verifies required
channel controls. Redirects and internal channel replacements are refused, rather
than following a server to another destination. If the required direct-network
controls cannot be assured, it fails before sending the request. Responses are
bounded to 2 MiB and decoded as UTF-8; cancellation and request timeouts are
enforced. Native blocked ports, offline state and unavailable channel features
can prevent otherwise syntactically valid connections.

HTTP is supported for local/private services but transmits source and Bearer
credentials without TLS encryption. HTTPS uses Gecko's ordinary certificate
validation; exact endpoint trust does not bypass certificate trust or IP-address
matching, and the plugin offers no certificate-validation override. A server
requiring a redirect, proxy, public endpoint or unsupported compatibility behavior
is outside the current transport contract. These are source-enforced policies,
not a claim of independently verified security for every host/network.

## Credential lifecycle

Auth modes are `none` and `bearer`; there is no arbitrary custom-header or URL
credential persistence. Bearer tokens have validated syntax/length and are
supplied only to the captured authorized transport. Ordinary settings serialize
an explicit field whitelist without tokens.

[sessionCredentials](../../src/llm/profiles.ts) maintains a token map keyed by
profile identity and bound to normalized endpoint and provider. The separate
embedding credential uses its own profile identity. Bootstrap persists that map
as an SDR-encrypted preference via `encryptString/decryptString`, not plaintext
profile JSON. Decryption requires the current Zotero profile's credential facility;
a copied history file cannot supply its secret. SDR encryption is credential
storage protection, not encryption of ordinary settings, caches, source evidence,
history or exports.

On validated connection changes, `writeProfiles`/semantic settings reconcile and
durably remove obsolete tokens **before** saving changed settings. Endpoint,
provider, auth/trust invalidation and deletion cannot leave an old saved token
available for a later endpoint switch-back. If secure deletion fails, connection
changes are blocked. If settings fail after deletion, rollback can restore prior
settings but never revive the deleted token; reentry may be needed. Startup
reconciles the full configured profile set, removing orphaned, invalid/untrusted
or externally changed bindings. Supported legacy endpoint-bound credentials gain
provider metadata. Unrelated parameter changes, ordinary profile selection and
normalization-equivalent endpoints do not inherently forget a valid token.

`connectionSnapshot` validates/freezes settings and retrieves a token for a new
operation. An already active job can retain its captured token in memory after
the saved credential is changed or forgotten; Forget affects future lookup and
persisted storage, rather than revoking a server token or retroactively erasing
all active request state. Shutdown clears the in-memory map while preserving the
encrypted saved tokens. Explicit Forget deletes persistence. Actual revocation is
a server/operator operation.

[queueSnapshot](../../src/persistent-queue.ts) persists auth mode, endpoint trust
and execution settings without credentials. Restart/resume checks configuration
compatibility and obtains current endpoint-bound secrets; it cannot restore a
missing token from the queue. The embedding path captures authorization lazily
so complete compatible offline caches can work without retrieving a token or
contacting a stopped service. See [jobs/history](jobs-history.md) and
[embeddings/caches](embeddings-caches.md).

## Tests, discovery and information flows

[probeConnection](../../src/llm/probe.ts) reports model listing, reachability,
authentication observation and a lightweight synthetic JSON generation separately.
Listing is not proof a model is loaded. A manually entered model can be tested
when only discovery is unsupported; routing/auth failures are not blindly followed
by another test. [semantic-preferences](../../src/zotero/semantic-preferences.ts)
tests the independent embedding connection with synthetic inputs and vector
validation. Explicit discovery/testing transmits requests; ordinary preference
editing and local statistics do not require inference. Tests do not upload a
selected publication merely to establish reachability.

```mermaid
flowchart LR
  subgraph local[Zotero computer]
    L[Library metadata and local attachments]
    A[Extraction, retrieval, validation and services]
    D[Ordinary profile settings, caches, history and journals]
    K[SDR-encrypted credential preference]
    S[Allowlisted aggregate support projection]
    P[Private compact and full exports]
    L --> A
    A <--> D
    K -->|Endpoint-bound secret lookup| A
    A --> S
    D --> P
  end
  subgraph authorized[Explicitly configured permitted endpoints]
    C[Classification server]
    E[Embedding server]
    R[Operator-controlled logs and retention]
    C --> R
    E --> R
  end
  A <-->|Selected metadata, candidates and evidence; model response| C
  A <-->|Term input or exact passage text; vectors| E
  S --> U[User-selected report file and sharing decision]
  P --> U
```

The network arrows can be loopback or explicitly trusted private LAN, with HTTP
or HTTPS as configured. Classification sends bounded bibliographic context,
controlled candidate definitions/rules and selected attributable evidence passages.
Embeddings send formatted vocabulary term strings, eligible exact passage text
and compatibility probes when needed. Full attachment files are locally extracted,
not uploaded as file binaries by this path; text requests can still reveal
sensitive contents. Complete compatible caches avoid embedding requests; live
misses/rebuilds/tests can contact that service independently of chat.

Extraction, lexical/vector ranking, validation, local statistics and retention
run in the plugin. Local processing does not erase research data: document caches
store exact text, history stores proposals/identities and recovery records store
tags. OS permissions, local backups, account access and the model operator affect
confidentiality. A loopback server can log prompts; a private LAN server is another
computer; HTTPS protects transport but does not control server logs, training,
retention or onward handling. The plugin cannot verify or enforce those policies.

## Report boundaries

[shareSafeDiagnosticReport](../../src/share-safe-report.ts) constructs a new
aggregate-only allowlisted object. It never serializes input objects or forwards
arbitrary object keys, raw errors, per-publication rows, assignments or evidence.
Output values are fixed enums/keys, bounded finite nonnegative numbers, booleans,
constrained versions or constant notices. It includes completion/error categories,
metric availability/totals, dimension coverage and numeric configuration. Only
exact built-in public model IDs in its small allowlist can appear; custom or
unknown names become null. Endpoints, titles, library keys, vocabulary content,
free text and research associations are outside this projection.

This is **data minimization by projection**, not universal anonymization. Aggregate
counts/configuration may still matter to a researcher, so review before sharing.
The allowlist is distinct from compact diagnostics' more detailed private schema.
Compact reports can contain identifiers, source excerpts, assignments and server
addresses; full developer traces can include prompts, responses and extracted
text. Credential-key exclusion and bounded fields do not turn arbitrary source
text into anonymous material. [Reports/statistics](reports-statistics.md) explains
these three types, persistence and legacy availability.

## Evidence and limits

[Connection tests](../../tests/connections.test.ts) exercise endpoint restrictions,
profiles, transport controls, discovery and structured modes.
[Credential/report regressions](../../tests/security-8c11.test.ts) cover durable
invalidation, failed write/rollback, startup reconciliation and unusual values
at the support projection boundary.
[Autosave](../../tests/preferences-autosave.test.ts),
[preferences](../../tests/preferences-5f2.test.ts) and
[offline-cache tests](../../tests/offline-semantic-cache.test.ts) cover timing and
lazy authorization. These source/mocked checks are not a renewed security audit,
native TLS certification or a guarantee about external server retention.
