# Network and hosted service routes

Paxeer mainnet-beta uses EVM chain ID `{{chain}}` (`{{chain_hex}}`).
The LayerX kernel inside `paxd` executes and orders each transaction and builds each block;
validators check and commit it. A receipt is final
when its block is committed. Hosted services provide application APIs and views
of that network; they do not form a second execution or settlement network.
Sub-chains are tenant domains in the database, launchable without new infrastructure.

This page describes the checked-in route registrations. A registered application
route still needs its configured upstream, authentication and readiness checks
before it can serve requests. A backend route and a route admitted by the hosted
gateway are identified separately below.

## Public node JSON-RPC

The public node endpoints serve JSON-RPC at the root path over HTTPS and
WebSocket. Select a node URL from the [public RPC reference](../site/paxeer-docs/src/app/public-rpc/page.tsx).

The node registers {{namespaces}}. The `test` namespace is opt-in on non-live chains.
Transport and legacy-method settings are described in [EVM JSON-RPC](rpc.md).
Check `eth_chainId` for `{{chain_hex}}` and compare `eth_blockNumber` across configured nodes.
Node availability does not imply that every method in an upstream Geth namespace
is supported. See [Public RPC endpoints](../site/paxeer-docs/src/app/public-rpc/page.tsx)
for the individual URLs and client examples. The root HTTP/WebSocket proxy mapping
is in [the node installation template](../../tools/bringup/install-archive.sh).

The old router and its `{{old_rpc}}`, `/rpc/ws`, `/rpc/schema` and `/rpc/evm/ws` public topology are retired.
There is no separate LayerX interface, sequencer service or independent guarantor finality.
The `layerxd` binary is retired.
The hpx library mirror distributes build libraries; it does not serve chain RPC.

## Sources and discovery

The authoritative dispatch code for hosted requests is
[gateway main.rs](../../services/platform/hosted/gateway/src/main.rs),
[routes.rs](../../services/platform/hosted/gateway/src/routes.rs),
[explorer_proxy.rs](../../services/platform/hosted/gateway/src/explorer_proxy.rs)
and [ui_proxy.rs](../../services/platform/hosted/gateway/src/ui_proxy.rs).
Hosted JSON-RPC method contracts are in
[openrpc.json](../../services/platform/hosted/gateway/openrpc.json), with dispatch
in [rpc.rs](../../services/platform/hosted/gateway/src/rpc.rs).
These hosted `px_` methods are not promises of methods on every public node.

The [route catalogue](../../tools/paxeer-x/route-catalogue.json), schema
`{{schema}}`, is compiled into the gateway. It supplies generic proxy
metadata, but also retains historical service descriptions, paths and node
records. Its total row count is not a count of reachable merged-network APIs.
[gen-system-docs.sh](../../tools/docs/gen-system-docs.sh) renders catalogue
metadata. Use the dispatch sources above to determine whether a route is
admitted, which authentication it requires and how unavailable backends refuse
requests.

{{discovery}}

The protected `{{LAYERX_GATEWAY_ROUTE_BINDINGS_FILE}}` configures generic service
bindings and allowed origins. The gateway checks readiness, network identity and
wire version before forwarding. A missing or unhealthy generic binding returns
{{unavailable}} `route_unavailable`. Discovery metadata alone does not enable an upstream.

## Services

The names below identify owners and catalogue groups. They do not describe
independently deployed consensus components. Application routes use the
configured hosted origin; the public node origin above is not a universal
origin for all application paths.

{{services}}

## Routes by service

Templates use `{name}`, `:name` or `[name]` as documented by the owning handler.
They are placeholders, not literal URL characters or permission to traverse an
arbitrary path. Each table states whether it describes hosted admission, an
upstream registration or a retired compatibility surface.

### explorer

Hosted backend requests have prefix `{{prefix}}`. The prefix is stripped
before forwarding to the configured Blockscout backend, preserving the admitted
query string. The following table is the explicit `ROUTES` registration in
`explorer_proxy.rs`; prepend `{{prefix}}` to each upstream path.

All requests require the configured public Host. Supplied Origin and Referer must
match the public explorer origin. Unsafe requests require Origin or Referer;
rows marked session/CSRF also require a nonempty `{{csrf}}` for non-GET
requests. Backend account authentication and authorization still apply.
Only the admitted explorer cookies are forwarded and response cookies are scoped
to `{{cookie}}` with Secure. These routes do not require a generic gateway API key.

{{explorer}}

The socket entry uses WebSocket upgrade handling, not an ordinary GET response.
`{{prefix}}{{socket}}` carries the explorer socket protocol; it
is not the public node subscription endpoint. Use root node WebSocket for
`eth_subscribe`.

The retained archive routes are explorer database views under
`{{archive_prefix}}`. The transaction signature and status
routes are under `{{tx_prefix}}`.
Their backend declarations are in
[api_router.ex](../../{{api_router}}).
Archive names and historical anchor fields do not create another finality layer.
The hosted capabilities response removes the {{capabilities}} keys.

Explorer target bounds are {{max_target}} bytes overall, {{max_path}} for the path and {{max_query}} for the
query. Paths reject percent escapes, backslashes, duplicate slashes and traversal;
query percent escapes must be valid. A malformed target returns {{explorer_target_refused}}
`explorer_target_refused`. Unknown routes return {{unknown_route}} and a wrong method on a
known route returns {{wrong_method}}, both with `explorer_route_not_admitted`. Missing backend
configuration returns {{explorer_not_configured}} `explorer_not_configured`; a failed upstream request
returns {{explorer_upstream_unavailable}} `explorer_upstream_unavailable`.

The frontend uses {{page_methods}} page and asset allowlists in `ui_proxy.rs`. Common
page patterns include:

{{pages}}

Next data and static resources use constrained paths such as
`{{next_data}}{build_id}/{page}.json` and `{{next_static}}{asset}`.
Public icons and configuration assets use explicit lists/prefix policies in
`ui_proxy.rs`; these examples do not admit arbitrary files. Frontend account
pages, backend account routes and the explorer socket have different handlers.

#### Price feed API admission

The explorer backend proxy admits these {{feed_count}} read-only feed routes through its
existing target, origin, header and upstream checks. Market ids contain only
ASCII decimal digits (at most {{segment}} characters); update hashes are `{{hash_prefix}}` followed by
{{hash_len}} hexadecimal digits. Other feed paths and methods remain refused. Query
parameters, including the `block_number` and `index` history cursor, are forwarded
unchanged to the backend.

{{feed}}

The overview carries `FeedView` markets and chain head; history carries items and
`next_page_params`; detail carries the stored type-127 submission, observation
acceptance flags and exact decimal price strings.

#### Advanced filters and backend-only explorer APIs

The hosted explorer proxy admits these {{filter_count}} advanced-filter routes.

{{filters}}

{{backend_intro}} outside the hosted allowlist.

{{backend}}

The feed page patterns {{feed_pages}} are on
the hosted frontend page allowlist. The existing `{{advanced_page}}`
page registration does not admit its backend API by implication.

The [backend admission inventory](../../{{inventory}})
is separate from the Rust frontend and backend allowlists. The hosted frontend
serves only its admitted pages and constrained Next data routes.

### wallet-gateway

The wallet service registers its handlers in
[index.ts](../../{{wallet_index}}). These are upstream
registrations. The hosted generic proxy additionally requires a matching
catalogue entry and healthy binding; registration in Fastify does not add an
entry to the hosted allowlist.

Current wallet transaction and approval routes include:

{{wallet}}

The hosted catalogue includes the EVM approval paths and
`{{sponsored}}`, together with sponsorship submit and status.
Requests still require a healthy service binding and upstream authorization.

Agent reads use `{{poll_guard}}`; value-moving/signing requests use
`{{action_guard}}`. The current
[agent action handler](../../{{action_source}})
registers `{{action}}` and
`{{poll}}`. The old LayerX deposit action is removed from
that handler. Agent authentication challenge/verify/refresh, agent reads and
precompile helpers are registered by the route modules imported in `index.ts`.
They operate on the same network; they do not establish a second execution lane.

The old `{{lx_review}}`, `{{lx_approve}}`,
`{{lx_sign}}` and `{{lx_approvals}}` names still appear in
[sign.ts](../../{{legacy_source}}) and the hosted
catalogue as legacy activity-approval compatibility handlers. They are not the
EVM approval flow above or evidence of a separate network interface. Do not
assume every old wallet path returns {{retired_status}}: status depends on the owning handler.

### wallet-ui

Wallet pages are {{page_methods}} routes under `{{wallet_root}}`, forwarded by the UI proxy to
the protected wallet origin. Examples are {{wallet_examples}}. Static icons, splash screens,
service-worker and manifest files are constrained by the explicit UI lists and
asset policies. Hundreds of image GET/HEAD entries in the old catalogue are
static files, not distinct transaction APIs.

`{{LAYERX_GATEWAY_UI_BINDINGS_FILE}}` provides the protected wallet origin and the
optional Human evidence profile. UI proxying does not bypass upstream session
or operation checks.

### human

The Human HTTP server selects operations from the checked-in
[Human API schema](../../services/human/schema/human-api/README.md).
Its [HTTP handler](../../services/human/crates/layerx-human-service/src/server/http.rs)
checks `operation.retired()` before authorization and dispatch. Retired schema
operations return HTTP {{retired_status}} with code `{{retired_code}}`, copy key
`{{retired_copy_key}}` and retry classification `{{retired_retry}}`.

The following are the retired operation routes in that schema. Catalogue aliases
under `/human` may forward to the same upstream operations; an alias does not
restore a retired operation.

{{human}}

Account/session bootstrap, profile, security, notifications, support and agent
operations must be read from their schema sections, including their authorization
class and idempotency requirement. For example, retained intent and movement
route names do not promise that retired deposit, withdrawal or custody
operations are available. The schema and component implementation determine
the accepted operation and response, not the old catalogue purpose string.

### human-web

The optional profile in `ui_proxy.rs` retains {{human_page}},
{{human_api}}, and constrained {{human_assets}}. It requires a configured Human web origin and actual
page health checks. These registrations describe compatibility evidence UI,
not an independent checkpoint/finality service or a required public node page.

### archive

The standalone relay archive package and beta deployment are retired; the old
`/v1/history/*`, `/v1/sync/*` and `/v1/peers` catalogue rows are historical metadata,
not a supported archive deployment contract. The beta image/cluster definitions
no longer deploy that service. Retained explorer archive routes are listed in
[explorer](#explorer) and are owned by the explorer backend.

### kernel

The LayerX kernel inside `paxd` executes and orders each transaction and builds
each block; validators check and commit it. The hosted gateway retains a small
compatibility production parser in
[lib.rs](../../services/platform/hosted/gateway/src/lib.rs):

{{kernel}}

These code registrations do not imply a separate settlement network or a live
component backend. Missing backend authority must return unavailable rather
than fabricated state. Public reads also register {{read_method}}
{{reads}} in
[public_reads.rs](../../services/platform/hosted/gateway/src/public_reads.rs),
with selector validation and bounded per-client/global read limits.

Hosted JSON-RPC is {{rpc_method}} `{{rpc_path}}` with `{{media_type}}`. It supports the methods
in OpenRPC, including `{{px_register}}`, account/balance/asset reads,
`{{px_getHistory}}`, `{{px_getUnifiedHistory}}`, `{{px_getCommit}}`, `{{px_getValidators}}`,
`{{px_getReceiptKeys}}`, `{{px_getSequenceBatch}}`, `{{px_requestFunds}}`,
`{{px_listHolderRecords}}`, `{{px_getNetwork}}`, `{{px_getCapabilities}}` and
`{{px_getRouteCatalogue}}`. Method-specific validation, authorization and backend
availability apply. The dispatcher refuses `lx_` methods with JSON-RPC {{unknown_code}}
`{{unknown_message}}`; old {{legacy_ws}} entries are retired.

### paxeer-boundaries

This is a historical catalogue label. Use the root node HTTP/WebSocket endpoints
in [Public node JSON-RPC](#public-node-json-rpc) for chain access. Some hosted
source branches still recognize retired prefixed RPC paths; their presence is
not a supported public node endpoint contract. Do not copy the old `web3_*`
catalogue row as the current node namespace list.

### program-registry

External `{{programs}}` and every descendant path are retired REST ingress.
The gateway returns {{refused}} `{{refusal}}` before generic catalogue dispatch, including
registry reads, interface/source lookups and source publication. Historical
registry metadata does not make these routes live.

### programs-runtime

The same retired `{{programs}}` prefix refusal covers call, simulate, read,
deploy, upgrade, wind-down, activity and idempotency receipt routes. External
`{{activities}}` and its descendants are also refused with {{refused}} `{{refusal}}`.
Use the merged network's transaction interfaces and committed chain evidence;
there is no separate Programs executor service implied by these old groups.

### bridge

The catalogue's `{{bridge}}` row is a JSON-RPC method, not a REST bridge path.
Bridge contract reads use the node's root endpoint and the deployed contract
ABI/address for the relevant network. The wallet bridge UI is an application
surface; its existence does not make the retired deposit action available.

### markets

Likewise, the duplicated `{{markets}}` entries describe contract reads, not {{markets_count}}
market HTTP routes or a settlement boundary. Resolve current contract and
precompile interfaces from their owning implementation before constructing a call.

### indexer

{{indexer}} are hosted JSON-RPC methods with the
OpenRPC parameter and response contracts. Indexer/history views do not create
independent finality; commitment of the network block remains authoritative.

### agentd

{{agent}} is handled specially by `routes.rs`: it requires a gateway
API key, a configured agentd binding with matching network identity, and an
application/json request within the {{agent_limit}} MiB body limit. Agent method/session
requirements remain the owning service's responsibility.

### mcp-a2a

The gateway handles `{{mcp_path}}` using configured MCP bindings. Tool selection and
owner/principal authorization apply; old `{{mcp_method}}` names in the catalogue are
tool operations, not independent HTTP paths. See the binding and MCP handling
in `routes.rs` rather than treating every metadata row as a mounted API.

### gas

The hosted catalogue admits {{gas_verbs}} for {{gas_first}},
{{gas_submit}}, {{gas_status}} and {{gas_retry}}, forwarding
to the gas upstream's corresponding unprefixed path. The older {{gas_direct}}
and {{gas_other}} entries are also generic proxy declarations. Preflight origins
and signed sponsorship requests are validated; a quote is not a transaction
receipt. Wallet `{{sponsored}}` is a separate upstream registration.

### hpx

The generic catalogue declares {{hpx_method}} {{hpx_first}},
{{hpx_more}} and {{hpx_post}}
`{{hpx_register}}`. These require gateway API-key authorization, the hpx ingress
policy and healthy service binding. Their upstream paths strip `{{hpx_prefix}}`.
They are registry/distribution endpoints, not node JSON-RPC.

### interop

Generic proxy declarations cover `{{adapters}}`, protocol-specific paths under
`{{http}}`, `{{mcp}}`, `{{a2a}}`, `{{operations}}` and
`{{migration}}`. Each declaration selects an exact method and owning adapter;
prefixes are not unrestricted mounts. Most operations require a gateway API key;
the adapters listing is public. Migration additionally requires customer
authorization and refuses client-supplied internal identity headers.

### mirror

{{mirror}} is a generic proxy declaration requiring a gateway API key
and healthy mirror binding. It reports application mirror status, not network
finality.

### ramp

{{ramp}}
are upstream ramp contracts. The hosted catalogue also declares aliases under
`{{ramp_prefix}}`, including {{ramp_ready}} mapped to upstream `{{ready_upstream}}`.
Provider/customer authority is checked by the owning ramp service.

### search-web

{{search_method}} {{search}} are declared generic proxy paths
for the search-web upstream. The service enforces x402 payment requirements;
a hosted binding does not make a paid request public or free.

### webhooks-dashboard

The generic catalogue includes dashboard reads under `{{dashboard}}`, webhook
endpoint/delivery/dead-letter management under `{{webhooks}}`, and the public
{{scheme}}. Principal sessions protect the other declared
operations. Creation, key rotation, suspension/resumption and replay use their
exact declared methods and identifiers; discovery alone does not authorize them.

## Authentication, transport and readiness

Generic proxy rows carry authentication labels consumed by `routes.rs` and the
upstream service. Gateway API-key routes authenticate at the gateway. Human,
wallet, interop, ramp and dashboard requests retain upstream authorization;
public read, signed operation and session-guarded routes have different policies.
Never send trusted internal principal/API-key headers from a client: the gateway
refuses supplied {{identity}} headers.

The generic HTTP client uses a {{CONNECT_TIMEOUT}}-second connection timeout and {{IO_TIMEOUT}}-second I/O
timeouts. Catalogue proxy rows declare {{retries}} retries. These are per-operation
settings, not an end-to-end deadline guarantee for every transport. UI streaming
and explorer sockets have specialized handling in `http.rs`, `ui_proxy.rs` and
`explorer_proxy.rs`. Readiness checks and backend refusals must be preserved;
repeated submission is not a safe response to an ambiguous timeout.

Hosted {{ops_method}} {{ops}} are
gateway operational registrations. They do not replace the node's root
`eth_chainId` check, wallet readiness or explorer backend health. Configure
`{{LAYERX_GATEWAY_PUBLIC_HOST}}`, `{{LAYERX_GATEWAY_EXPLORER_FRONTEND_URL}}` and
`{{LAYERX_GATEWAY_EXPLORER_BACKEND_URL}}` for the explorer proxy; upstream origins
are HTTPS origins, not credentials or node RPC aliases.

## Denied surfaces

The catalogue's denied surfaces remain:

{{denied}}

Private service discovery returns {{private_error}} `private_service`. A public metadata row,
frontend asset or historical catalogue entry does not admit any of these private
surfaces or bypass the route, origin, identity and scope checks above.

<!-- owners.kernel, paxeer-boundaries -->
Network execution and node state; use root node RPC. Historical group names do not define a settlement hop.

<!-- owners.explorer -->
Explorer frontend and Blockscout backend through explicit hosted allowlists; native account views have their own binding.

<!-- owners.wallet-ui, wallet-gateway -->
Wallet pages and authenticated wallet/agent APIs; distinguish service registrations from hosted catalogue admission.

<!-- owners.human -->
Schema-defined account, session, agent, activity and security APIs; retired operations return {{retired_status}}.

<!-- owners.human-web -->
Optional evidence page/API profile retained in UI proxy code; not a node RPC or finality authority.

<!-- owners.agentd, mcp-a2a -->
Agent RPC and configured MCP tools; service and owner authentication still apply.

<!-- owners.gas, interop, ramp, search-web, mirror -->
Application adapters with route-specific authorization and upstream bindings.

<!-- owners.indexer -->
Hosted history projections and reads; network commitment determines finality.

<!-- owners.bridge, markets -->
Contract/state reads through node RPC and their owning application APIs.

<!-- owners.hpx -->
Library/artifact distribution and registry, not chain RPC.

<!-- owners.archive -->
Historical catalogue group; the relay archive package and beta deployment are retired. Explorer archive views remain separately mounted.

<!-- owners.program-registry, programs-runtime -->
Historical REST groups; external Programs REST ingress is refused by the hosted gateway.

<!-- owners.webhooks-dashboard -->
Authenticated dashboard and webhook lifecycle/delivery APIs.

<!-- owners.replica-authority, core-boundary -->
Historical/private catalogue groups, not a separate public finality or execution boundary.

<!-- owners.ci, human-kms, identity, internal-services, private-profile, redis, wallet-attestors, xweb-attestors -->
Private implementation/deployment groups; service discovery does not make them public APIs.

<!-- discovery.catalogue -->
Catalogue plus configured readiness

<!-- discovery.service -->
Product service metadata and routes; {{health_error}} if unhealthy, {{private_error}} for private services, {{unknown_error}} for unknown services

<!-- discovery.rpc -->
Hosted catalogue contract; see OpenRPC for parameters

<!-- page.home -->
Explorer home

<!-- page.blocks -->
Blocks

<!-- page.transactions -->
Transactions

<!-- page.accounts -->
Accounts and address views

<!-- page.tokens -->
Tokens

<!-- page.advanced -->
Advanced filter page; its backend APIs are listed separately below

<!-- page.account -->
Account pages with upstream account authorization

<!-- page.native -->
Retained native/history page registrations; names do not establish a separate network

<!-- page.health -->
Frontend health API registrations, distinct from gateway readiness

<!-- kernel.Settle -->
Exact path; component backend, gateway API key and route scope required

<!-- kernel.State -->
Exact path; same backend and authorization requirements

<!-- kernel.Receipt -->
Identifier is exactly {{id_length}} hexadecimal characters; same backend and authorization requirements
