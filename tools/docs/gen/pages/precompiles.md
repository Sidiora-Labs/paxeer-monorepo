# Precompile ABIs

Paxeer uses EVM chain id **{{chain}} (`{{chain_hex}}`)**. The LayerX kernel inside `paxd` executes and orders each transaction and builds each block; validators check and commit it. A receipt is final when its block is committed. Kernel accounts and EVM accounts use the same chain state. Tenant sub-chains are database domains, rather than separate infrastructure.

Use `eth_call` for reads and `eth_sendRawTransaction` for signed writes through a node's root JSON-RPC endpoint. See [public JSON-RPC endpoints](../site/paxeer-docs/src/app/public-rpc/page.tsx) and [EVM JSON-RPC methods](rpc.md).

This catalogue preserves the ABI functions, events, errors and Solidity declarations useful for encoding calls and decoding history. **An ABI file, an address constant or an ABI-discovery result does not establish that a method is currently served.** Select the implementation at the queried block height and apply the lifecycle notes below. Function counts count declarations, including retained or disabled functions. Mutability labels reproduce the ABI declaration, including historical declarations.

Sources: [precompile registration and discovery](../../precompiles/setup.go), [node keeper wiring](../../node/precompiles.go), [activation plans](../../node/upgrades.go), [implementation switches](../../node/precompiles_v6120.go), each linked ABI, and the [Solidity interfaces](../../contracts/src/precompiles/). For module parameters, see [chain modules](chain-modules.md).

## Availability and upgrades

The node's activation gates use the applied upgrade height and module state. `{{fork}}` activates the fork precompile group; `{{venues}}` selects perpetuals at `{{short.perps}}`, generation 2 launchpad at `{{short.launchpad}}`, pricefeed at `{{short.pricefeed}}`, and the {{rail_count}} spot rails. The merge plan is `{{merge}}`: it activates the {{construct_count}} construct precompiles at `{{short.layerxledger}}`–`{{short.layerxchains}}` and the {{agent_count}} agent precompiles at `{{short.orob}}`–`{{short.eip712}}`. Constructors must be registered and their keepers supplied; the address table alone is insufficient. The current node imports those constructors and validates the merge set. These are code activation rules, not a claim that every public node has applied every plan.

Retained addresses may deliberately execute a refusal. The common retirement response is an EVM revert with `Error(string)` carrying `{{disabled}}: {{disabled_message}}; <name> retired`; see [retirement encoding and height checks](../../precompiles/common/retire.go).

| Surface | Lifecycle in the current implementation | Replacement or selection |
| --- | --- | --- |
| `layerxverify`, `{{short.layerxverify}}` | Every method refuses from the merge height with `{{disabled}}`, naming `layerxVerify`. Receipt inclusion, discovery proof and non-raw Ed25519 domain verification are already retired in the retained executor. | Verify the committed block/header and its native state proofs. |
| `layerxcustody`, `{{short.layerxcustody}}` | Every method, including views, deposits, withdrawal claims, forced exits and deposit-root registration, refuses from the merge height, naming `layerxCustody`. | Fund the derived sub-account with a bank send; use bank or ledger moves for native transfers and bridge `{{short.layerxbridge}}` for outward transfers. |
| `layerxanchor`, `{{short.layerxanchor}}` | Writes refuse from the merge height. Historical views remain only while the anchor store is retained. From `{{delete}}`, all selectors refuse, naming `layerxAnchor`; an unwired anchor also refuses. | Read finality from the committed block. State proofs refer to the committed app hash at a height. |
| Legacy exchange ABI, `{{short.layerxexchange}}` | Replaced at `{{venues}}` by the perps ABI. Legacy keeper intent creation refuses with `ErrRetired` (module code `{{exchange_code}}`, reason `{{exchange_error}}`); the old ABI is not a second current interface at this address. | Use the perps `{{getOrder}}` and `{{getPosition}}` views and synchronous trading methods. |
| Oracle data queries, `{{short.oracle}}` | Both methods unconditionally refuse with `{{oracle_error}}`. | Select the pricefeed or agent oracle ABI appropriate to the data needed. |
| Ledger payer grants, `{{short.layerxledger}}` | `issueGrant`, `revokeGrant`, `draw` and `getPayerGrant` retain their selectors but refuse the retired route with `{{grant_error}}` (module code `{{grant_code}}`), subject to ordinary caller, input and pause checks. | Use the supported ledger payments and native budget operations; do not create new payer-grant flows. |
| Pay `budgetPull`, `{{short.layerxpay}}` | Always refuses with `{{disabled}}`, naming `layerxpay`. | Use the supported native funding and budget spending methods. |
| Generation 1 launchpad surface addresses | Retirement runtime reverts with `{{retired_call}}` for any call. | Resolve the generation 2 role or pool surface from chain state. |

Historical ABI event declarations below describe decoding schemas; retired operations do not become active by retaining an event definition.

## Selecting an ABI and destination

At `{{short.launchpad}}`, only `precompiles/launchpad/abi.json` is the direct launchpad ABI. The role files under `precompiles/launchpad/abi/` describe distinct registered role and pool surfaces, whose deployed addresses come from chain state. Direct selector conflicts resolve in this order: {{precedence}}. SidioraERC20 describes token contracts used in nested calls. Do not send the whole SidioraPool, SidioraNFT, Treasury or token ABI to the fixed launchpad address. See [launchpad dispatch](../../precompiles/launchpad/launchpad.go) and [role ABI selection](../../precompiles/launchpad/abi.go). The Router role is a trading contract role.

Spot ABIs map one-to-one to rails; they are not interchangeable. See [served spot set](../../precompiles/spot/spot.go) and [address constants](../../modules/spot/types/keys.go).

| ABI | Destination |
| --- | --- |
{{rails}}
| Share-token operations | Dynamic native ERC20 pointer returned by vault `{{share_call}}` |

`{{reserved1}}` and `{{reserved2}}` have no registered spot precompile. Share balances are bank balances of `spot/share/<lowercase token address>`; the spot keeper mints and burns them inside vault transactions. The `share.json` ABI describes the native ERC20 pointer; share minting and burning are keeper operations. Share pointers emit ERC20 `Transfer` and `Approval`, without `OwnershipTransferred`. See [share creation and accounting](../../modules/spot/keeper/shares.go) and [served event selection](../../precompiles/spot/events.go).

The distribution `staking_abi.json` is a test helper, not an additional ABI at `{{short.distribution}}`. Send staking operations to the staking precompile at `{{short.staking}}`. The common ERC20 ABI is a contract template, with no fixed precompile address.

## Encoding and result semantics

The signatures below expand every JSON ABI tuple recursively as `(type field, ...)`, preserving array suffixes and component order. These are ABI descriptions, not Solidity source declarations. For selector hashing, remove field names and use canonical tuple types; use the linked JSON with an ABI encoder. Events mark indexed arguments explicitly so callers can distinguish topics from data. Solidity structs and data locations are defined in the linked interface sources.

Programs is fixed at `{{address.layerxprograms}}`; Chains is fixed at `{{address.layerxchains}}`. Programs' own gate requires the merge plan's applied height, and refuses inactive calls with `{{disabled}}: {{disabled_message}}`.

Programs `{{quoteCallFee}}` returns `{{quoteCallFee_result}}`. The ceiling is the sum of each budget word times its active schedule price, bounded to `uint128`; `feeAsset` is the schedule's asset identifier, matching `getCurrentFeeSchedule`, rather than a schedule digest. `{{getValueAccount}}` returns the real `{{getValueAccount_result}}` flag from the host. An absent account returns `(0, false)`; the boolean does not indicate existence. See [fee quote handler](../../precompiles/layerxprograms/method_quote.go) and [account view handler](../../precompiles/layerxprograms/view_accounts.go).

Ledger `payExact` takes `expiresAtMs`, a Unix expiry in milliseconds; the keeper selects the next account sequence. It returns no ABI values and emits `PaymentExact` on success. The retired payer-grant route keeps the `issueGrant`, `revokeGrant`, `draw` and `getPayerGrant` declarations for compatibility. See [payment handlers](../../precompiles/layerxledger/payments.go).

The current `XWebProgramRequested` schema is `{{request_schema}}`. It describes program-origin requests; the old `origin/input/deadline` layout is historical. Decode current logs using [the xweb ABI](../../precompiles/xweb/abi.json) and its [emitter](../../precompiles/xweb/xweb.go).

## Summary

{{summary}}

{{sections}}

## Solidity interfaces (`contracts/src/precompiles/`)

These source declarations are retained for contract bindings and historical decoding. The availability rules above also apply to these interfaces. Struct definitions are available in each linked source. Use the JSON ABI when an interface exposes only part of a package ABI.

{{interfaces}}

## Goal 2 stage-2 activation

The unscheduled `GOAL2_PLAN_NAME` plan (currently `{{goal2}}`) adds PMM math at
`{{address.pmmmath}}` and selects pricefeed v2 at
`{{address.pricefeed}}`. Below its applied height,
PMM is absent and the original pricefeed ABI remains in use.

PMM implements contract {{pmm_version}}: {{pmm_calls}}. It is stateless, refuses delegatecall and charges {{pmm_gas}} plus
{{pmm_byte}} gas per input byte. The fast path marks it fail-fast and re-executes calls
on the ordinary path. The reserved spot addresses `{{reserved1}}` and `{{reserved2}}`
remain empty.

Pricefeed v2 adds {{v2_calls}} with the existing view gas table
({{view_gas}} plus {{view_byte}} per input byte) and a maximum batch of {{batch}} ids. Its aggregate
logs use the kind-{{kind}} synthetic receipt, tag `{{tag}}`, hash
`keccak256(tag || uint64_be(height))` and provisional index `{{index}}`.
Only changed markets emit logs, ordered by market id, while V2Live is set.
The plan enables first-in-block refresh only for explicit
`{"first_in_block":true}` info; see the [draft notes](../release/goal-2-release-notes.md).

<!-- common -->
ABI template for ERC20 contracts and pointers. Resolve a concrete contract address before encoding a call.

<!-- staking_helper -->
Test-only helper ABI embedded by `distribution_test.go`. These staking signatures are not methods of the distribution precompile at `{{short.distribution}}`; use the staking ABI at `{{short.staking}}`.

<!-- role -->
ABI of the registered {{role}} surface. Its target address comes from chain state; it is not generally interchangeable with the direct `{{short.launchpad}}` ABI. Generation 1 surfaces retire with `{{retired_call}}`.

<!-- token -->
Token-contract ABI used by nested calls. This is not a fixed precompile endpoint.

<!-- launchpad -->
Direct `{{short.launchpad}}` ABI. Shared selectors follow the role precedence described above; role-specific surfaces must use their own ABI and registered destination.

<!-- layerxanchor -->
Retained historical ABI. Writes are retired at `{{merge}}`; views are retired at `{{delete}}`. All calls after store deletion revert with `{{disabled}}: {{disabled_message}}; layerxAnchor retired`. These checkpoint and bond declarations do not provide current network finality.

<!-- merge -->
Served after merge activation with the node-supplied keepers and registered constructor.

<!-- layerxchains -->
Served after merge activation. These operations manage tenant domains in the shared database, including their allowances and lifecycle; creating one does not launch a separate node network.

<!-- layerxcustody -->
Retained historical ABI. Every method below, including views, deposit/depositToken, withdrawal, forced exit and deposit-root methods, is retired from the merge height and reverts with `{{disabled}}: {{disabled_message}}; layerxCustody retired`. Use native bank balances and moves, or the outward bridge.

<!-- layerxexchange -->
Historical ABI for the implementation below `{{venues}}`. The current address serves the perps ABI instead. Old intent submission is retired with keeper `ErrRetired` (code `{{exchange_code}}`, reason `{{exchange_error}}`). Do not encode current perps reads with these batch-number/witness signatures.

<!-- layerxledger -->
Served after merge activation. Payer-grant methods `issueGrant`, `revokeGrant`, `draw` and `getPayerGrant` are retained but refuse with `{{grant_error}}`; see the lifecycle table. `payExact` uses a Unix expiry in milliseconds, returns no ABI values, and emits `PaymentExact` on success.

<!-- layerxpay -->
Served after merge activation. `budgetPull` is always retired and reverts with `{{disabled}}: {{disabled_message}}; layerxpay retired`. Other budget, escrow, service and stream declarations are subject to their normal keeper checks.

<!-- layerxprograms -->
Served at this fixed address after merge activation. `feeAsset` is the active schedule asset identifier; `frozen` is the actual host freeze flag, with `(0, false)` for an absent account. See the result semantics above.

<!-- layerxverify -->
Retained historical ABI. Every method is retired from the merge height and reverts with `{{disabled}}: {{disabled_message}}; layerxVerify retired`, even if the ABI declares it pure. Before the merge, receipt-inclusion and discovery methods and non-raw Ed25519 domains already refuse as retired.

<!-- oracle -->
Retained ABI only. Both methods always refuse with `{{oracle_error}}`.

<!-- perps -->
Served at `{{short.perps}}` from `{{venues}}`, replacing the legacy exchange ABI. Orders and positions are read directly from current module state.

<!-- pricefeed -->
Served from `{{venues}}`; this is distinct from the retired oracle-data ABI at `{{short.oracle}}` and the agent oracle at `{{short.aggregator}}`.

<!-- rail -->
Served only at this rail address. Select this ABI for calls and logs at this address.

<!-- share -->
Resolve the native ERC20 pointer with vault `shareTokens(token)` before using this ABI. Share minting and burning belong to the spot keeper. The pointer emits ERC20 `Transfer` and `Approval` events.

<!-- xweb -->
Current program-origin events use `kind`, `payload` and `sequence`. The catalogue below reflects the current ABI, including indexed fields; the historical origin/input/deadline schema must not be used to decode these logs.

<!-- ILayerXAnchor -->
Historical interface. Anchor writes retire at the merge; all selectors retire at the store-deletion plan. Calls then revert with `{{disabled}}` as described above.

<!-- ILayerXCustody -->
Historical interface. All selectors retire at the merge, including deposits, views, withdrawal claims, forced exits and deposit-root methods. Calls then revert with `{{disabled}}` as described above.

<!-- ILayerXVerify -->
Historical interface. All selectors retire at the merge; the pure declarations below do not imply availability. Calls then revert with `{{disabled}}` as described above.

<!-- IXWeb -->
`onXWebResponse` is the requester callback interface; it is implemented by the consumer, not served as an xweb precompile method.
