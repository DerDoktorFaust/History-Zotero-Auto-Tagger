# Privacy and security

[All documentation](../index.md)

[Getting started](getting-started.md) · [Model connections](connections.md) · [Project home](../../README.md)

This guide describes version **1.0.0**. The central choice is where your configured
models run and whom you trust to operate them. A private-network server receives
research material outside the computer running Zotero, even when no public cloud
service is involved.

## What stays local and what is sent

The plugin uses the library already open in Zotero. Selection resolution,
bibliographic loading, local PDF/EPUB text extraction, passage selection, vocabulary
lookup, proposal storage, review, statistics and tag operations occur within Zotero
or its local profile. You do not configure a database or attachment directory.
Notes and annotations are not ingested as classification evidence. Unreadable or
missing attachments can leave classification dependent on metadata.

An **inference server** runs the classification language model. An optional,
independently configured **embedding server** converts text into vectors for
meaning-based retrieval. Both are explained in [Model connections](connections.md).

| Explicit activity                             | Information sent and destination                                                                                                                                                                  |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Find Models… / Find Embedding Models…         | A model-list request to the corresponding configured server, with its credential if required; no publication text                                                                                 |
| Test Connection…                              | Model discovery and, when possible, a small synthetic chat request to the classification server; no publication text                                                                              |
| Test Embedding Connection                     | Synthetic texts to the embedding server; no publication text                                                                                                                                      |
| Classification                                | Bibliographic context, selected publication passages and source references, candidate vocabulary terms/definitions and classification instructions to the classification server                   |
| Meaning-based retrieval during classification | Required vocabulary descriptions and selected publication passages to the embedding server when compatible cached vectors are unavailable; live compatibility checks can also use synthetic input |
| Generate embeddings… / Regenerate embeddings… | Required passage and vocabulary inputs to the embedding server for explicitly requested preparation; no classification or tag application                                                         |
| Rebuild vocabulary cache…                     | Vocabulary descriptions to the embedding server; document cache is separate                                                                                                                       |

Bibliographic context can include title, abstract, item type, selected creator
roles/names, publication date/place, publisher, container and language. Evidence
may include text from multiple primary attachments, supplements or reviews and
identifying attachment labels/references. Treat these requests as potentially
identifying both publications and your research interests. The plugin extracts
text locally rather than uploading the original PDF/EPUB file, but excerpts can
still contain sensitive or copyrighted material.

Opening settings, switching tabs, saving configuration, browsing a vocabulary,
reviewing a saved proposal or refreshing local statistics does not itself start
model requests. Classification and explicit preparation can make multiple requests
within their budgets, including retries. Enabling semantic retrieval authorizes
its use during those later classification jobs; it is not a promise to ask before
every passage. This is user-directed network activity, distinct from unsolicited
background transmission.

From version 1.1.1 onward, Zotero’s native plugin updater requests the update
feed from GitHub and downloads a compatible release XPI when updating. These
requests are separate from classification and embedding requests. See the
[upgrade instructions](getting-started.md#upgrade-and-preserve-your-work).

## Same computer versus private network

With a loopback address such as `http://127.0.0.1:1234/v1`, the plugin's request is
directed to software on the same computer. This keeps the plugin-to-server hop
local; it does not establish that the server software has no other network activity.
Review that software's own settings, integrations and policies.

With a private IP address on another computer, the classification or embedding
inputs cross your private network. Endpoint trust is an explicit authorization for
that exact destination. It does not establish who controls the server, whether
other users can access it, or how long it retains requests. Public cloud endpoints,
arbitrary hostnames, redirects and proxy routing are outside the current transport
policy; see [allowed endpoints](connections.md#allowed-endpoints-and-address-formatting).

**HTTP does not encrypt traffic**, including publication content and Bearer tokens.
A trusted private LAN HTTP connection remains unencrypted. HTTPS encrypts the hop
and checks certificates; it needs a trusted certificate matching the configured
address. HTTPS does not prevent the receiving server from reading or retaining
inputs. Authentication restricts access to the service; it is separate from
transport encryption and server retention.

Choose endpoints you are authorized to use for the material concerned. Ask a
server administrator about access, logs, backups and retention where necessary.
The plugin cannot guarantee or enforce deletion of server-side logs or copies.
A server may retain prompts, excerpts, outputs and other request information
regardless of what the plugin stores locally.

## Credentials: storage, forgetting and invalidation

Classification profiles and the independent embedding connection support no
authentication or a Bearer API token. Saved tokens are encrypted using Zotero's
underlying Secret Decoder Ring facility and retained in the Zotero profile. They
are not stored as plaintext fields in ordinary connection profiles or queue
snapshots. New token fields accept replacement secrets and clear after saving;
a blank field does not mean that the saved token is absent.

Use **Forget Saved Token** in **Connections** or **Forget Embedding Token** in
**Semantic Retrieval** to delete the corresponding retained credential. Deleting
a connection removes its associated saved token. Changing its saved endpoint,
provider or authentication mode invalidates the old classification credential;
embedding endpoint or authentication changes invalidate its credential. A
normalized-equivalent URL does not necessarily represent a new endpoint.
Renaming a connection or changing the model alone does not forget its token.
Duplicating a profile does not copy its saved token or endpoint trust.

A running operation may already hold a credential in memory. Forgetting a token
does not cancel that operation, revoke the secret at its server or erase remote
logs. Cancel work and use the server's own revocation mechanism if that is your
intention. Restoring or moving a profile without its encryption support can make
saved tokens unreadable; reenter them securely rather than publishing a profile
or diagnostic bundle to investigate.

Encryption of credentials **does not encrypt all plugin settings or files**.
Profile names, addresses, model identifiers and the research data below need their
own filesystem, account and backup protections. Credential encryption is not a
substitute for protecting access to your computer and Zotero profile.

## Profile-local research data

Plugin data is stored separately from the installed XPI. Compatible upgrades can
preserve it; uninstalling or replacing an XPI is not a complete data-deletion
procedure. Different stores serve different purposes:

- **Embedding caches** retain vocabulary vectors and document vectors. Document
  cache entries include exact passage text alongside numerical representations,
  so they are sensitive research data, not just anonymous numbers. Complete
  compatible caches can avoid the embedding server; partial caches may require
  live requests. This does not make classification LLM inference offline.
- **Classification history** retains proposals, bibliographic identity, decisions,
  processing outcomes and original configuration/model/vocabulary identity.
  Optional diagnostic sidecars can retain more. History retention limits prune
  eligible finished jobs; unfinished and comparison-referenced work may persist
  beyond the nominal limit.
- **Persistent queues** preserve publication identities, execution configuration
  and completed checkpoints for recovery. Saved jobs do not silently restart
  inference when Zotero opens; recovery is explicit and requires compatible
  configuration and available credentials.
- **Vocabulary catalogs and saved comparisons** preserve imported terms,
  vocabulary identities and result relationships. A custom vocabulary may itself
  reveal private research interests or institutional terminology.
- **Tag-operation journals and recovery snapshots** record changes and prior tag
  state so operations can be reconciled or undone. They can identify publications,
  library items and previous tags, including sensitive manual tags. Exported
  snapshots are sensitive too.

**Semantic Retrieval → Local embedding caches** provides cache information and
separate **Clear document cache…** and **Clear vocabulary cache…** actions. Clearing
vectors is distinct from deleting history, removing Zotero tags or erasing server
logs. History deletion and retention are also distinct from tag-operation recovery
and comparison records. Do not assume one clear action purges every store or backup.

## Diagnostic reports and other exports

The word “report” does not identify one privacy level. Read the export choice and
inspect the resulting file before sharing it.

| Report                  | Intended contents and privacy boundary                                                                                                                                                                                                                                                                 |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Share-safe support JSON | An allowlisted aggregate projection: numeric counts, limited status/configuration values and limited public model names. It excludes publication rows, assignments, evidence, arbitrary error text and endpoint/profile free text. It reduces exposure but is not universally anonymized or risk-free. |
| Compact diagnostics     | Structured per-publication or batch diagnostics with publication/result information and potentially identifying research context. “Compact” describes size and structure, not anonymization. Keep private by default.                                                                                  |
| Full developer reports  | More detailed source/extraction, model-response and validation traces when captured. These may contain source excerpts and other private material. Keep private by default.                                                                                                                            |

In **Advanced → Developer diagnostics**, **Include source excerpts, model responses
and validation traces in developer reports** is off by default. Enabling it captures
additional private diagnostics for subsequent work without adding model calls.
Turning it off does not make compact reports or history exports safe to publish,
or remove previously captured traces. Full traces that were never recorded cannot
be reconstructed later merely by exporting a full report.

History, results, comparisons, statistics and recovery exports are separate from
the share-safe support projection. Even a CSV or summary can identify publications,
tags, research scope or collaborators. The compact format has a
[published schema](../compact-diagnostics-v1.schema.json); schema validity is not
privacy clearance.

Start with a share-safe report when support needs aggregate information. Inspect
counts, model/configuration values and any accompanying explanation for contextual
disclosure before posting. Inspect **all** attachments, filenames and screenshots
as well. Do not publish tokens, saved credentials, raw profile directories, queue
or cache files, private vocabularies, journal/snapshot exports, source excerpts or
compact/full reports without deliberate review and appropriate authorization.
There is no verified private security-reporting route documented yet; do not put
sensitive evidence in a public issue to compensate.

## Backup and recovery

Zotero library tags and plugin profile files have different storage boundaries.
Do not assume that Zotero synchronization backs up custom caches, job files,
connection settings, comparisons or tag-operation journals. Backups should cover
the Zotero library and attachments you need **and** the associated profile-local
plugin state, using a backup process appropriate to your Zotero installation.
Protect backups as research material; encryption of saved credentials does not
make the entire backup encrypted.

Before a compatible upgrade, keep a recoverable backup and note the plugin version,
active vocabulary and model configuration. Preserve original source attachments
if results or recovery depend on them. Reinstallation alone is not restoration.
See [upgrade steps](getting-started.md#upgrade-and-preserve-your-work).

Queue checkpoints help preserve completed work after interruption, but resume can
be blocked by a different execution configuration, vocabulary or algorithm
revision. Restored credentials may need reentry. Tag journals and snapshots support
recorded operations, not a complete library backup: undo/restore verifies state
and can refuse conflicts with later manual edits. Read the preview and recovery
result; do not assume every past tag state can be restored automatically. Exact
cross-version restore guarantees and a validated complete backup procedure remain
pending separately scoped verification.

## Security issue reporting

Use the [security policy](../../SECURITY.md) for sensitive concerns. A verified
private reporting route is still a publication requirement. Do not post exploit
details or private diagnostic exports publicly while that route is unresolved.

## Related guides and how it works

See [Reports and statistics](reports-statistics.md) for export choice and historical
availability, and [Troubleshooting](troubleshooting.md) for preparing a public report.

Use [Getting started](getting-started.md) for installation and deliberate tag
application, and [Model connections](connections.md) for trust, authentication and
tests. For technical detail, read
[Integration and storage](../architecture/integration-storage.md),
[Connections and privacy](../architecture/connections-privacy.md) and
[Reporting and statistics](../architecture/reports-statistics.md).
