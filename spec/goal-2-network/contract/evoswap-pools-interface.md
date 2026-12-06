# EvoSwap pools interface contract 1.1.0

Frozen interface between the EvoSwap pool contracts, the EvoSwap engine, SDK, MCP server and web interface, and the
Paxeer network work that serves them. The same bytes are a member of both goal-2 packs (`goal-2-evoswap` in repository
`evoswap`, `goal-2-network` in repository `paxeer-monorepo`). A change is a new contract version and a new pack version
of both packs.

Sections: P1 types and keys; P2 the manager; P3 hooks; P4 oracle pools and the curve; P5 the oracle adapter and the feed;
P6 periphery; P7 errors; P8 engine API additions; P9 network reads; P10 reference vectors and hand-offs; P11 what stays
compatible; P12 version rules.

Conventions. The Solidity declarations are the seam files under `spec/<pack>/seams/pools/src/` (types, interfaces,
`ManagerBase`), carried byte for byte by both packs; `scripts/check-pools-contract.py` fails when a file under
`pools/src/{types,interfaces}` or `pools/src/manager/ManagerBase.sol` differs from its seam, or when the version in
`PoolsContractVersion.sol` is not this document's. The v4-core types (`Currency`, `PoolKey`, `PoolId`, `BalanceDelta`,
`BeforeSwapDelta`, `Slot0`, `IHooks`, `IPoolManager.SwapParams`, `IPoolManager.ModifyLiquidityParams`) are vendored
verbatim from Uniswap v4-core `v4.0.0` (commit `e50237c43811bd9b526eff40f26772152a42daba`, MIT) under
`pools/src/vendor/v4-core/`, Solady `FixedPointMathLib` and `ERC721` from `v0.1.9` (commit
`1eb89b9af0a09468c6ccff51ce8ed5eb520b4fb5`, MIT) under `pools/src/vendor/solady/`. WAD is 10¹⁸. Pips are 10⁻⁶. Times are
milliseconds unless named otherwise. Chain id 125.

Changes from 1.0.0 (no wire change except where named): the pool key, delta and parameter structs are v4-core's (ABI
identical); `OraclePoolParams` is four nested groups (curve, fee, guard, cap) so every struct has at most 24 members;
`OracleParamOutOfBounds.field` = group·32 + position (curve 0, fee 32, guard 64, cap 96); the router's launchpad leg is a
separate `ILaunchpadAdapter` contract (`launchpadAdapter()` replaces `launchpadRouter()`/`launchpadQuoter()`) and the router
exposes `positionManager()`; the quoter reverts `QuoteResult` internally; the position manager and registry declare their
errors and ownership transfer; the manager's state is in three namespaced structs (P2); `NotAssembled` is gone.

---

## P1. Types and pool keys

Normative declaration: the seam file `pools/src/types/PoolTypes.sol` (pack path `spec/<pack>/seams/pools/src/types/PoolTypes.sol`), byte for byte.

| Constant | Value |
|---|---|
| `PAX` | `0x7D4B7B8CA7E1a24928Bb96D59249c7a5bd1DfBe6` (bank pointer, 6 decimals) |
| `PAX_WEI_PER_UNIT` | 10¹² (`msg.value` per pointer base unit) |
| Pool class | `tickSpacing == 0` → ORACLE; otherwise CL; `poolClass(id)`: 0 CL, 1 ORACLE (reverts `PoolNotInitialized` for an unknown id) |
| ERC-6909 currency claim id | `uint256(uint160(currency))` |
| ERC-6909 oracle share id | `uint256(PoolId) \| (1 << 255)` |
| Dead-share holder | `0x000000000000000000000000000000000000dEaD`, 1,000 shares at the first deposit |
| Hookless CL fee tiers (fee pips / tick spacing) | 100/1, 500/10, 3000/60, 10000/200 |
| Hooked CL pools | static fee ≤ 100,000 pips or 0x800000; tick spacing 1..32,767 |
| Hook gas cap for removal callbacks | 300,000 |
| Protocol fee share defaults | ORACLE 2,000 bps; CL 0 bps; maximum 5,000 bps |
| Router hop limit | 4 |

## P2. The manager

Normative declaration: the seam file `pools/src/interfaces/IEvoPoolManager.sol` (pack path `spec/<pack>/seams/pools/src/interfaces/IEvoPoolManager.sol`), byte for byte.

Semantics fixed here:

- State layout: `ManagerBase` keeps all manager state in namespaced structs: core at
  `0xe7834f383ca7824f49a8134ef485732536f7ef2310e2190eff0866e9da53fe41` (`keccak256("evoswap.pools.core") - 1`), CL pools
  (`mapping(PoolId => ClPoolState)`, `pools/src/types/ClTypes.sol`) at
  `0x93faf0f5ae0aaf5aec46aae23346082417f5b8aa1cf0e35bcfe3ca80322c01e3`, oracle configs and states (two mappings) at
  `0x7f5c7988cf5f0df7539cc186177b8dc3ad4913e9a621654ed6a6e43d91ad9041`; ERC-6909 state is in ordinary slots. The engine
  reads them with `extsload`.
- Deployment shape (arbiter ruling R8, 2026-12-05; the interface is unchanged): the manager is deployed as three immutable
  pieces sharing the manager's storage. `EvoPoolManager` (constructor `(owner, guardian, treasury, extension)`) serves every
  `IEvoPoolManager` selector at its address, and its non-payable `fallback()` delegatecalls the selectors it does not implement
  to `EvoPoolManagerExtension`, which holds the oracle-pool entry points and the oracle class. The CL state machine is the
  linked `ClPool` library. Both contracts must be at most 24,576 bytes, and their ordinary-slot layouts (ERC-6909) are identical.
  The deployment record lists all three with code hashes.
- Pool classes: `0` CL, `1` ORACLE.
- `unlock` refuses re-entry (`AlreadyUnlocked`); every operation except views, admin setters and ERC-6909 movements
  requires the unlocked state (`ManagerLocked`); `unlock` ends with `CurrencyNotSettled` unless every delta is zero.
- `settle()` with `msg.value > 0` is accepted only when the synced currency is `PAX` and `msg.value % 10¹² == 0`; the
  credit is the measured pointer balance increase (`InvalidNativeValue` otherwise). `msg.value` with any other synced
  currency is `NonzeroNativeValue`.
- `initialize` is open to anyone for CL keys; `initializeOraclePool` only for `oraclePoolCreator`, only for ORACLE keys.
- `removeOracleLiquidity` burns from `owner`; the caller is `owner` or an ERC-6909 operator of `owner` or holds an
  allowance for the share id. It is refused by nothing but its own arguments: no pause, halt or mode refuses it.
- `setPaused(true)` and `setPoolPaused(true)` may be sent by the guardian or the owner; unpausing only by the owner. A
  pause refuses swaps, adds, donations and pool creation; it never refuses removals or `take` of claims.
- `setOraclePoolHalted(true)` by the guardian or owner, `false` by the owner.
- `collectProtocolFees` pays the treasury only; callable by the treasury or the owner.
- ERC-6909 (`balanceOf`, `allowance`, `isOperator`, `transfer`, `transferFrom`, `approve`, `setOperator`,
  `supportsInterface`, events `Transfer`, `OperatorSet`, `Approval`) is v4-core's `ERC6909`/`ERC6909Claims`, unchanged.

## P3. Hooks

Normative declaration: the seam file `pools/src/interfaces/IHooks.sol` (pack path `spec/<pack>/seams/pools/src/interfaces/IHooks.sol`), byte for byte.

- Permission flags and their bit positions are v4-core's `Hooks.sol` (MIT) unchanged: before/after initialize,
  add, remove, swap, donate, and the four return-delta flags.
- Return-delta flags are honoured only for hooks with `isHookAllowed(hook) == true`; `initialize` of a pool whose hook
  carries one of them and is not allowed reverts `HookNotAllowListed(hook)`.
- Revoking a hook (`setHookAllowed(hook, false)` after it was allowed) suspends every pool bound to it: swap, add and
  donate revert `HookSuspended(hook)`; removals proceed without calling the hook.
- Removal callbacks are always called with the 300,000 gas cap in try/catch; a failure emits `HookCallIgnored` and its
  return delta is zero.
- A hook may not call back into the pool being operated on during its own callback (`ReentrantPool(id)`).
- `lpFeeOverride` applies only on dynamic-fee pools and only up to 100,000 pips (`LPFeeTooLarge`).

## P4. Oracle pools and the curve

Normative declaration: the seam file `pools/src/types/OracleTypes.sol` (pack path `spec/<pack>/seams/pools/src/types/OracleTypes.sol`), byte for byte.

Normative declaration: the seam file `pools/src/interfaces/IOracleCurve.sol` (pack path `spec/<pack>/seams/pools/src/interfaces/IOracleCurve.sol`), byte for byte.

Fixed semantics (the formulas are in the design member, section 2; integer steps are fixed by the reference model, P10):

- Mode codes: `0` NORMAL, `1` AGING, `2` FALLBACK, `3` HALTED.
- Reason codes: `0` none, `1` stale, `2` not fresh, `3` sources, `4` bounds, `5` mark, `6` jump pending, `7` EMA
  distance, `8` dispersion, `9` read failed, `10` guardian halt, `11` recovered.
- `OracleCapExceeded.which`: `0` per trade, `1` per block, `2` per window.
- `OracleParamOutOfBounds.field` is group·32 + position in `OraclePoolParams` (curve 0-8, fee 32-42, guard 64-77, cap
  96-99); config-level fields: 200 base decimals, 201 quote decimals, 202 markets, 203 curve.
- Mode caps factor: NORMAL 1, AGING 1/2, FALLBACK 1/4.
- `touch` re-anchors without trading; the manager calls it before liquidity operations and `previewOracleState` calls it
  read-only.
- The manager stores `result.state` exactly; the curve owns every state transition.

## P5. The oracle adapter and the network feed

Normative declaration: the seam file `pools/src/interfaces/IOracleAdapter.sol` (pack path `spec/<pack>/seams/pools/src/interfaces/IOracleAdapter.sol`), byte for byte.

- `OracleAdapterV1` (version 1) reads `0x1020` with `staticcall`: `getPrices(uint256[])` for several markets,
  `getPrice(uint256)` for one, decoding `IPriceFeed.Price` `(uint256 indexPrice, uint256 markPrice, uint64 timestampMs,
  int64 height, uint32 sources, bool fresh)`. A revert or a malformed answer gives `ok = false`. Stage-2 fields are zero
  and `newestSourceMs = timestampMs`.
- `OracleAdapterV2` (version 2, stage 2b) reads the v2 views below and fills every field.

The feed subset EvoSwap relies on (precompile `0x1020`, `precompiles/pricefeed/PriceFeed.sol` at monorepo `4e16b031`):

Normative declaration: the seam file `pools/src/interfaces/IPriceFeed.sol` (pack path `spec/<pack>/seams/pools/src/interfaces/IPriceFeed.sol`), byte for byte.

Stage 2b additions at `0x1020` (versioned by upgrade plan; added to `PriceFeed.sol` in the monorepo and to EvoSwap's copy):

Normative declaration: the seam file `pools/src/interfaces/IPriceFeedV2.sol` (pack path `spec/<pack>/seams/pools/src/interfaces/IPriceFeedV2.sol`), byte for byte.

- `getRound`/`getRounds` gas: 3,000 + 16 per input byte (the existing view table); at most 64 ids; refusals as the
  existing `LXP_PRICEFEED_*` codes.
- `PriceAggregated` is emitted from address `0x1020` in the synthetic receipt of kind 4, tag `pricefeed-aggregate`,
  hash `keccak256("pricefeed-aggregate" || height as 8 bytes big-endian)`, provisional index `MaxUint32 − 4`; one log per
  market whose `(indexPrice, timestampMs)` changed in the block, in market id order. Kinds 1-3 keep their indices.
- Fields written only from the plan height; below it `getRound` is not served (the precompile version is withheld).
- Stage 2a appends markets for USDC, USDT and USDL at the next free ids (18, 19, 20 at the 2026-12-05 count of 18);
  EvoSwap binds them through `EvoTokenRegistry`, never by symbol.

Stage 2d, the curve-maths precompile `0x101F` (`pmmmath`), pure, fixed gas (base 2,000 + 16 per input byte):

Normative declaration: the seam file `pools/src/interfaces/IPmmMath.sol` (pack path `spec/<pack>/seams/pools/src/interfaces/IPmmMath.sol`), byte for byte.

`quoteSwap` takes and returns the ABI encodings of `SwapInput` and `SwapResult`; every function equals the reference
model and `OracleCurveV1` bit for bit on the P10 vectors. Refusal strings start `LXP_PMMMATH_`.

## P6. Periphery

Normative declaration: the seam file `pools/src/interfaces/IEvoRouter.sol` (pack path `spec/<pack>/seams/pools/src/interfaces/IEvoRouter.sol`), byte for byte.

- `single` in liquidity params: `0` proportional, `1` currency0 only, `2` currency1 only. `swapAmount` is the excess
  swapped before the proportional add (computed by the engine's liquidity quote); the router checks `minShares`.
- PAX in: `msg.value == amountIn · 10¹²` (exact in) or `≥ maxAmountIn · 10¹²` with the remainder refunded in the same call
  (exact out); otherwise the pointer is pulled with `transferFrom`. PAX out is a pointer `transfer`.
- VAULT hop: `quote.owner == quote.recipient == address(this)` and `quote.quoteId == uint256(keccak256(abi.encode(msg.sender, salt)))`,
  else `VaultQuoteNotBound`. LAUNCHPAD hops are exact-in only (`ExactOutUnsupported` in exact-out routes): the router transfers
  the hop's input to `launchpadAdapter()` and calls `swapExactIn(pool, isBuy, tokenIn, tokenOut, amountIn, minOut, router)`;
  a zero adapter or any failure is `LaunchpadHopFailed(hop)`.
- External calls go only to `manager`, `vault`, `launchpadAdapter`, `positionManager` (migrate) and the tokens of the route.
- `ILaunchpadAdapter` (`pools/src/interfaces/ILaunchpadAdapter.sol`) calls the launchpad router surface
  `buy(pool, usdlIn, minOut, deadline)` / `sell(pool, tokenIn, minUsdlOut, deadline)` and quoter `quoteExactInput(pool,
  amountIn, isBuy)` at addresses fixed at construction (router surface `0x78FB06f525cD964388f2305A489035263E31C6e4` on chain
  125; the quoter surface address is read from the launchpad registry at deployment and recorded).

Normative declaration: the seam file `pools/src/interfaces/IEvoQuoter.sol` (pack path `spec/<pack>/seams/pools/src/interfaces/IEvoQuoter.sol`), byte for byte.

Normative declaration: the seam file `pools/src/interfaces/IPositionManager.sol` (pack path `spec/<pack>/seams/pools/src/interfaces/IPositionManager.sol`), byte for byte.

The token is ERC-721, name "EvoSwap Positions", symbol "EVO-POS"; the position salt in the manager is `bytes32(tokenId)`.

Normative declaration: the seam file `pools/src/interfaces/IEvoTokenRegistry.sol` (pack path `spec/<pack>/seams/pools/src/interfaces/IEvoTokenRegistry.sol`), byte for byte.

- `TokenRefused.reason`: `1` bank face of SID (`0x7168…00E6`), `2` decimals mismatch with `decimals()`, `3` market
  unknown to the feed, `4` par and market both set, `5` not a contract.
- Launch entries: PAX `0x7D4B…fBe6` VERIFIED market 11; SID `0x21f7b20a555199fa73A238B1a91FD0f549068fEe` VERIFIED market
  12; USDL `0x85FcD13735F4309833A503EE804ea32395851479`, USDC `0x4b29871681c95DFB2c7824BC4b0326B80217bCe8`, USDT
  `0xe76f24bcF307290e4e09Ee45021CeC998c3749ce` VERIFIED par (markets from stage 2a); all 6 decimals; permit on SID and USDC.

## P7. Errors of the manager

Normative declaration: the seam file `pools/src/interfaces/IEvoPoolManagerErrors.sol` (pack path `spec/<pack>/seams/pools/src/interfaces/IEvoPoolManagerErrors.sol`), byte for byte.

`OraclePoolOperationRefused.operation`: `0` modifyLiquidity, `1` donate, `2` CL initialize on an ORACLE key. Errors of
the reused libraries (`TickMath`, `SqrtPriceMath`, `SafeCast`, `CustomRevert` wrappers) keep their own names. Curve
errors (P4) bubble up unchanged.

## P8. Engine API additions (`/v2`)

Same conventions as `/v1`: JSON bodies of at most 16,384 bytes decoded with unknown fields refused, camelCase keys,
EIP-55 addresses, amounts as decimal strings in base units, the error envelope `{"error":{"code","message","retryAfterMs?"}}`,
the same CORS origins and rate limits. Every route is in `engine/src/api/routes.kvx`.

| Route | Request | Response |
|---|---|---|
| `GET /v2/tokens` | — | `{"tokens":[{"address","symbol","decimals","tier":"verified"\|"listed"\|"unverified","market":11\|null,"par":bool,"permit":bool,"pools":n}]}` |
| `GET /v2/pools?token=&class=oracle\|cl&cursor=&limit=` | query | `{"pools":[PoolSummary],"next":cursor\|null}`, at most 100 per page |
| `GET /v2/pools/{id}` | path (0x-prefixed 32-byte id) | `PoolDetail` |
| `GET /v2/pools/{id}/history?range=1H\|1D\|1W\|1M\|ALL` | path, query | `{"points":[[t,price,tvlUsd]],"source":"pools"}` |
| `POST /v2/routes` | `{"tokenIn","tokenOut","kind":"EXACT_IN"\|"EXACT_OUT","amount","slippageBps"?,"payer"?,"recipient"?,"maxHops"?,"sources"?:["pools","vault","launchpad"],"includeOpenHooks"?:bool}` | `Route` |
| `POST /v2/liquidity/quote` | `{"poolId","action":"add"\|"remove","amount0"?,"amount1"?,"shares"?,"single"?:"none"\|"currency0"\|"currency1","slippageBps"?,"owner"}` | `{"poolId","shares","amount0","amount1","minShares"\|"amount0Min","amount1Min","swapAmount","tx":Tx,"allowances":[Allowance]}` |
| `GET /v2/positions/{owner}` | path | `{"oracle":[{"poolId","shares","amount0","amount1","valueUsd"}],"cl":[{"tokenId","poolId","tickLower","tickUpper","liquidity","owed0","owed1","inRange"}]}` |

- `PoolSummary`: `{"id","class":"oracle"|"cl","currency0","currency1","fee":pips|"dynamic","tickSpacing","hooks","hookStatus":"none"|"allow-listed"|"open"|"suspended","price","oraclePrice"|null,"mode":"normal"|"aging"|"fallback"|"halted"|null,"feePips","tvlUsd","volume24hUsd","fees24hUsd","protocolShareBps"}`. `price` is currency1 per currency0 as a decimal string in whole units.
- `PoolDetail` = `PoolSummary` plus `{"reserves":[r0,r1],"oracle":{"baseMarket","quoteMarket","ageMs","kEff","qTilde","sigmaPerSqrtSecond","capsUsed":{"block","window"},"roundTimestampMs","reason"}|null,"cl":{"sqrtPriceX96","tick","liquidity","ticks":[[tick,liquidityNet]]}|null,"swaps":[recent, at most 20]}`.
- `Route`: `{"routeId","kind","amountIn","amountOut","minAmountOut"|"maxAmountIn","priceImpactBps","feeUsd","hops":[{"kind":"pool"|"vault"|"launchpad","poolId"?,"tokenIn","tokenOut","amountIn","amountOut","feePips","mode"?}],"tx":Tx|null,"allowance":Allowance|null,"expiry","block"}`. `tx` and `allowance` are present only when `payer` is given; a VAULT hop is offered only then (its quote is bound to the payer).
- `Tx`: `{"to","data","value","gasLimit"}` with `to` = the router (or the manager's ERC-6909 `setOperator` for share approvals). `Allowance`: `{"token","spender","required","current","permitSupported"}`.
- New codes, returned only on `/v2`: `NO_ROUTE` (404), `POOL_NOT_FOUND` (404), `ROUTE_EXPIRED` (410), `ORACLE_UNAVAILABLE` (503). `/v2` also uses `INVALID_REQUEST`, `UNSUPPORTED_PAIR`, `LIMIT_EXCEEDED`, `SLIPPAGE_EXCEEDED`, `RATE_LIMITED`, `INTERNAL`, `UNAVAILABLE`. The route API refuses a quote above 100,000 USD of input value with `LIMIT_EXCEEDED`.
- `/v1` is unchanged in every byte of its requests, responses and codes.

## P9. Network reads (stage 2e)

Node JSON-RPC, namespace `px` (registered in `rpc/server.go`), read-only:

| Method | Params | Result |
|---|---|---|
| `px_getOracleRound` | `marketId` | `{"marketId","indexPrice","markPrice","timestampMs","newestSourceMs","height","sources","reportingPowerBps","dispersionBps","roundSeq","fresh","ageMs"}` (`ageMs` against the head block time in ms; stage-2b fields 0 before the plan) |
| `px_getOracleRounds` | `[marketId]` (≤ 64) | array of the above |
| `px_getPools` | `{"cursor"?,"limit"?}` | pools read from the configured manager (`[pools] manager` in the node's RPC configuration): `{"pools":[{"id","class","currency0","currency1","fee","tickSpacing","hooks","reserves"\|"liquidity","sqrtPriceX96"\|"anchorWad","mode"}],"next"}` |
| | | Pools are enumerated from the manager's own `Initialize` and `OraclePoolInitialized` logs (the node's log index, from `[pools] startBlock`), because the manager has no enumeration view; the key comes from the log, and state from `poolClass`, `getSlot0`, `getLiquidity`, `previewOracleState` and `extsload` (ruling R11). |
| `px_getPool` | `poolId` | one entry as above plus the oracle pool state |
| `px_quotePool` | `{"poolId","zeroForOne","exactIn","amount"}` | `{"amountIn","amountOut","feePips","marginalAfterWad"}` computed by a read-only call of the configured quoter at the head: one `IEvoRouter.Hop{kind: POOL, key, zeroForOne, tokenIn, tokenOut, data: ""}` (key from the logs) passed to `IEvoQuoter.quoteExactIn` or `quoteExactOut`, whose answer is the `QuoteResult` revert data (ruling R11) |

Explorer (Paxscan, `services/explorer`), API v2 under `/api/v2/paxeer-x/`:

| Route | Result |
|---|---|
| `pools` | paged pool list from indexed `Initialize`/`OraclePoolInitialized` and current state |
| `pools/{id}` | pool detail |
| `pools/{id}/swaps` | `Swap` and `OracleSwap` events, newest first, keyset paging |
| `pools/{id}/liquidity` | `ModifyLiquidity` and `OracleLiquidity` events |
| `feed/markets/{id}/rounds` | aggregates from `PriceAggregated` logs (stage 2b), newest first |

## P10. Reference vectors and hand-offs

- Generator `tests/evoswap/pools/reference/gen_vectors.py` (Python 3.12 standard library), pinned seeds below.
- Files in `tests/evoswap/vectors/pools/`, one per kind: `pmm-integrate.json`, `pmm-solve-trade.json`,
  `pmm-solve-target.json`, `oracle-swap.json`, `oracle-liquidity.json`, `oracle-scenarios.json`, `cl-tickmath.json`,
  `cl-sqrtprice.json`, `cl-swapstep.json`, `cl-swap.json`, `feed-replay.json`.
- Schema: `{"schema":"evoswap-pools-vectors/1","kind":"<file stem>","generator":"tests/evoswap/pools/reference/gen_vectors.py","seed":"0x…","count":n,"cases":[{"id":n,"in":{…},"out":{…}}]}`; a refusal is `"out":{"revert":"<ErrorName>"}`; every integer is a decimal string; struct fields use the P4 field names.
- Seeds: `0x45564f2d504d4d31` (pmm), `0x45564f2d4f524331` (oracle), `0x45564f2d434c3031` (cl). Committed counts: 2,000
  per pmm primitive and per CL primitive, 2,000 oracle swaps, 500 liquidity cases, 500 multi-step scenarios. `--deep`
  writes ten-fold corpora from the same seeds into `pools/cache/vectors-deep/` (ignored); suites read `POOLS_VECTOR_DIR`
  when set. `feed-replay.json` (oracle seed) replays the measured feed cadence for fork-lite tests.
- Hand-off H1: the files above, from the landed revision of `goal-2-evoswap` task `g0.ref-oracle`, are placed byte for
  byte under `/workspace/handoff/evoswap/vectors/` in the sandbox of `goal-2-network` task `n1.pmmmath`, which copies the
  `pmm-*` and `oracle-swap` files into `precompiles/pmmmath/testdata/`.
- Per-kind fields (camelCase, integers as decimal strings) are listed in the design member `seams.md` section 5; suites
  read `POOLS_VECTOR_DIR` when set and skip with a printed reason when a vector file is absent (it lands with `g0.ref-oracle`
  or `g0.ref-cl`).
- Hand-off H2: `tests/evoswap/rehearsal/out/` (compiled bytecode, the first-of-kind transaction script and expected
  results) from the landed revision of `goal-2-evoswap` task `g3.localnet-e2e` is placed under
  `/workspace/handoff/evoswap/rehearsal/` for `goal-2-network` task `n3.qualification`, which copies it into
  `tools/pools-rehearsal/fixtures/`.

## P11. What stays compatible

- EvoVault `0x446D90Bd37B2A9F5208e563D198263dA72B8d9B7`: code, EIP-712 domain ("EvoSwap", "1", 125, vault), `Order` and
  `Quote` type strings, `Settled` event and topic `0x0b4b911e…10c5`, every function and selector.
- Engine `/v1`: the nine public routes, request and response shapes, the closed enums `kind` and `quoting`, the 18 error
  codes, the indicative `rate` rule, the order lifecycle and stream, `/ops/v1` and metrics.
- SDK v1 exports and behaviour (vault caller-supplied, `tx.to` checked against it); MCP v1 tools and the signing guard
  for `Order` typed data and permits; protention's pinned selectors and topic.
- Paxscan feed markets 11 and 12 as the independent valuation for the SDK portfolio and MCP ceilings.
- New pool surfaces are additive; nothing removes or renames a v1 field.

## P12. Version rules

- This member is version 1.1.0. `scripts/check-pools-contract.py` (EvoSwap) and `tools/pools-contract/check.py`
  (monorepo) fail when the interfaces they own disagree with this member's declarations or when the version string in
  `pools/src/interfaces/PoolsContractVersion.sol` (`string constant POOLS_CONTRACT_VERSION = "1.1.0";`) or
  `precompiles/pmmmath/version.go` (`const ContractVersion = "1.1.0"`) differs.
- A field added to a `/v2` response is a minor version; anything else is a major version.
