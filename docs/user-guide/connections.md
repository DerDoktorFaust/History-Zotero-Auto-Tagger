# Model connections

[All documentation](../index.md)

[Getting started](getting-started.md) · [Project home](../../README.md) · [Privacy and security](privacy-security.md)

This guide covers connections in version **1.0.0**. Begin with a single local
classification connection, then add optional meaning-based retrieval if needed.

## Model, server and address

A **model** is the trained system that processes text. An **inference server** is
the software that runs it and accepts requests from other programs. Installing a
model or chatting with it inside an application does not by itself make an API
server available to Zotero.

An **API** is the agreed request-and-response interface between programs. The
**server address**, or API base URL, tells Zotero where that interface is available.
It includes a protocol (`http` or `https`), a computer address, usually a port
number identifying the service, and sometimes a path such as `/v1`. The plugin
adds operation paths such as `/models` and `/chat/completions` itself.

**Local processing** uses the same computer as Zotero. `127.0.0.1`, `localhost`
(normalized to `127.0.0.1`) and `[::1]` refer to that computer, also called loopback.
**Private-network processing** uses another computer: Zotero still extracts text
locally, but sends selected information across the network to that server.
Loopback on a laptop does not refer to a separate desktop server.

## Server compatibility

The plugin implements LM Studio, Basalt and **Generic OpenAI-compatible** connection
profiles. Classification requires OpenAI-compatible `POST /chat/completions` under
the configured base; `GET /models` enables discovery. Optional embeddings use
`POST /embeddings`. “OpenAI-compatible” names an interface, not a requirement to
use OpenAI's hosted service or account.

| Server type               | Generic local example      | What the example establishes                                            |
| ------------------------- | -------------------------- | ----------------------------------------------------------------------- |
| LM Studio                 | `http://127.0.0.1:1234/v1` | Implemented preset; the port must match your server                     |
| Basalt                    | `http://127.0.0.1:8080/v1` | Implemented preset; confirm the actual service address and API contract |
| Generic OpenAI-compatible | `http://127.0.0.1:8000/v1` | Implemented interface for other servers meeting the same contract       |

These are source-verified configuration examples, not records of live connection
tests or certification of particular server releases. A public list of exact
natively tested server/model versions is pending. Other compatible servers are
**potentially compatible**, subject to the endpoint policy, structured response
behavior and an explicit test. No model performance ranking is established.

For LM Studio, its official documentation describes starting the API server from
the **Developer** tab with **Start server**, and its OpenAI-compatible API uses a
`/v1` base. Use those interfaces rather than copying its separate native REST API
path into the plugin. See [LM Studio server instructions](https://lmstudio.ai/docs/developer/core/server)
and [OpenAI compatibility documentation](https://lmstudio.ai/docs/developer/openai-compat).
Model installation, loading, available context and logging belong to the server's
own controls. The plugin does not provide a general model download/load/unload
manager. For Basalt or another server, obtain its actual base URL and model ID
from that installation; the preset is not a vendor setup tutorial.

## Allowed endpoints and address formatting

Use the direct HTTP(S) API base, for example `http://127.0.0.1:1234/v1`.
Do not append `/models`, `/chat/completions` or `/embeddings`, repeat `/v1`, or put
credentials, a query string or a fragment in the URL.

The current connection policy permits:

- IPv4 loopback addresses and IPv6 loopback `[::1]`.
- Explicit private IPv4 addresses in `10.0.0.0/8`, `172.16.0.0/12` and
  `192.168.0.0/16`, after trusting that exact normalized endpoint.
- Explicit IPv6 unique-local addresses in `fc00::/7`, in brackets, after exact
  endpoint trust.

Public Internet/cloud destinations, ordinary LAN hostnames (including `.local`)
and IPv6 link-local addresses are outside this policy. It does not use arbitrary
DNS names to discover a private address. Redirects and proxy routing are refused;
enter the direct destination. HTTPS needs a valid trusted certificate matching the
configured address. A self-signed or name-mismatched certificate may fail.

For another computer on a private network, the server must listen on an interface
reachable from Zotero, with an appropriate firewall rule. A fictional example is
`http://192.168.50.20:8000/v1`; replace it with your server's private IP and port.
Check **Trust this private LAN endpoint (trust does not encrypt HTTP)** only after
verifying the destination. The example is not a real saved profile.

Trust authorizes that destination; it does not encrypt HTTP traffic, authenticate
the operator or guarantee the server's retention policy. Prefer correctly
configured HTTPS for sensitive material. See [Privacy and security](privacy-security.md).

## Create, edit, duplicate and activate profiles

A **connection profile** stores a name, server type, address, authentication mode,
model identifier and processing limits. Multiple profiles can point to different
models on one server or different servers.

1. Open Zotero settings → **History Zotero Auto-Tagger** → **Connections**.
2. Click **Add…**. Enter **Connection name**, choose **Server type**, and set
   **Server address** to your actual API base. New profiles begin with the LM
   Studio preset; changing the type on an already saved profile does not promise
   to replace the address. Inspect it yourself.
3. Configure endpoint trust and authentication as required. Enter the model ID
   in **Classification model**, or use **Find Models…**.
4. Let valid changes save. Text edits normally save after a short pause (about
   half a second) or when leaving the field; selections save immediately. Invalid
   entries show feedback and leave the last valid stored value in place.
5. Click **Test Connection…**, inspect the result, then **Set Active** to use the
   profile for future ordinary classification jobs. The list marks it **(active)**.

To edit, choose **Edit a saved connection**. The **Classification** and **Advanced**
per-profile controls edit this same selected connection, which may differ from the
active one. Settings do not start classification; a running job retains its
captured configuration and credential.

To duplicate, select a saved profile and click **Duplicate…**. Edit the copy to
save it automatically. It receives a separate identity, clears private endpoint
trust and does **not** inherit the saved token. Review its address, model, trust
and authentication before activating it. Use **Delete…** and its confirmation to
remove a profile and its associated saved credential; deletion is subject to the
interface's profile guards.

## Discovery, manual identifiers and testing

**Find Models…** contacts the model-listing API and lets you select an identifier.
The list can include unavailable models or, on a shared server, embedding and chat
models. Listing does not prove that a model is loaded or capable of classification.
If discovery is unsupported but chat inference is available, type the exact ID
from the server into **Classification model**. Display names and file names may
not equal the API identifier.

**Test Connection…** reports reachability, authentication, API compatibility,
model discovery and, when possible with a selected model, lightweight inference
and structured-output behavior. It sends a synthetic JSON request, not publication
content. A blocked route or authentication failure can prevent the inference part
from running. Read **not tested** and **unverified** literally; an HTTP response or
successful listing is not a successful model response.

A lightweight inference pass confirms only a small request under current settings.
It does not establish historical accuracy, large-document capacity or reliable
completion of every classification. Tests are explicit actions; opening settings,
changing tabs and saving settings do not contact the server. **Overview** shows
local information and session test status; it does not continuously monitor servers.

## Authentication and changing endpoints

Choose **None** when the server requires no authentication. Choose **Bearer token**
when it requires an API token, then enter that server-issued secret in
**New API token**. Do not use a token from an unrelated hosted provider. The field
is a write input: it clears after saving and never displays the retained secret.
A blank field preserves the saved token; **Forget Saved Token** removes it.

Classification and embedding connections accept RFC 6750 Bearer token syntax,
with `:` also allowed for LM Studio API tokens. Tokens can contain up to 4,096
characters. Whitespace, including spaces and line breaks, and control characters
are rejected.

Tokens are encrypted in the Zotero profile and bound to the connection identity,
normalized endpoint, provider and authentication mode. Changing the saved address,
server type or authentication mode invalidates/forgets the old credential; reenter
an appropriate token. An address edit clears endpoint trust. Renaming a profile or
changing its model alone does not delete its credential. Always retest after a
meaningful change. Forgetting locally does not revoke a server-issued token or
stop a running job that already captured it; cancel that job and revoke the token
at the server if needed.

## Understand capacity and time limits

A **token** here is a unit of model text, often part of a word; it is unrelated to
an API authentication token. A **context window** is the amount of text the model
can consider in one request, including input and output. The plugin cannot enlarge
the server's real context by changing a setting.

In **Classification**, **Available model context (tokens)** should reflect the
capacity configured in the server. The implementation default is 8,192.
**Maximum response length (tokens)** defaults to 1,400 and reserves room for output;
it must be at most half the configured context. Too little output room can truncate
JSON, while reserving more leaves less room for evidence. Server behavior can vary.

**Wait for each response (seconds)** defaults to 90 and limits one response wait.
**Maximum requests for each publication** defaults to 5 and bounds classification
passes and retries. **Processing time for each publication (seconds)** defaults to
240 and limits classification processing; extraction and separately bounded
embedding preparation mean this is not an exact end-to-end wall-time promise.
Increasing limits permits more work or slower responses; it does not guarantee
better scholarship or successful completion. **Analysis depth** begins at
**Balanced**; **Thorough** can consider more candidates within the remaining budgets.

Begin with valid defaults and the server's actual capacity. If structured responses
fail, inspect **Advanced → Response format**: **Automatic (recommended)** provides
bounded compatibility handling; **Strict structured responses** requires server
support, while **Plain JSON compatibility** still requires correctly formed output.
See the [Settings reference](settings.md) for all defaults, ranges and interactions,
and [Troubleshooting](troubleshooting.md) for symptom-based recovery.

## Optional independent embedding connection

An **embedding model** converts text into numerical vectors so the plugin can find
passages and vocabulary terms with related meanings. It supplies additional
candidates; it does not replace the classification LLM or decide final tags.
Its server may be the same program and computer, or a separate permitted endpoint.
A successful classification connection does not configure it automatically.

1. Make an embedding-capable model available in your server. A chat model is not
   sufficient merely because it appears in the model list.
2. Open **Semantic Retrieval**. Set **Embedding server address** to its API base,
   for example `http://127.0.0.1:1234/v1` if that server serves embeddings there.
3. For a LAN server, verify and select **Trust this private LAN embedding endpoint
   (trust does not encrypt HTTP)**. Classification endpoint trust is separate.
4. Set **Embedding authentication** and, if needed, **New embedding API token**.
   This credential is separate even if both services use the same address.
5. Enter **Embedding model** or click **Find Embedding Models…**. The default ID
   `text-embedding-qwen3-embedding-0.6b` is an implementation default, not a promise
   that your server has that model or a hardware recommendation.
6. In **Advanced → Embedding retrieval guidance**, match **Model input style** to
   the model's documented input expectations. Use **Plain input (generic)** for
   plain input models; use **Instruct / Query (instruction-aware models)** and
   appropriate **Retrieval guidance for the embedding model** where required.
7. Click **Test Embedding Connection**. It sends synthetic text and checks returned
   vectors. Expect **Embedding connection passed** with a dimension count. This
   tests embeddings, not chat inference or scholarly quality.
8. To use it during classification, check **Enable meaning-based retrieval alongside
   text matching** in **Semantic Retrieval**. Alternatively, the context-menu
   **Generate embeddings…** command explicitly prepares caches without classifying
   or applying tags; it is separate from this enablement checkbox.

Valid embedding settings save automatically. A saved endpoint or authentication
mode change forgets its token; **Forget Embedding Token** removes it explicitly.
Changing endpoint, model, input style or guidance changes vector compatibility.
Existing bytes may remain, but incompatible vectors cannot be reused. Complete,
compatible vocabulary and document caches can avoid embedding requests; misses
may contact the embedding server. Classification still needs its LLM connection.
Embedding failures can fall back to text matching, with notices to inspect.

## Common connection failures

| Symptom                               | What to check and expect                                                                                           |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Address rejected or trust required    | Use a permitted literal address and direct API base; remove operation suffixes and inspect exact LAN trust         |
| Connection refused / no HTTP response | Start the server, check port/listening interface and firewall, and confirm Zotero networking is online             |
| HTTPS negotiation failed              | Check certificate trust and address matching on the server; endpoint trust does not bypass TLS checks              |
| Redirect or proxy route blocked       | Enter a direct permitted destination; the plugin requires direct transport                                         |
| Authentication failed (401/403)       | Check authentication mode, token and server permissions; endpoint changes can require a new saved token            |
| Models listed but inference fails     | Choose an available chat model, check its exact identifier, server capacity and structured response support        |
| Discovery unavailable                 | If only the listing API is unsupported, try a known manual model ID and inspect the separate inference result      |
| Timeout or incomplete coverage        | Check server load, model context/output limits and request/time budgets; read the result before increasing limits  |
| Chat works but embedding test fails   | Use an embedding-capable model and its independent address, credentials and input style                            |
| Changes seem ineffective              | Check the editing profile versus the active profile, field validation, and whether the job captured older settings |

## Related guides and how it works

Return to [Getting started](getting-started.md) for the first-publication workflow.
Read [Privacy and security](privacy-security.md) before sending sensitive work to
a server or sharing diagnostics. For technical detail, read
[Connections, authentication and privacy](../architecture/connections-privacy.md).
