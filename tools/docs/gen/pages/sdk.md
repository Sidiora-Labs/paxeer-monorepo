# SDK surfaces

```sh
npm install {{wallet}}
npm install {{agent}}
npm install {{cosmos}}
pip install {{distribution}}
```

Build `sidioralabs-layerx-program-sdk` from source, in the monorepo at `programs/sdk/rust`. The crate is being packaged for crates.io.

Paxeer uses EVM chain id **125** (`0x7d`). The LayerX kernel inside `paxd` executes and orders each transaction and builds each block; validators check and commit it. A transaction is final when its block is committed. Sub-chains are tenant domains in the database, launched without separate infrastructure.

Public node JSON-RPC uses the root URL; select a node from the [public RPC reference](../site/paxeer-docs/src/app/public-rpc/page.tsx). The hpx library mirror distributes build libraries. Hosted gateway APIs have their own configured URL; their `px_` contract is [openrpc.json](../../services/platform/hosted/gateway/openrpc.json).

This reference covers the wallet package, the agent TypeScript and Python SDKs, and the Rust program guest SDK. Export availability is an inventory of source declarations; it does not establish that a backend is configured or that a transport exchange has been verified. See also [EVM JSON-RPC methods](rpc.md), [precompile ABIs](precompiles.md), and the [system index](INDEX.md).

## Wallet (`sdk/wallet`)

Package [`{{wallet}}`](../../sdk/wallet/package.json) has {{entry_count}} public entry points:

{{entries}}

### Wallet authentication and signing

`PaxeerWallet` requires `apiUrl`, `supabaseUrl`, and `supabaseAnonKey`; `fetch` is optional. `signInWithEmail` starts the magic-link flow, `signInWithOAuth` starts the OAuth flow, and `getSession`, `getUser`, `onAuthStateChange`, and `signOut` expose the authentication lifecycle. Authenticated wallet API calls carry the session's bearer token.

`getStandardSelf()` reads `GET /v1/wallet/me` and returns `null` on HTTP 404. `provisionStandardWallet()` explicitly calls `POST /v1/wallet/provision`. `getWallet()` composes those operations and provisions when needed. `signTransaction`, `sendTransaction`, and `signMessage` use the configured wallet API. `sendTransaction` validates the response and authenticates an included receipt, or reads one from the returned chain's `rpc_url`.

`TxRequest` accepts decimal strings or `bigint` for value and gas quantities; value is in wei. `SendTxResponse` includes `tx_hash`, `address`, `chain_id`, and an optional `receipt`. A transaction hash or an absent receipt does not establish commitment. API failures use `PaxeerWalletError` with `code`, `status`, and `detail`; a missing session raises `NO_SESSION` with status 401.

EVM review uses `EvmReviewWalletConfig` with `evmReview.storage` implementing `EvmReviewStorage.getItem` and `setItem`. `reviewEvmTransaction` requires an unsigned EIP-1559 transaction with a destination and checks the returned review against its transaction and principal. `approveEvmTransaction` requires the retained original review; `evmApprovalStatus` reconciles the server artifact. The exported `EvmTransactionReview` and `EvmApproval` types describe these artifacts, including `signing_unknown` recovery state.

Funded accounts are retired. The retained funded methods reject with `FundedUnsupportedError` (`FUNDED_UNSUPPORTED`, HTTP status 410); funded types and React hooks remain compatibility exports.

### Provider and wallet discovery

`PaxeerProvider` implements `Eip1193Provider`. Configure `gatewayUrl`, `rpcUrl`, and a `token` supplier; optional keys are `chainId` (default 125), `confirm`, and `fetch`. `gatewayUrl` is the wallet API base, while `rpcUrl` is the node URL. `eth_requestAccounts` obtains or provisions the embedded account. Signing requests use the authenticated gateway and recheck account/session state around confirmation. Read requests are proxied to the node unless the provider handles the method locally.

The provider supports `eth_sendTransaction`, `personal_sign`, `eth_signTypedData_v4`, and the wallet's receipted/sponsored operations. `eth_sign` accepts the supported digest constructions rather than arbitrary signing input. `eth_signTransaction`, older typed-data variants, `wallet_addEthereumChain`, and the retired `paxeer_*Custody` methods raise `UnsupportedMethodError`.

Provider events include account, chain, connection, and disconnection changes. `ProviderRpcError` subclasses preserve machine-readable codes: user rejection 4001, unauthorized 4100, unsupported method 4200, disconnected 4900, chain disconnected 4901, invalid parameters -32602, and internal error -32603. `GatewayRefusalError` also retains the gateway reason, HTTP status, and response body.

`announceProvider`, `discoverProviders`, `validateProviderInfo`, and `install` provide EIP-6963 discovery. `install` announces the provider and sets `window.paxeer` when a browser window exists. `WalletInterface` and `walletInterfaces` expose embedded and injected wallets through common account, chain, transaction, message, and typed-data methods.

### Reads, receipts, and application helpers

The following are selected exports from the root entry point; each linked source contains its associated option, response, and error types.

{{helpers}}

`EndpointClient` accepts `nodeUrl` (or `url`) and optional `hostedUrl`, plus `fetch` and `headers`. An omitted node URL uses `DEFAULT_ENDPOINT_URL`. `px_` reads go to the node root; only `px_register` and `px_requestFunds` require `hostedUrl`. Account, asset, balance, capabilities, network and history methods, including `resolveAccount`, `getChainAccount`, `listBankAssets`, `getCapabilities`, `getNetwork`, `getBankBalances`, `getChainHistory`, `historyPages`, and `history`, use the node.

`EndpointClient.batch()` follows the same split: `px_register` and `px_requestFunds` go to the configured hosted gateway; all other methods, including `px_getReceiptKeys`, go to the node. Results retain the original call order. Without `hostedUrl`, a batch containing either hosted operation throws `JsonRpcTransportError`. Its legacy error message refers to hosted reads, but read-only batches do not require `hostedUrl`.

`KernelAvailability` checks the network consensus state through the node and caches successful availability observations for 5,000 ms by default. `KernelClient` returns `KernelRead<T>` with either `available: true` and a result, or `available: false` and a reason. Structured JSON-RPC error -32010 with `data.code = "kernel_unavailable"` can carry `not_configured`, `unreachable`, or `consensus_unavailable`. Other errors propagate. An unavailable read must not be presented as an empty balance or a successful transaction.

`HumanClient` takes `url`, `kernel`, optional `fetch`, and an optional `authorization` supplier. It plans at `POST /v1/intents/plan`, submits at `POST /v1/intents/submit` with an idempotency key, and reads `GET /v1/journeys/{id}`. Submission checks kernel availability first.

`pax_sequencerReceipt` and the `SequencerReceipt*` identifiers are retained API names, not a separate execution network. `readSequencerReceipt` authenticates returned receipt data with governed keys obtained through `px_getReceiptKeys`. `waitForSequencerReceipt` takes a target `rung`, bounded `attempts`, `intervalMs`, and optional abort `signal`; exhaustion raises `ReceiptTimeoutError`. The status ladder is `submitted` → `receipted` → `committed`. Journey `done` maps to `receipted`, while `done-finalised` maps to `committed`; callers must distinguish progress from commitment and inspect execution status for success.

Module factories exported by the wallet are {{factories}}. They provide module-specific calls, encoding, and response/event decoding. Use the named address constants and ABI definitions in those sources when constructing calls. `sendModuleTransaction` returns a transaction hash; `sendModuleTransactionReceipted` additionally requests receipt evidence.

The React entry point exports `useSession`, `useWallet`, `usePaxeerWallet`, and `useStandardAccount`. `useWallet` uses the auto-provisioning `getWallet`; `useStandardAccount` performs a passive read and exposes `refresh`. The compatibility hooks `useFundedTiers` and `useFundedAccount` surface the retired funded API's errors.

## TypeScript (`services/agent/sdk/typescript`)

Package [`{{agent}}`](../../services/agent/sdk/typescript/package.json), entry point [`src/index.ts`](../../services/agent/sdk/typescript/src/index.ts). The table follows that entry point's declarations and re-exports. The `aiMarket` namespace re-exports `ai_market.ts`. Agent transport, receipt verification, native program calls, intent/history, account derivation, and precompile helpers are distinct surfaces within this package; exporting an operation does not demonstrate live backend wiring.

The generated Cosmos bindings in [`sdk/js`](../../sdk/js/package.json) are the separate `{{cosmos}}` package, with `types/*`, `rest`, and `encoding` entry points.

{{typescript}}

## Python (`services/agent/sdk/python`)

Distribution `{{distribution}}`, import `layerx_sdk`, entry point [`__init__.py`](../../services/agent/sdk/python/layerx_sdk/__init__.py). This list follows the package's explicit `__all__`, including the tenant-chain helpers. As with TypeScript, the exported transport and verifier interfaces do not establish deployment availability or transport agreement.

{{python}}

## Rust (`programs/sdk/rust`)

Crate [`{{crate}}`](../../programs/sdk/rust/Cargo.toml) (`layerx_program_sdk`), root [`src/lib.rs`](../../programs/sdk/rust/src/lib.rs). This is the `no_std` program guest SDK. Host-call bindings and `entry` are available on `wasm32`; `bindgen` and its re-exported generator types are available on non-`wasm32` targets. Other targets can use the pure types and codecs without a running host.

### Public modules

{{modules}}

### Crate-root re-exports

Grouped `pub use` declarations expose the individual names below at the crate root. Their kinds come from their declarations in the defining module.

{{items}}

### Reference functions and macros

The crate-root reference helpers are **const functions**, callable on all targets:

{{references}}

[`macros.rs`](../../programs/sdk/rust/src/macros.rs) exports {{macros}}. They generate program entry/panic code for the guest; `callable!` aliases `entrypoint!`.

<!-- index.ts -->
`PaxeerWallet`, EVM review types, and re-exports of the modules below

<!-- react.ts -->
Optional React hooks and their result/options interfaces; React 18 or later is a peer dependency

<!-- rpc.ts -->
`JsonRpcClient`, `JsonRpcError`, `JsonRpcTransportError`, `decodeResponse`, `parseReceiptKeyResponse`; JSON-RPC calls and batches

<!-- endpoint.ts -->
`EndpointClient`, `DEFAULT_ENDPOINT_URL`, `EndpointClientOptions`, account/balance/history decoders, `balanceOfCalldata`

<!-- kernel.ts -->
`KernelClient`, `KernelAvailability`, `kernelUnavailableFrom`, `KERNEL_UNAVAILABLE_CODE`, `DEFAULT_KERNEL_AVAILABILITY_TTL_MS`, and budget/grant snapshot types

<!-- human.ts -->
`HumanClient`, `HumanServiceError`, `HumanDecodeError`, journey and intent decoders; plan, submit, and journey reads

<!-- receipt.ts -->
`readReceiptKeyPins`, `decodeSequencerReceipt`, `authenticateSequencerReceipt`, `readSequencerReceipt`, `waitForSequencerReceipt`, `ReceiptTimeoutError`

<!-- ladder.ts -->
`LADDER_RUNGS`, `statusLadder`, `decodeExplorerStatus`, `readExplorerStatus`, `submittedTransfer`, `recoverTransferObservation`, `observeTransfer`

<!-- agent.ts -->
`agentPublicKey`, `agentDid`, `agentRequestMethod`, `agentRequestDigest`, `signAgentRequest`, `bindingMessage`, `signBinding`, `agentClaimDigest`, `buildClaim`, `claimAgent`

<!-- modules/index.ts -->
`ModuleProvider`, transaction/event helpers, `listHolderRecords`, and the module factories below

<!-- types.ts -->
Wallet configuration, transaction, account, asset, history, intent, receipt, EIP-1193 and availability types; `assertSendTxResponse`, `PaxeerWalletError`, `FundedUnsupportedError`

<!-- errors.ts -->
`PROVIDER_ERROR_CODES`, `ProviderRpcError` subclasses, `GATEWAY_REFUSAL_REASONS`, `gatewayRefusal`
