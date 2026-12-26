# CLI commands

The developer CLI binary is `{{binary}}`. Its command definitions and dispatch live in
[`tools/platform/cli/src/main.rs`](../../tools/platform/cli/src/main.rs), with wallet,
token, chain-registry and workspace subcommands in the same directory. Run
`{{binary}} <command> --help` for flags; `{{flag.json}}` selects machine-readable output.
The catalogue below describes the current handlers, including their availability
limits.

## Network and transport

Paxeer mainnet-beta uses EVM chain ID `125` (`0x7d`). The LayerX kernel inside `paxd`
executes and orders each transaction and builds each block; validators check and commit it. Execution receipts
can precede consensus commitment; a receipt is final once its block is committed.
There is no separate LayerX interface or sequencer service in the merged network.

Public node JSON-RPC uses the root path on `https://api1.mainnet-beta.paxeer.network`
through `https://api14.mainnet-beta.paxeer.network` (except `api7`) and
`https://api-mainnet-beta.paxeer.network`. The node registers HTTP namespaces
`debug`, `echo`, `eth`, `net`, `pax`, `pax2`, `px`, `txpool` and `web3` in
[`rpc/server.go`](../../rpc/server.go); method availability depends on configuration.
The optional `test` namespace is restricted to non-live chain IDs.
The `px` namespace answers from node state; `px_register` and
`px_requestFunds` are operations of the hosted identity and faucet
services declared in [the gateway OpenRPC contract](../../services/platform/hosted/gateway/openrpc.json).
`node.hyperpaxeer.com` is the hpx library mirror, not an RPC endpoint.

The router and its `/rpc`, `/rpc/ws` and `/rpc/schema` paths are retired.
The CLI's node transport (`rpc.rs`, `chains.rs`, `programs.rs`, `a2a.rs` and
the subscription transport) requires an HTTP(S) origin at the root path and
refuses any other path. `register` and `faucet` take an explicit hosted
service URL (`{{flag.gateway-endpoint}}` and `{{flag.service-endpoint}}`) and post to exactly
that URL. Local key operations, scaffolding, builds and offline receipt
verification do not require a live network endpoint.

For local network development, use `paxd` with an initialized local genesis, the
merged modules activated, and the node's configured EVM JSON-RPC listener. The
[`v6120-node.sh` local-node helper](../../tools/qualification/localnode/v6120-node.sh)
contains a concrete disposable-node setup, merge activation and precompile checks;
its `--sequencer` mode enables the node's integrated receipt/proposal path. It
writes the listener URL as `LOCAL_NODE_RPC` in its environment file. This is a
local chain setup; the legacy emulator commands below do not start that network.

## Wallets and tokens

Handlers: [`wallet.rs`](../../tools/platform/cli/src/wallet.rs),
[`wallet_derive.rs`](../../tools/platform/cli/src/wallet_derive.rs) and
[`wallet_signing.rs`](../../tools/platform/cli/src/wallet_signing.rs).

{{wallet}}

Network wallet and token operations depend on the configured transport and the
backend's published capabilities. Writes use an EVM key export, fee bounds and
independently pinned receipt policy. Wallet waits accept `submitted`,
`receipted` (the default) and `committed`.
The aliases `executed`, `batched` and `finalised` select `receipted`,
`committed` and `committed`, respectively. A committed result verifies the
signed receipt and matching successful EVM receipt, reporting
`trust: "pinned_receipt_key_and_authenticated_node"`. Independent consensus
verification requires chain proofs. Live notifications remain unverified.

## Projects, profiles and credentials

{{projects}}

[`config.rs`](../../tools/platform/cli/src/config.rs) stores public metadata and
profiles at `LAYERX_CONFIG`, or under `XDG_CONFIG_HOME` as `layerx/config.json`,
or at `~/.config/layerx/config.json`. The default profile is the legacy emulator at
`{{endpoint}}`, protocol network ID `{{network}}`; it is not mainnet chain ID `125`.
When configuring a profile with `environment use`, the current implementation
requires `{{flag.endpoint}}`, `{{flag.network-id}}` and either `{{flag.sequencer-trust-anchor}}` or
`{{flag.sequencer-trust-anchor-file}}` together. The emulator profile additionally checks
the advertised signing identity. Beta and production have no default endpoint.

## Chain registry

Sub-chains in the merged network are tenant domains: namespaces in the database
that launch without new infrastructure. The retained CLI registry commands in
[`chains.rs`](../../tools/platform/cli/src/chains.rs) read contract records or
submit a chain-creation transaction; they do not deploy a new node.

{{registry}}

These handlers use the configured node root. Tenant-domain URLs in `rpcUrl`
identify scoped registry output; public mainnet access uses the node endpoints above.

## Hosted accounts and payments

{{accounts}}

The handlers in [`account.rs`](../../tools/platform/cli/src/account.rs) and
[`payment.rs`](../../tools/platform/cli/src/payment.rs) use hosted REST routes.
`register` calls `px_register`, which creates an identity principal, not a funded
native wallet account; `faucet` calls `px_requestFunds`. These require the hosted
service URLs and their authentication.
A public node URL alone does not supply hosted accounts or payment quotes.

## Receipts and programs

{{programs}}

[`programs.rs`](../../tools/platform/cli/src/programs.rs) implements these program
operations through EVM calls, native lifecycle transactions and registry-mirror
requests. The receipt method name is retained in the merged node; it does not
denote an external executor. Network program operations use the configured node root.

## Legacy emulator

These retained commands exercise the pre-merge core harness for local development.
They do not start `paxd`, participate in BFT consensus, or establish mainnet finality.
Their implementation is in [`emulator.rs`](../../tools/platform/cli/src/emulator.rs)
and [`tools/platform/emulator`](../../tools/platform/emulator/src/main.rs).

{{legacy}}

## Agent transports

MCP connects to an enrolled agent daemon using its binding document; that daemon
is an agent credential/tool service. The network executes programs in `paxd`.
See [`install/mcp.rs`](../../tools/platform/cli/src/install/mcp.rs) and
[`mcp.rs`](../../tools/platform/cli/src/mcp.rs) for binding validation and serving.

{{agents}}

<!-- wallet create -->
Create and prefund an identity/main account only in the legacy emulator profile. Other transports return `wallet_registration_unavailable` before generating a key.

<!-- wallet import -->
Import a hexadecimal Ed25519 seed from standard input; this does not register an account.

<!-- wallet derive -->
Derive an EVM account and native identity from one BIP-39 phrase read from standard input or a file. Private-key export requires `{{flag.export-private-keys}}`; `{{flag.bind}}` submits an on-chain binding through the configured node root.

<!-- wallet balance -->
Read hosted observations with `{{flag.gateway-rpc}}`, or verify paired `{{flag.proof-snapshot}}` and `{{flag.proof-policy}}` inputs for the selected DID.

<!-- wallet history -->
Hidden and unavailable; returns `wallet_history_unavailable` because no authenticated DID activity-history backend is published.

<!-- wallet receipt -->
Verify receipt evidence at the requested commitment.

<!-- workspace -->
Inspect or operate on declared workspace modules. Subcommands are {{workspace}}; build/install/test actions support module selection and `{{flag.dry-run}}`.

<!-- environment -->
Inspect or switch endpoint profiles named `emulator`, `beta` and `production` (`testnet` is a legacy alias for `beta`). These are CLI profile names, not separate network execution domains.

<!-- chains list -->
Enumerate chain-registry records.

<!-- chains show -->
Read a registry record by ID or name.

<!-- chains create -->
Submit an EIP-1559 registry transaction on chain ID `125`, using `{{flag.name}}`, `{{flag.tier}}`, `{{flag.fee-share-bps}}` and an EVM key export supplied through `{{flag.evm-key-file}}` or `LAYERX_EVM_KEY_FILE`.

<!-- account create -->
Create a hosted account using email, display name and an idempotency key; a nonzero initial amount is refused. In the legacy emulator, it prefunds a local DID account instead.

<!-- account get -->
Read the active hosted profile or one legacy emulator DID account.

<!-- receipt get -->
Fetch the node's `pax_sequencerReceipt` result by its 0x-prefixed, 32-byte transaction hash at the configured node root.

<!-- receipt verify -->
Verify a canonical receipt file offline against independently supplied batch ID, asset, previous/resulting state roots and signing public key. This checks receipt evidence; it does not fetch consensus commitment.

<!-- program build -->
Build using a project's toolchain descriptor or release Cargo build for `wasm32-unknown-unknown`, then inspect the artifact. A descriptor's declared lint is run; the Cargo fallback reports that no determinism lint ran.

<!-- program upgrade -->
Submit a native program upgrade with the expected old code hash and optional migration hook/interface.

<!-- program registry -->
Read the protocol registry or mirror source material.

<!-- program registry verify-source -->
Returns source-verification unavailable after reading the deployed record, because `getProgram` exposes no source digest. Mirroring source does not establish source verification.

<!-- emulator up -->
Start the legacy standalone harness through `layerx_platform_emulator::run`, using the required `{{flag.sequencer-seed-file}}` and optional local listen/network/time/prefund settings.

<!-- emulator provision -->
Generate the legacy harness's Ed25519 signing seed and public trust anchor under the CLI profile directory (`emulator/sequencer.seed` and `emulator/sequencer.anchor`). Existing material is refused unless `{{flag.force}}` is supplied. This does not provision a network validator or proposer.

<!-- install mcp -->
Install the model context protocol server bound to an enrolled agent daemon; requires a usable binding and authenticated daemon tool catalogue.

<!-- mcp serve -->
Serve the tool catalogue for one enrolled agent daemon binding.
