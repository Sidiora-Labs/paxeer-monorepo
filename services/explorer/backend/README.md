# Paxeer X Network Explorer backend

This is the backend of the Paxeer X Network block explorer, a Blockscout
Elixir umbrella application with package version `10.2.6`. It indexes
Paxeer mainnet-beta over node EVM JSON-RPC, stores indexed data in PostgreSQL,
and serves the explorer frontend in [`apps/explorer`](../../../apps/explorer).

Paxeer uses `paxd` with EVM chain id **125** (`0x7d`). The LayerX kernel
inside `paxd` executes and orders each transaction and builds each block;
validators check and commit it. A receipt is final once its block is committed. The explorer's indexed view can lag the node. Public node
JSON-RPC uses each configured node's root URL. The
[explorer overview](../README.md#network-and-interfaces) describes node access
and links to the hosted gateway's `px_` contract. Sub-chains are tenant
domains in the database, launchable without new infrastructure.

## Umbrella applications

| Application | What it does |
| --- | --- |
| [`apps/ethereum_jsonrpc`](apps/ethereum_jsonrpc) | JSON-RPC client and per-node variants, including `paxeer_x` |
| [`apps/explorer`](apps/explorer) | Ecto schemas, database migrations and chain queries |
| [`apps/indexer`](apps/indexer) | Fetches blocks, transactions, receipts and tokens into the database; includes the native price-feed fetcher |
| [`apps/block_scout_web`](apps/block_scout_web) | Phoenix endpoint serving REST and, when enabled, GraphQL APIs |
| [`apps/nft_media_handler`](apps/nft_media_handler) | NFT media fetching, resizing and upload, off unless enabled |
| [`apps/utils`](apps/utils) | Helpers shared by the other applications |

The umbrella's `apps/explorer` is the Elixir database application; the
monorepo's `apps/explorer` is the separately built web frontend.

## Paxeer X additions

The fork uses `CHAIN_TYPE=paxeer_x` and
`ETHEREUM_JSONRPC_VARIANT=paxeer_x`. Its adapter,
[`EthereumJSONRPC.PaxeerX`](apps/ethereum_jsonrpc/lib/ethereum_jsonrpc/paxeer_x.ex),
normalizes Cosmos-originated transaction type `0xffffffff` to the configured
explorer type (`PAXEER_X_COSMOS_TRANSACTION_TYPE`, default `127`). EVM balances
and values remain in 18-decimal units; they are not the six-decimal bank
amounts. `PAXEER_X_NATIVE_COIN_DECIMALS` defaults to `18`.

Paxeer schemas live under `apps/explorer/lib/explorer/chain/paxeer_x/`,
import runners under `apps/explorer/lib/explorer/chain/import/runner/paxeer_x/`,
and migrations under `apps/explorer/priv/repo/migrations/`.

Token `volume_24h` is the USD volume from recorded trades only and is null when no trades are recorded.

The registered read APIs below are relative to `/api/v2` and use `GET`.
[`api_router.ex`](apps/block_scout_web/lib/block_scout_web/routers/api_router.ex)
and the linked controllers define their contracts. The first table describes
the current native account, transaction and feed APIs.

| Path | Purpose |
| --- | --- |
| `/paxeer-x/capabilities` | [Last successful capability probe](apps/block_scout_web/lib/block_scout_web/controllers/api/v2/paxeer_x/capabilities_controller.ex), plus native feed availability when present |
| `/addresses/:address_hash_param/unified` | Native identities, balances and cursor-paginated activity |
| `/transactions/:transaction_hash_param/status` | [Live native transaction status](apps/block_scout_web/lib/block_scout_web/controllers/api/v2/paxeer_x/transaction_status_controller.ex): `submitted`, `receipted` or `committed` observation and committed height |
| `/transactions/:transaction_hash_param/signature` | Verified native receipt, receipt key, signature and evidence-backed rung |
| `/paxeer-x/feed/markets` | [Native price-feed markets](apps/block_scout_web/lib/block_scout_web/controllers/api/v2/paxeer_x/feed_controller.ex) and latest observations |
| `/paxeer-x/feed/markets/:market_id/updates` | Paginated observations for one market |
| `/paxeer-x/feed/markets/:market_id/rounds` | Paginated aggregate rounds for one market |
| `/paxeer-x/feed/updates` | Paginated native submissions, optionally filtered by feeder or market |
| `/paxeer-x/feed/updates/:hash` | One native submission |

Historical anchor and old receipt rows are read-only data. Archive APIs serve
these frozen items with no live settlement status; use the current capability,
feed and native transaction-status routes linked separately above for live data.
The three registered archive routes below are relative to `/api/v2`:

| Path | Purpose |
| --- | --- |
| `/paxeer-x/archive/anchors` | Frozen historical anchor checkpoints |
| `/paxeer-x/archive/receipts` | Frozen historical receipts and their recorded verification status |
| `/paxeer-x/archive/receipts/:id` | One frozen receipt by its full hash |

### Frontend integration

The web frontend's
[`paxeerX.ts`](../../../apps/explorer/lib/api/services/general/paxeerX.ts)
registers `paxeer_x_unified_account` and `paxeer_x_capabilities` against the
current routes above. Its `:hash` account parameter corresponds to the
router's `:address_hash_param`.
[`paxeerXFeed.ts`](../../../apps/explorer/lib/api/services/general/paxeerXFeed.ts)
registers `paxeer_x_feed_markets`, `paxeer_x_feed_update` and
`paxeer_x_feed_market_updates`; its market `:id` corresponds to `:market_id`.
Market lists return `items` and `chain_head`; market history returns `symbol`,
`items` and `next_page_params`. A submission detail returns one transaction
item with `method: "submitPrices"`, `transaction_types: ["price_update"]` and
the recorded observations under `price_update.observations`.

[`paxeerXLists.ts`](../../../apps/explorer/lib/api/services/general/paxeerXLists.ts)
registers the transaction status and signature resources alongside explicitly
archived anchor and receipt resources. Use `/transactions/:transaction_hash_param/status`
for current transaction observations. Unified accounts and native feeds
use indexed native data independently of the frozen archive records.

### Native account, status and capabilities

[`UnifiedAccountController`](apps/block_scout_web/lib/block_scout_web/controllers/api/v2/paxeer_x/unified_account_controller.ex)
returns `identities` (`evm`, `pax`, `did`), `balances`, `activity`,
`next_page_params`, `page_cursor`, `first_page_cursor`, `page_number` and
`activity_total`. Follow the returned `next_page_params.cursor` unchanged;
cursors are bound to the account and snapshot and expire after one hour.
Invalid cursors return HTTP `422` with `message: "Invalid activity cursor"`
and a `reason`.

[`TransactionStatusController`](apps/block_scout_web/lib/block_scout_web/controllers/api/v2/paxeer_x/transaction_status_controller.ex)
returns `rung`, `block_number` and `committed_height`. An indexed consensus
block at or below the indexed committed head gives `committed`. Other observed
states can be `submitted` or `receipted`; neither establishes finality. A hash
not yet indexed can also return `committed` when its sequencer receipt and
native transaction/result inclusion evidence verify against pinned authority.
Its `block_number` remains null while `committed_height` reports the verified
height. Receipt signature verification alone establishes only `receipted`.
A hash with neither an indexed transaction nor verified receipt evidence returns
HTTP `404`. The
[signature endpoint](apps/block_scout_web/lib/block_scout_web/controllers/api/v2/paxeer_x/transaction_signature_controller.ex)
returns HTTP `404` when its receipt evidence cannot be verified. Successful
responses carry `receipt`, `receipt_key`, `signature` and `rung`, with
`committed_height` added only for a verified committed result. These
observations do not add another settlement network.

[`CapabilitiesController`](apps/block_scout_web/lib/block_scout_web/controllers/api/v2/paxeer_x/capabilities_controller.ex)
returns `addr`, `exchange`, `bridge`, `launchpad` and `checked_at`. Capability
probing is controlled by `PAXEER_X_CAPABILITIES_ENABLED` and
`PAXEER_X_CAPABILITIES_REFRESH_SECONDS` (default `30`). Before a successful
probe, the surface flags are false and `checked_at` is null; a failed refresh
retains the previous snapshot. `price_feed: true` is included only when the
fetcher is active or, with the indexer disabled, the database has a successfully
scanned feed block within 1000 blocks of the indexed head.

### Native feed and frozen archives

The [feed controller](apps/block_scout_web/lib/block_scout_web/controllers/api/v2/paxeer_x/feed_controller.ex)
reads indexed native `MsgSubmitPrices` transactions from consensus blocks.
Submission lists return `items` and `next_page_params`, newest first by block
number and CometBFT index. Follow the returned pagination parameters. Failed
submissions remain visible with `status: "error"`; each observation carries
`accepted`. Only accepted observations of successful consensus submissions
advance the latest market price and market history. A submission whose block
loses consensus disappears from these reads.

Enabling collection with `PAXEER_X_PRICE_FEED_ENABLED=true` requires
`PAXEER_X_COSMOS_REST_URLS`, `PAXEER_X_COMETBFT_RPC_URLS` (comma-separated
HTTP or HTTPS URL lists) and a non-negative `PAXEER_X_PRICE_FEED_START_BLOCK`.
`PAXEER_X_PRICE_FEED_CONCURRENCY` controls live block scanning, while
`PAXEER_X_PRICE_FEED_REPLAY_CONCURRENCY` controls the number of acceptance
replay block reads performed side by side; both default to `4`.
The market-discovery precompile is configured by
`PAXEER_X_PRICE_FEED_PRECOMPILE`, default
`0x0000000000000000000000000000000000001020`.
`PAXEER_X_PRICE_FEED_RETENTION_DAYS` must be positive when set; unset means no
retention limit. The Compose environment example sets it to `30`.

The [archive controller](apps/block_scout_web/lib/block_scout_web/controllers/api/v2/paxeer_x/archive_controller.ex)
serves frozen history, not current finality evidence. Lists return `items` and
`next_page_params`; each archive item has `frozen: true`. Receipts expose the
stored historical `verification_status` (`unverified`, `sequencer_signed`,
`batch_included`, `state_proven`, `checkpoint_finalised` or
`settlement_anchored`), with no live `status` field. This frozen value does not
advance as a current transaction progresses; do not poll it for settlement.
Live transaction consumers should use the committed node's receipt interface:
`pax_sequencerReceipt` with `px_getReceiptKeys` and native inclusion evidence,
as verified by the explorer's
[`SequencerReceipt`](apps/explorer/lib/explorer/chain/paxeer_x/sequencer_receipt.ex).
Use `/api/v2/transactions/:transaction_hash_param/signature` for the verified
receipt and evidence-backed rung, and
`/api/v2/transactions/:transaction_hash_param/status` for current transaction
observations. A signed receipt alone is `receipted`; verified native inclusion
establishes `committed`. Follow the archive's returned pagination parameters. An invalid or
unknown receipt ID returns HTTP `404`. Use the explicit `/archive/` paths above
for historical anchors and receipts; current transaction observations use the
native status and signature endpoints.
Archive items carry `frozen: true`; their historical verification fields do
not establish a current transaction's rung. Live native receipts and feed
submissions do not populate these frozen archives.

### Live delivery and hosted transport

The V2 Phoenix WebSocket uses `/socket/v2/websocket`. Subscribe to
`paxeer_x_feed:new_update` for native submissions, including failed submissions,
or `paxeer_x_feed:market:<id>` for accepted observations of one non-negative
market id. Both topics deliver `new_update` events: the submission payload
matches its feed detail REST response, and the market payload matches its
market history item. Reconnect through the REST lists and their pagination
parameters to recover history; socket delivery is a live notification stream.

The hosted transport must admit the same live interfaces: the status and
signature GET paths, all four `/api/v2/paxeer-x/feed/` GET paths above, and the
WebSocket upgrade at `/socket/v2/websocket` with both feed topics. Forward
query parameters and preserve response status codes, payloads and lifecycle
semantics. Frozen `/archive/` reads cannot substitute for these live interfaces.

### Explorer accounts

User preferences, private tags, watchlists, API keys and custom ABIs use
`/api/account/v2`, with session authentication and CSRF protection. These
explorer user accounts are distinct from native chain identities. See the
[current account API blueprint](apps/block_scout_web/API%20blueprint.md) for
routes, payloads and errors. Account functionality requires `ACCOUNT_ENABLED`;
when disabled its API returns HTTP `404` with
`{"message":"Account functionality is disabled"}`.

Runtime settings are read in [`config/runtime.exs`](config/runtime.exs); the
[backend Compose preset](../deploy/env/backend.example.env) documents the
local deployment values. The public OpenAPI document is served at
`/api/v2/openapi` when the API is enabled.

## Building and testing

Use the Elixir and Erlang versions pinned in [`.tool-versions`](.tool-versions).
From this directory:

```sh
mix deps.get
mix compile
```

From the monorepo root,
`services/explorer/deploy/tools/mix-in-builder.sh` runs mix commands inside
the pinned builder image with disposable PostgreSQL and Redis sidecars. The
image includes Node 22.16.0, solc 0.8.17 and 0.4.24, Vyper 0.4.3, Rust 1.85.1 and Chromium
with ChromeDriver. It builds the wallet sign-in native library for Linux.
Compiled Elixir code is retained in a named volume unique to the working tree.

Tests that reach `block_scout_web` first install page dependencies with `npm ci`
and run the assets package's `deploy` script. The endpoint serves the resulting
static files from the same build volume. Unchanged asset sources, lockfiles,
JavaScript toolchain and analytics settings reuse that output. Tests limited to
another umbrella application do not build page assets. Changes to the builder
recipe or dependency manifests cause the image to be rebuilt.

The optional `--retry-failed` flag comes before the `test` command and is accepted
only for tests. If the first run records failed tests, the tool reports the retry
on stderr and runs `mix test --failed` once with the original test arguments,
inside the same container and against the same database. The retry's exit code
becomes the tool's exit code. A passing first run, or a nonzero exit without
recorded failed tests, returns immediately with the first exit code.

For example:

```sh
services/explorer/deploy/tools/mix-in-builder.sh compile
services/explorer/deploy/tools/mix-in-builder.sh test apps/explorer/test/explorer/chain/paxeer_x
services/explorer/deploy/tools/mix-in-builder.sh --retry-failed test apps/block_scout_web/test
```

`scripts/explorer/gate-test.sh` runs the Paxeer X suites per umbrella
application, frontend checks and signature-provider tests. The
[explorer overview](../README.md) describes the builder, development gates,
lint scripts and local Docker Compose stack.

## Contributing

The contribution guide and code of conduct are in
[CONTRIBUTING.md](CONTRIBUTING.md) and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

## License

GNU General Public License v3.0. See [LICENSE](LICENSE).
