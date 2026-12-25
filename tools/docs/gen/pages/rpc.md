# EVM JSON-RPC methods

Paxeer mainnet-beta uses EVM chain ID **{{chain}}** (`{{chain_hex}}`). The LayerX kernel inside
`paxd` executes and orders each transaction and builds each block; validators check and commit it. A transaction
is final once its block is committed.

Public JSON-RPC uses a node's root path. Use the node's root WebSocket URL for
subscriptions. Select the endpoint from the
[public RPC reference](../site/paxeer-docs/src/app/public-rpc/page.tsx) and set `NODE_RPC_URL`
to its HTTPS root URL for this shell example. The hpx library mirror distributes
build libraries and does not serve chain RPC.

```bash
curl "$NODE_RPC_URL" \
  -H 'Content-Type: application/json' \
  --data '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}'
```

The result is `"{{chain_hex}}"`. Sub-chains are tenant domains stored in the database;
they do not require another node deployment. The node handler resolves registered
domains at `/chain/<id>`; the root endpoint selects the base chain.

## Catalogue and availability

Sources: the HTTP and WebSocket service registrations in
[`rpc/server.go`](../../rpc/server.go), the registered types' exported and
promoted methods, and the callback eligibility rules in
[`core/deps/geth/rpc/service.go`](../../core/deps/geth/rpc/service.go).
JSON-RPC names lowercase only the first character of the Go method name.
`DebugAPI.AsRawJSON` is a Go helper returning `{{helper_result}}`; the callback
rules reject that signature, so it has no JSON-RPC method.

[`rpc/served_methods.go`](../../rpc/served_methods.go) distinguishes ordinary
calls from subscription selectors. Registration snapshots are stored in
[`served_methods_http.golden`](../../rpc/testdata/served_methods_http.golden)
and [`served_methods_ws.golden`](../../rpc/testdata/served_methods_ws.golden).
The server registrations and callback rules determine the available calls.
Geth also supplies `rpc_modules`; WebSocket supplies `eth_subscribe` and
`eth_unsubscribe`. Registration does not guarantee successful execution:
configuration and backend availability still apply.

Configuration is under `[evm]` in `app.toml`, as defined in
[`rpc/config/config.go`](../../rpc/config/config.go):

- `{{key_DenyList}}` can deny registered methods on either transport.
- `{{key_EnabledLegacyPaxApis}}` gates the {{legacy_count}} legacy `pax_*` and `pax2_*` calls on
  HTTP. Its defaults allow only {{default_calls}}. A disabled legacy call returns code `{{legacy_code}}` with error
  data `"{{legacy_data}}"`. Enabled legacy calls carry the
  `{{legacy_header}}` response header. Prefer standard `eth_*` and
  `debug_*` calls for new integrations. `pax_sequencerReceipt` is exempt from
  this legacy gate; WebSocket registers `pax_sequencerReceipt` without the legacy methods.
- `{{key_EnableUnsafeKeyringRPC}}` defaults to `{{EnableUnsafeKeyringRPC}}`. Local signing calls
  (`eth_sign`, `eth_signTransaction`, `eth_sendTransaction`, and legacy
  `pax_sign`) remain registered but refuse execution while disabled.
  Enabling this option on a live chain prevents either server from starting.
  Sign locally and broadcast with `eth_sendRawTransaction` instead.
- `{{key_EnableTestAPI}}` defaults to `{{EnableTestAPI}}`. The `test` service is registered only
  on HTTP when this option is `true` **and** the chain ID is non-live.

In the tables, **HTTP, WS** means registered on both transports. HTTP-only
legacy rows remain subject to the allowlist described above. Subscription
selectors are listed separately under [WebSocket subscriptions](#websocket-subscriptions).

{{methods}}

## WebSocket subscriptions

Use `eth_subscribe` with a selector as the first parameter. The selectors below
are not standalone JSON-RPC method names.

{{subscriptions}}

For example, send this JSON on an open WebSocket connection:

```json
{"jsonrpc":"2.0","id":1,"method":"eth_subscribe","params":["newHeads"]}
```

The result is a subscription ID. Notifications use `eth_subscription`; stop a
subscription with `eth_unsubscribe` and `[subscriptionId]`. HTTP clients can
poll with `eth_newFilter`, `eth_newBlockFilter`, or
`eth_newPendingTransactionFilter`, read updates with `eth_getFilterChanges`,
read a log filter with `eth_getFilterLogs`, and release it with
`eth_uninstallFilter`. These polling calls are also registered on WebSocket.

Pending transaction notifications require the node's receipt feed:
`newPendingTransactions` emits hashes in receipt order and refuses subscriptions
on nodes without that feed. A slow subscriber can receive a
`{"lagged":"0x<count>"}` notification reporting dropped hashes.
`eth_newPendingTransactionFilter` likewise requires a receipt log feed and
supports hashes only; requesting full transactions is refused. Its changes
are the hashes receipted since the previous poll.

<!-- px -->
The `px` namespace is served at the node root beside the other namespaces and
answers from node state. `px_getReceiptKeys` returns the governed receipt
signing keys used to authenticate `pax_sequencerReceipt` results. Its result is
`{"keys":[...]}`; entries contain {{key_fields}}. An empty list is valid. `px_register` and `px_requestFunds`
validate their parameters and then answer `{{hosted_code}}` with error data code
`{{hosted_data}}`: registration and funding are operations of
the hosted identity and faucet services, whose method contract is
[`services/platform/hosted/gateway/openrpc.json`](../../services/platform/hosted/gateway/openrpc.json).

`px_getReceiptKeys` reads the local keeper's governed key set and requires an
explicit empty parameter array, `[]`. Missing, unreadable or invalid key state
returns code `{{read_code}}`, message `{{read_message}}`, and error data code
`{{keys_error}}`; a forwarding URL does not supply this state.

`pax_sequencerReceipt` uses a configured local receipt source or a receipt
forwarding URL. Without either, it returns code `{{receipt_code}}` and the message
`pax_sequencerReceipt served by sequencer`. These are roles within the merged
network. Receipt progress is `{{RungSubmitted}}`, `{{RungReceipted}}`, or `{{RungCommitted}}`; a signed
execution receipt before commitment does not establish block finality.
