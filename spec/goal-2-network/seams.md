# Goal 2 shared seams and declared interfaces (parallel execution)

Design member of both goal-2 packs (identical bytes in `spec/goal-2-evoswap/seams.md` and `spec/goal-2-network/seams.md`).
Every task is dispatched at once against the current trunk; the tasks it builds on may not have landed. Build against the
contract member, the design member and this section; stub only inside your own writes; report every stub and assumed
interface in your final message.

## 0. Rules

1. **Seam files.** `spec/<pack>/seams/` mirrors repository paths. A task whose writes list a seam path creates that file
   byte for byte from the seam when it is absent on its base, and never changes it (identical additions merge cleanly; a
   changed seam is a merge conflict). A seam that cannot work is reported, not edited; the arbiter amends the pack.
2. **Exact edits.** Section 3.2 lists the exact edits some tasks make to existing files. Apply them exactly; the same
   edit made by two tasks merges cleanly.
3. **No shared lists.** Module lists are generated (engine `build.rs`), routes are declared in per-module fragments
   (`engine/src/api/routes.d/`), code units in per-task inventory fragments (`tests/evoswap/inventory.d/`,
   `web/test-inventory.d/`), pages are found by glob, specimens and phone scenarios by directory. No task edits another
   task's list entry.
4. **Lockfiles** are never in task writes; the run regenerates `pnpm-lock.yaml`. The one exception is the Rust lockfile
   `services/platform/Cargo.lock` (monorepo), written only by task `n0.feed-sidecar`.
5. **Root test gate.** `scripts/check-tests.py` runs only in `g0.gate` and the closing gate `g4.release-gate`; every other
   task writes its own inventory fragment (section 6) and does not run it.
6. **Vectors.** Suites read `tests/evoswap/vectors/pools/` (or `POOLS_VECTOR_DIR`) and skip with a printed reason while a
   vector file is absent; they run when `g0.ref-oracle` / `g0.ref-cl` have landed (wave gates re-run them).
7. **Terminal tasks** (section 8) wait for their producers; everything else starts at once.
8. Nothing in any task deploys, broadcasts, sends a transaction, touches a node or moves funds.
9. **Precedence.** The contract member, then this member and its seam files, then `design.md`. Module split, file layout,
   task ownership and the terminal tasks are as stated here wherever `design.md` reads otherwise.

## 1. Pools (Solidity): `pools/` Foundry project

### 1.1 Seam files

Every pools task lists, and creates when absent, all of these (they compile together; checked with forge 1.8.1, solc
0.8.27, via-IR and the dev profile):

- `pools/foundry.toml`, `pools/.gitignore`;
- vendored verbatim: `pools/src/vendor/v4-core/**` (Uniswap v4-core `v4.0.0`, commit
  `e50237c43811bd9b526eff40f26772152a42daba`: libraries BitMath, CustomRevert, FixedPoint128, FixedPoint96, FullMath, Hooks,
  LPFeeLibrary, LiquidityMath, ParseBytes, SafeCast, SqrtPriceMath, SwapMath, TickBitmap, TickMath, UnsafeMath; types
  BalanceDelta, BeforeSwapDelta, Currency, PoolId, PoolKey, Slot0; interfaces IHooks, IPoolManager, IProtocolFees, IExtsload,
  IExttload, external/IERC20Minimal, external/IERC6909Claims, callback/IUnlockCallback; ERC6909, ERC6909Claims, Extsload,
  Exttload) and `pools/src/vendor/solady/{utils/FixedPointMathLib.sol,tokens/ERC721.sol}` (Solady `v0.1.9`, commit
  `1eb89b9af0a09468c6ccff51ce8ed5eb520b4fb5`). All MIT; none of v4-core's BUSL files is vendored. `forge fmt` ignores
  `src/vendor/**`;
- ours: `pools/src/types/{OracleTypes,ClTypes}.sol`, `pools/src/interfaces/*.sol` (15 files),
  `pools/src/manager/ManagerBase.sol`;
- test doubles: `pools/test/shared/{PoolsTest,TestLocker,MockERC20,MockERC20Permit,MockFeeOnTransfer,MockRebasing,MockPriceFeed,MockPaxPointer}.sol`.

`pools/src/EvoPoolManager.sol` (the composition `ManagerCore, ClEntry, HookEntry`, constructor
`(owner, guardian, treasury, extension)`) and `pools/src/EvoPoolManagerExtension.sol` (`ManagerAdmin, OracleEntry` with stubs)
are seams written only by `g1.assemble` (ruling R8, section 1.2); no other task creates them (they compile only when the
modules exist).

Remappings: `v4-core/` → `src/vendor/v4-core/`, `solady/` → `src/vendor/solady/`, `forge-std/` → `../contracts/lib/forge-std/src/`,
`evovault/` → `../contracts/src/` (the router's vault-leg tests deploy the real EvoVault). Profiles: `default` (fuzz 256,
invariants 32×32), `gate` (fuzz 2,000, invariants 64×64) for task gates, `deep` (10,000; 256×128) for integration and the
closing gate, `release` (50,000; 1,000×128) outside task gates, `dev` for local loops. Fuzz seed `0x45564f32` in every
profile.

### 1.2 The manager is modules over `ManagerBase`, deployed as a manager, an extension and a linked library (ruling R8)

`ManagerBase` (abstract) holds every constant, all state (three namespaced structs) and one unimplemented virtual function
per seam; each function is implemented by exactly one module. The single contract did not fit EIP-170 (43,694 bytes
assembled), so the deployment is three immutable pieces that share one storage, measured at 17,546 and 20,199 bytes:

- `EvoPoolManager` (seam composition, `g1.assemble`) = `ManagerCore, ClEntry, HookEntry`; constructor
  `(owner, guardian, treasury, extension)`. Its `fallback()` (non-payable) delegatecalls every selector it does not implement
  to `extension`, so every `IEvoPoolManager` selector is served at the manager address.
- `EvoPoolManagerExtension` (seam composition, `g1.assemble`) = `ManagerAdmin, OracleEntry`, with reverting stubs for the CL and
  hook functions. It holds the oracle-pool entry points and the oracle class, and runs only by delegatecall from the manager.
- `ClPool` (`g0.cl-pool`): `initialize`, `modifyLiquidity`, `swap` and `donate` are `external` library functions, linked at
  deployment (forge links them in tests and scripts).

| Module (file, task) | Implements |
|---|---|
| `pools/src/manager/ManagerLedger.sol`, `g0.manager-core` | `abstract contract ManagerLedger is ManagerBase, ERC6909Claims`: `_accountDelta`, `_mintShares`, `_burnShares`, the modifiers (`onChain`, `unlocked`, `onlyOwner`), the internal helpers, and `T_ORACLE_DELEGATE = keccak256("evoswap.pools.oracle-delegate") - 1` |
| `pools/src/manager/ManagerCore.sol`, `g0.manager-core` | `is ManagerLedger, Extsload, Exttload`: unlock, initialize (CL), swap, modifyLiquidity, donate, sync, settle, settleFor, take, clear, mint, burn, the ERC-6909 overrides, roles and fee admin, pause, hook allow-list, protocol-fee collection, the non-oracle views, extsload, exttload, the fallback, and the manager side of the oracle class: `_swapOracle` sets `T_ORACLE_DELEGATE`, delegatecalls `swapOracleDelegated(key, params)` on the extension, clears the flag and bubbles a revert; the other oracle functions revert (unreachable) |
| `pools/src/manager/ManagerAdmin.sol`, `g0.manager-core` | `is ManagerLedger`: initializeOraclePool, addOracleLiquidity, removeOracleLiquidity, setOraclePoolParams, setOraclePoolHalted, getOraclePool, previewOracleState (these setters do not emit; `OracleEntry` emits) |
| `pools/src/manager/ClEntry.sol` (+ `pools/src/libraries/ClPool.sol`, `ClPosition.sol`, `ClTick.sol`), `g0.cl-pool` | `_initializeCl`, `_swapCl`, `_modifyLiquidityCl`, `_donateCl`, `_slot0Of`, `_liquidityOf` |
| `pools/src/manager/HookEntry.sol`, `g0.hooks` | `_validateHookOnInitialize` and the nine hook functions |
| `pools/src/manager/OracleEntry.sol`, `g0.oracle-entry` | `_initializeOracle`, `_swapOracle`, `_addOracleLiquidity`, `_removeOracleLiquidity`, `_setOracleParams`, `_setOracleHalted`, `_previewOracle` (it runs inside the extension) |

Rules: both contracts inherit `ERC6909Claims` only through `ManagerLedger`, so their plain storage layouts are identical
(`isOperator`, `balanceOf`, `allowance` at slots 0-2; everything else is namespaced). `scripts/check-pools-storage.py`
(`g1.assemble`) compares `forge inspect <C> storageLayout` for the two. The extension's `swapOracleDelegated` refuses unless
`T_ORACLE_DELEGATE` is set and it runs by delegatecall (`address(this) != SELF`). `scripts/check-pools-sizes.py` applies to both
contracts. Reference sources for the split, made from the landed modules, are pack members under
`spec/goal-2-evoswap/reference/r8/pools/`. They are starting points for the owning tasks, not seams.

Each module is `abstract contract <Module> is ManagerBase` (ManagerCore and ManagerAdmin through `ManagerLedger`) and marks
its implementations `override`. Each module task tests through its own harness in its own test directory,
`contract <Module>Harness is <Module>` (ManagerCore's harness: `is ManagerCore` with constructor arguments and a harness
extension), implementing the other modules' functions trivially (hooks: no hook, pass-through returns; CL and oracle class
functions: `revert("not in this harness")`; `_accountDelta`: record into a public mapping) and exposing internals as needed.

### 1.3 Call sequences fixed for every module

ManagerCore's external functions, in this order (a module never repeats a check ManagerCore makes):

- `unlock(data)`: chain id 125 else `WrongChain`; `AlreadyUnlocked` if `T_UNLOCKED` is set; set it; `unlockCallback(data)` on
  the caller; `CurrencyNotSettled` unless `T_NONZERO_DELTA_COUNT` is 0; clear; return the callback's result.
- `initialize(key, sqrtPriceX96)` (no unlock needed): chain; `currency0 < currency1` else `CurrenciesOutOfOrder`; neither is
  `address(0)` else `CurrencyNotAllowed(0)`; `tickSpacing == 0` → `OraclePoolOperationRefused(2)`; `ManagerPaused`;
  `PoolAlreadyInitialized`; `_validateHookOnInitialize(key)`; class CL and the CL default protocol share stored;
  `_beforeInitializeHook`; `tick = _initializeCl(key, sqrtPriceX96)` (ClEntry checks the fee tier rules and sets slot0);
  `_afterInitializeHook`; emit `Initialize`.
- `initializeOraclePool(key, config)`: chain; `OraclePoolCreatorOnly` unless the caller is the creator; key: `tickSpacing ==
  0`, `hooks == 0`, `fee & 0xC00000 == 0x800000` else `OraclePoolKeyInvalid`; currency order and non-zero; `ManagerPaused`;
  `PoolAlreadyInitialized`; `OracleAdapterUnset` when no adapter; class ORACLE and the oracle default share stored;
  `_initializeOracle(key, config)`; return the id.
- `swap`: chain; unlocked else `ManagerLocked`; `PoolNotInitialized`; `_checkPoolActive(id)`; `SwapAmountZero`; set the pool
  lock (`T_POOL_LOCK_SEED` keyed by id; `ReentrantPool(id)` if set); CL → `_swapCl(key, params, hookData)`, ORACLE →
  `_swapOracle(key, params)`; clear the lock; return. The class function accounts every delta and emits its event.
- `modifyLiquidity`: chain; unlocked; ORACLE → `OraclePoolOperationRefused(0)`; `_checkPoolActive` only when `liquidityDelta
  > 0`; pool lock; `_modifyLiquidityCl`.
- `donate`: chain; unlocked; ORACLE → refused(1); `_checkPoolActive`; pool lock; `_donateCl`.
- `addOracleLiquidity`: chain; unlocked; class ORACLE else `OraclePoolKeyInvalid`; `_checkPoolActive`; pool lock;
  `_addOracleLiquidity` (OracleEntry checks `minShares`, mints shares and dead shares, accounts the caller's deltas).
- `removeOracleLiquidity`: chain; unlocked; ORACLE; the caller is `owner`, an ERC-6909 operator of `owner`, or holds an
  allowance for the share id ≥ `shares` (spent unless max) else `NotShareOwner`; no pause or mode check; pool lock;
  `_removeOracleLiquidity` (burns from `owner`, pays the caller's deltas, checks minimums).
- `sync`/`settle`/`settleFor`/`take`/`clear`: v4 semantics over `T_SYNC_CURRENCY`/`T_SYNC_RESERVES`; `settle` takes
  `msg.value` only when the synced currency is the PAX pointer and `msg.value % 1e12 == 0` (credit = measured pointer
  balance change), else `NonzeroNativeValue` / `InvalidNativeValue`. `mint`/`burn` accept only currency-claim ids (< 2¹⁶⁰).
- Admin and views as the contract member (P2) states; `collectProtocolFees(currency, 0)` collects everything accrued.

Accounting: deltas use v4 signs (positive = owed to the account). A class function accounts the trader's deltas to
`msg.sender` with `_accountPoolBalanceDelta` and a hook's deltas to the hook address, and adds protocol fees with
`_accrueProtocolFee` (those amounts are never in pool reserves or fee growth).

### 1.4 OracleEntry ↔ adapter ↔ curve

- Rounds: `IOracleAdapter(core.oracleAdapter).marketRounds([base, quote])` (a `PAR_MARKET` side is not read), cached per
  market in transient storage seeded by `T_ROUND_CACHE_SEED` for the rest of the transaction.
- `_swapOracle`: `baseIn = params.zeroForOne == config.baseIsCurrency0`; `exactIn = amountSpecified < 0`;
  `amount = |amountSpecified|`; `priceLimitWad = 0` when `sqrtPriceLimitX96 == 0`, else
  `p10 = mulDiv(mulDiv(sqrtP, sqrtP, 2^96), 1e18, 2^96)` and `priceLimitWad = baseIsCurrency0 ? p10 : mulDiv(1e18, 1e18, p10)`;
  `protocolShareBps = _protocolShareOf(id)`; `nowMs = (block.timestamp + 1) * 1000`; `blockNumber`, `blockTimestamp`.
  `IOracleCurve(config.curve).quoteSwap(input)` (its errors bubble up); store `result.state`; the caller's delta is
  `-amountIn` in the input currency and `+amountOut` in the output currency; `_accrueProtocolFee(input, protocolFee)`; emit
  `OracleSwap` (amounts as the caller's delta, `roundTimestampMs` = the newer accepted timestamp) and `OracleModeChanged`
  when `modeBefore != modeAfter`.
- `_addOracleLiquidity` / `_removeOracleLiquidity`: the curve's `addLiquidity` / `removeLiquidity` with the same inputs
  mapped to base and quote; event `OracleLiquidity` with signed shares and the caller's deltas.
- `_initializeOracle`: `validateConfig(config)` on the curve; store config and a zero state; emit `OraclePoolInitialized`
  with `series = fee & 0x3FFFFF`.
- `_setOracleHalted(true)` sets mode HALTED (reason 10); `false` sets FALLBACK (reason 11) and the curve recovers by its rules.

### 1.5 Router, quoter, position manager, launchpad adapter

They call the manager through `IEvoPoolManager` only. Until `g1.assemble` lands, each tests against a manager double in its
own test directory (unlock, deltas, settle and take semantics of section 1.3, with programmable swap results);
`g2.integration` re-runs their flows against the assembled manager. The router reaches the launchpad only through
`ILaunchpadAdapter`; the adapter is its own contract (`pools/src/periphery/LaunchpadAdapter.sol`, task
`g0.launchpad-adapter`).

### 1.6 Normative integer maths of the curve primitives

Every implementation (the Python reference, `PmmMath.sol`, the engine's Rust port, the Go precompile) computes exactly this.
`WAD = 10^18`. `mulDivDown(a, b, d) = floor(a·b/d)`, `mulDivUp = ceil` (512-bit product; revert when `d == 0` or the result
does not fit 256 bits). Every other intermediate is checked 256-bit arithmetic (overflow reverts `OracleMathOverflow` in
Solidity, the same error name in the vectors). `sqrtDown(x) = floor(√x)`, `sqrtUp(x) = sqrtDown(x) + (sqrtDown(x)² < x)`.
Reserves, references and amounts entering the primitives are below 2¹¹² (larger values revert `OracleMathOverflow`).

```
integrate(v0, v1, v2, pi, k, up):            # requires v0 >= v1 >= v2 > 0, k <= WAD
    r = mulDivUp if up else mulDivDown
    fair = r(pi, v1 - v2, WAD)
    if k == 0: return fair
    ratio = r(r(v0, v0, v1), WAD, v2)        # WAD * v0^2 / (v1 * v2)
    return r(fair, (WAD - k) + r(k, ratio, WAD), WAD)

solveTarget(v, s, pi, k):                    # the reference on the deficient side, rounded up
    if s == 0: return v
    if k == 0: return v + mulDivUp(s, WAD, pi)
    q = mulDivUp(mulDivUp(s, WAD, pi), WAD, v)          # WAD * s / (pi * v)
    root = sqrtUp(WAD * WAD + 4 * k * q)                # WAD * sqrt(1 + 4kq)
    return mulDivUp(v, WAD + mulDivUp(root - WAD, WAD, 2 * k), WAD)

solveTrade(v0, v1, delta, pi, k):            # the short side after `delta` of the other side is paid in; rounded up
    if delta == 0: return v1
    d = mulDivDown(delta, WAD, pi)
    if k == 0: return v1 - min(d, v1 - 1)
    if k == WAD: return max(1, min(v1, mulDivUp(v0, v0, mulDivDown(v0, v0, v1) + d)))
    a = mulDivUp(k, mulDivUp(v0, v0, v1), WAD)          # k v0^2 / v1
    t = mulDivDown(WAD - k, v1, WAD)                    # (1 - k) v1
    fourAC = mulDivUp(4 * mulDivUp(WAD - k, k, WAD), v0 * v0, WAD)
    if a + d >= t:                                      # b >= 0: v2 = 2 k v0^2 / (b + sqrt(b^2 + 4ac))
        b = a + d - t
        v2 = mulDivUp(2 * mulDivUp(k, v0 * v0, WAD), 1, b + sqrtDown(b * b + fourAC))
    else:                                               # b < 0: v2 = (|b| + sqrt(b^2 + 4ac)) / (2 (1 - k))
        b = t - a - d
        v2 = mulDivUp(b + sqrtUp(b * b + fourAC), WAD, 2 * (WAD - k))
    return max(1, min(v1, v2))
```

Acceptance against the exact rational curve (rulings R9, R9b): these formulas are normative as written, and no implementation
adds a correction step. The bound is one-sided. Against the pool (more output, less input, a lower retained reserve, a lower
reference), a primitive's result may deviate from the exact rational value by at most `2 + x / 10^17` units, where `x` is the
largest reserve argument. Deviations in the pool's favour are whatever the formulas give, and all implementations reproduce
them exactly through the vectors. With the fee floor applied, a composite swap never pays out more than the fee-free exact curve.

The composite swap (`quoteSwap`) runs these steps in this order, each with the formula of the design member section 2:
(1) refuse `amount == 0` (`OracleAmountZero`) and HALTED (`OracleHalted`); (2) evaluate the round: `p =
mulDivDown(P_base, 10^dQuote · WAD, P_quote · 10^dBase)`, `age = max(0, nowMs − older accepted timestamp)`, checks V1-V7,
mode transition and counters, σ̂² update on a newly accepted round (`r = mulDivDown(|p − p_last|, WAD, p_last)`,
`dt = max(250, Δt_ms)`, `σ̂² = mulDivDown(WAD − α, σ̂², WAD) + mulDivDown(α, mulDivDown(r, r, WAD) · 1000 / dt, WAD)`, clamped
to `[mulDivDown(σfloor, σfloor, WAD), mulDivDown(σcap, σcap, WAD)]`); (3) inventory and anchor (`V = mulDivDown(B, p, WAD) +
Q`, `q̃ = (mulDivDown(B, p, WAD)·WAD − w*·V) / V` signed, truncated toward zero, `m = p · (WAD − γ·q̃/WAD) / WAD` rounded down),
depth (`k_eff = k` when `age ≤ a0`, else `min(WAD, ceil(mulDivUp(k, age, a0) / 5e16) · 5e16)`; `WAD` in FALLBACK) and memory
(`ρ = expWad(−Δt_ms · WAD / τ_ms)` with Solady's `expWad`; `S' = mulDivDown(ρ, S, WAD)`; references re-solved with
`solveTarget`); (4) the fee (`σ = sqrtDown(σ̂² · WAD)`, `tSqrt = sqrtDown((age + ℓ) · 10^33)`, term in WAD
`mulDivUp(mulDivUp(z, σ, WAD), tSqrt, WAD)`, pips = term / 10^12 rounded up, plus `cStaticPips` (stage 2b: the dispersion),
plus `f_inv` computed from a first pass without it, then clamped); (5) amounts with the primitives, split at the balance
point, after one normalisation (ruling R7): when `B ≥ refB` and `Q ≥ refQ` (both reserves at or above their references, which
fee accrual and rounding can produce), both references are set to their reserves and stored, so `solveTrade` is only ever
called with `v0 ≥ v1` and the excess stays with the LPs; (6) caps (`value` = gross input in quote units), band and inventory bound; (7) fee split (`protocolFee =
fee · share / 10^4` down), LP part added to the input reserve and to the same side's reference whichever side that is
(ruling R10: fees never change a deficit or surplus, so a later trade crossing the balance point cannot take them), EMA
(`EMA += (P − EMA) · (WAD − expWad(−Δt · WAD / τ_ema)) / WAD`), cap counters, toxic window; (8) the result. The reference model
in `tests/evoswap/pools/reference/` is the arbiter of any detail this list leaves open; implementations follow it on the
vectors.

## 2. Reference model API and vector fields (`tests/evoswap/pools/reference/`, Python 3.12 standard library)

| Module | Functions (ints everywhere; dicts keyed by the contract's camelCase field names) |
|---|---|
| `fixed.py` | `WAD`; `mul_div_down(a, b, d)`, `mul_div_up(a, b, d)`, `sqrt_down(x)`, `sqrt_up(x)`, `exp_wad(x)` (Solady-exact); `check256(x)` raises `MathOverflow` |
| `pmm.py` | `integrate(v0, v1, v2, pi_wad, k_wad, up)`, `solve_trade(v0, v1, delta, pi_wad, k_wad)`, `solve_target(v, surplus, pi_wad, k_wad)`, `marginal_price(state, k_wad)` |
| `oracle_pool.py` | `validate_config(config)` (raises `ParamOutOfBounds(field)`), `touch(liquidity_input) -> (state, mode, reason)`, `quote_swap(swap_input) -> swap_result`, `add_liquidity(liquidity_input) -> liquidity_result`, `remove_liquidity(liquidity_input) -> liquidity_result`; errors raise `CurveError(name, args)` with the Solidity error names |
| `ideal.py` | the same with `fractions.Fraction` |
| `cl.py` | `get_sqrt_price_at_tick(tick)`, `get_tick_at_sqrt_price(p)`, `get_amount0_delta(pa, pb, liq, up)`, `get_amount1_delta(...)`, `get_next_sqrt_price_from_input(p, liq, amount, zero_for_one)`, `get_next_sqrt_price_from_output(...)`, `compute_swap_step(p, target, liq, remaining, fee_pips)`, `swap(pool, params, protocol_share_bps)` |

Vector files (`{"schema":"evoswap-pools-vectors/1","kind","generator","seed","count","cases":[{"id","in","out"}]}`):

| File | `in` | `out` |
|---|---|---|
| `pmm-integrate.json` | `v0, v1, v2, piWad, kWad, roundUp` | `amount` |
| `pmm-solve-trade.json` | `v0, v1, delta, piWad, kWad` | `v2` |
| `pmm-solve-target.json` | `v, surplus, piWad, kWad` | `v0` |
| `oracle-swap.json` | a `SwapInput` | a `SwapResult` or `{"revert": name}` |
| `oracle-liquidity.json` | `{"op": "add"\|"remove"\|"touch", "input": LiquidityInput}` | a `LiquidityResult`, `{state, mode, reason}` or `{"revert": name}` |
| `oracle-scenarios.json` | `{"config", "state", "steps": [{"op", ...inputs}]}` | `{"results": [...]}` |
| `feed-replay.json` | `{"rounds": [{"tMs", "indexPrice", "markPrice", "sources", "fresh"}]}` | `{}` |
| `cl-tickmath.json` | `{"tick"}` or `{"sqrtPriceX96"}` | `{"sqrtPriceX96"}` or `{"tick"}` |
| `cl-sqrtprice.json` | `{"fn", "args": [...]}` | `{"result"}` or revert |
| `cl-swapstep.json` | `sqrtPriceCurrentX96, sqrtPriceTargetX96, liquidity, amountRemaining, feePips` | `sqrtPriceNextX96, amountIn, amountOut, feeAmount` |
| `cl-swap.json` | `{"pool": {sqrtPriceX96, tick, liquidity, ticks: [[tick, liquidityNet]], tickSpacing, feePips}, "params": SwapParams, "protocolShareBps"}` | `{amount0, amount1, sqrtPriceX96, tick, liquidity, protocolFee0, protocolFee1}` |

Integers are decimal strings; nested structs keep their field names (`params.curve.kWad`).

## 3. Engine (`engine/`)

### 3.1 Seam files (compile-checked with Rust 1.98.1, clippy `-D warnings`, rustfmt)

| File | What |
|---|---|
| `engine/build.rs` | generates `pools_modules.rs` (a `pub mod` per `src/pools/*.rs` except `mod.rs`; `start(handle)` calls `init(&handle)` of modules holding the line `//! pools:init` and spawns `background(handle)` of modules holding `//! pools:background`) and `api_v2_modules.rs` (a `pub mod` per `src/api/v2/*.rs` except `mod.rs` and `errors.rs`; `routes()` and `route_specs()`) |
| `engine/src/pools/mod.rs`, `engine/src/api/v2/mod.rs` | `include!` the generated lists |
| `engine/src/pools/types.rs` | the contract ABI types via `alloy_sol_types::sol!` (PoolKey, SwapParams, ModifyLiquidityParams, Oracle*Params, OraclePoolConfig, OraclePoolState, MarketRound, router structs and calls, quoter calls, manager reads and events, registry reads, VaultQuote), constants, `pool_id`, `oracle_share_id`, `currency_claim_id`, the three storage slots, and the shared data types `PoolsSnapshot`, `PoolSnapshot`, `ClSnapshot`, `TokenEntry`, `PoolsSnapshotCell`, `LaunchpadMarket`, `LaunchpadMarkets` |
| `engine/src/pools/service.rs` | `PoolsConfig` (JSON file named by `EVOSWAP_POOLS_CONFIG`), `PoolsHandle` (config, `Option<Arc<chain::RpcClient>>`, `Option<PgPool>`, a typed registry `put::<T>`/`get::<T>`), `install`/`handle` |
| `engine/src/api/v2/errors.rs` | `V2Code`, `V2Error` (the v1 envelope with the v2 codes) |
| `engine/migrations/0009_pools.sql` | tables `pools`, `pool_events`, `pool_cl_positions`, `pool_oracle_shares`, `pool_oracle_rounds`, `pool_route_quotes`, `pool_indexer_cursor` |
| `scripts/with-test-postgres.sh` | a throwaway PostgreSQL 16 cluster and `EVOSWAP_TEST_POSTGRES_DSN` for the command it runs |

### 3.2 Exact edits (every engine task that needs the crate to see its module makes them)

- `engine/Cargo.toml`: after `publish = false` add the line `build = "build.rs"`.
- `engine/src/lib.rs`: after `pub mod orders;` add `pub mod pools;`.
- Route tasks also: `engine/src/api/mod.rs`: after `pub mod stream;` add `pub mod v2;`;
  `engine/src/api/server.rs`: in `route_specs()` after `specs.extend(super::charts::ROUTES);` add
  `specs.extend(super::v2::route_specs());` and in `router()` after `.merge(super::charts::routes())` add
  `.merge(super::v2::routes())` (both with the file's indentation);
  `engine/tests/api_server.rs`: `route_table()` also reads every `src/api/routes.d/*.kvx` in name order (exact text: `spec/goal-2-evoswap/seams/patches/engine-api_server.patch`;
  the other edits of this list are `spec/goal-2-evoswap/seams/patches/engine-wiring.patch`) and the
  public-route filter becomes `path.starts_with("/v1/") || path.starts_with("/v2/")`.

### 3.3 Module conventions and owners

| Module | Task | Registers in the handle | Reads |
|---|---|---|---|
| `pools/state.rs` (+ `engine/abi/reader/PoolsReader.sol/.hex`, `build.sh`) | `g0.engine-state` | `PoolsSnapshotCell` (init), refreshed per committed head (background) | config, rpc |
| `pools/cl_math.rs`, `pools/oracle_curve.rs` | `g0.engine-math` | nothing (pure) | — |
| `pools/router.rs`, `pools/calldata.rs`, `pools/vault_leg.rs`, `api/v2/routing.rs` | `g0.engine-routes` | its vault-leg signer (init) | `PoolsSnapshotCell`, `LaunchpadMarkets` |
| `pools/indexer.rs`, `api/v2/pools.rs` | `g0.engine-pools-api` | indexer status (background) | `PoolsSnapshotCell`, db |
| `api/v2/liquidity.rs`, `pools/monitor.rs` | `g0.engine-liquidity` | monitor (background) | `PoolsSnapshotCell`, db |
| `pools/launchpad_leg.rs` | `g0.launchpad-adapter` | `LaunchpadMarkets` (background) | config, rpc |
| `pools/seeding.rs` (+ the ops route) | `g0.engine-seeding` | nothing | `PoolsSnapshotCell`, rpc |
| `main.rs` wiring, `startup/checks.rs` | `g0.engine-service` | builds and installs the handle, calls `pools::start` | — |

A module that a route reads and that has not landed yet is a missing registry entry at run time (`handle.get` returns
`None`); the route answers `UNAVAILABLE` and its tests register a fixture. A route module exposes
`pub const ROUTES: [RouteSpec; N]` and `pub fn routes() -> axum::Router<ApiState>`, its handlers read
`crate::pools::service::handle()` (absent: `V2Error::unavailable()`), and it declares each route in
`engine/src/api/routes.d/<module>.kvx` in the format of `routes.kvx` (`method`, `path`, `source`, `handler`).

## 4. SDK surface (`@evoswap/sdk`, task `g0.sdk-pools`; consumers wait for it)

```ts
// sdk/ts/src/pools/index.ts re-exports these; sdk/ts/src/index.ts re-exports the module.
export interface PoolsClientOptions { engineUrl: string; fetch?: typeof fetch; }
export function createPoolsClient(options: PoolsClientOptions): PoolsClient;   // satisfies web PoolsApi (seam data.tsx)
export interface PoolsClient { tokens(); pools(q?); pool(id); history(id, range); route(req); liquidityQuote(req); positions(owner); }
export interface PoolsAddresses { manager: Address; router: Address; quoter: Address; positionManager: Address; registry: Address; }
export function encodeExactIn(params: ExactInParams): Hex;          // router calldata
export function encodeExactOut(params: ExactOutParams): Hex;
export function encodeAddOracleLiquidity(params: OracleAddParams): Hex;
export function encodeRemoveOracleLiquidity(params: OracleRemoveParams): Hex;
export function encodeCreatePool(key: PoolKey, sqrtPriceX96: bigint): Hex;
export function encodeMint(params: MintParams): Hex;                // position manager
/** Re-checks an engine transaction against the SDK's own encoding of the route it describes; throws EvoSwapVerificationError listing mismatches. */
export function verifyRouteTx(route: Route, expected: { router: Address; payer: Address; recipient: Address; nowSeconds: number }): void;
export function verifyLiquidityTx(quote: LiquidityQuote, expected: { router: Address; owner: Address; nowSeconds: number }): void;
export function poolId(key: PoolKey): Hex;
export function oracleShareId(id: Hex): bigint;
export const POOLS_ABI: { manager: Abi; router: Abi; quoter: Abi; positionManager: Abi; registry: Abi };
export class EvoSwapNoRouteError, EvoSwapPoolNotFoundError, EvoSwapRouteExpiredError, EvoSwapOracleUnavailableError;
```

Types (`PoolKey`, `ExactInParams`, … `Route`, `LiquidityQuote`) are the contract's and the web seam's shapes with bigint
amounts in the encoders.

## 5. Web (`web/`)

- Seams: `web/src/features/pools-ui/data.tsx` (`PoolsApi`, wire types, `PoolsDataProvider`, `usePoolsData()` returning
  `null` outside the provider) and `web/src/features/pools-ui/client.ts` (`createPoolsApi(engineUrl, fetch)` over fetch).
- Pages: the shell (`g0.web-shell`) maps `#/pools` → `PoolsPage`, `#/pools/<id>` → `PoolPage`, `#/pools/new` →
  `CreatePoolPage`, `#/liquidity/<id>` → `LiquidityPage` on desktop and the `…Screen` modules on the phone, found with
  `import.meta.glob("./pools-ui/pages/*.tsx")` under `web/src/features/` and `web/src/mobile/`; each page module default-
  exports its component; a missing module renders the shell's unavailable state. Page owners: `PoolsPage`/`PoolPage` and
  screens `g0.web-pools`, `CreatePoolPage` `g1.web-create-pool`, `LiquidityPage` `g1.web-liquidity`.
- The shell wraps pool pages in `PoolsDataProvider` built from `createPoolsApi(config.engineUrl)` and the configured
  addresses (`VITE_EVOSWAP_POOLS`, `VITE_EVOSWAP_POOLS_ROUTER`, `…_MANAGER`, `…_POSITION_MANAGER`; unset: no provider).
- Each task: namespace `web/src/i18n/pools-<area>.ts` with fifteen locale files, fragment `web/test-inventory.d/pools-<area>.json`,
  specimen `web/specimen/wallet/pools-<area>.tsx` (the specimen glob is `./wallet/**/*.tsx`), phone scenarios
  `web/e2e/mobile/reach/pools-<area>.ts`, desktop e2e `web/e2e/pools/<area>.spec.ts`, phone e2e `web/e2e/mobile/pools-<area>.spec.ts`.
  Snapshot files of the task's own new units are automatic grants of the run; the units and states are named in the task.
- The seam files' units (`features.pools-ui.data`, `features.pools-ui.data#usePoolsData`, `features.pools-ui.data#PoolsDataProvider`,
  `features.pools-ui.client#createPoolsApi`, `features.pools-ui.client#PoolsApiError`) have one inventory owner, `g0.web-pools`
  (`web/test-inventory.d/pools-list.json`). No other web fragment lists them: duplicate ids make the web gate throw.

## 6. Root test inventory (`tests/evoswap/inventory.d/<fragment>.json`)

One fragment per task, schema `evoswap-test-inventory/1` as `tests/evoswap/inventory.d/README.md` (written by `g0.gate`)
states; `g0.gate` makes the gate read them. Every unit lists three distinct `(file, name)` pairs: unit and integration
tests are the task's own and `present`; the e2e entry of every unit is exactly

```json
{"status": "planned", "file": "tests/evoswap/e2e/pools_flow.py", "name": "^check_<component>$", "delivered_by": "goal-2-evoswap:g3.localnet-e2e"}
```

with components `manager`, `cl_pool`, `hooks`, `oracle_curve`, `oracle_entry`, `oracle_adapter`, `registry`, `router`,
`quoter`, `position_manager`, `launchpad_adapter`, `engine_state`, `engine_math`, `engine_routes`, `engine_pools_api`,
`engine_liquidity`, `engine_service`, `engine_seeding`, `sdk_pools`. `g3.localnet-e2e` writes that file with exactly these
functions. Seam units have one fragment owner: `rs:pools/mod` and `rs:pools/types` in `g0.engine-service`'s
`engine-pools-service.json`; `rs:api/v2/mod` and `rs:api/v2/errors` in `g0.engine-routes`'s `engine-pools-routes.json`.
No other fragment lists them. The Solidity seam files (types, interfaces, `ManagerBase`) hold no discovered units.

## 7. Network (`paxeer-monorepo`)

- Seams: `modules/pricefeed/types/goal2.go` (store prefixes 0x07/0x08, `Goal2Flags`, `AggregateExt`, `AggregateSnapshot`,
  `AggregateLog`, `AggregateLogSink`) and `modules/pricefeed/keeper/goal2_store.go` (`Goal2Flags`, `SetGoal2Flags`,
  `IsV2Live`, `IsOpenAggregationLive`, `GetAggregateExt`, `SetAggregateExt`). Every network task touching `modules/pricefeed`
  creates both when absent.
- Signatures owned by one task and used by a terminal task:

| Task | Owns |
|---|---|
| `n0.pricefeed-v2` | `aggregateMarket` writes `AggregateExt` while `IsV2Live`; precompile v2 views `getRound`/`getRounds` |
| `n0.pricefeed-log` | `func (k *Keeper) SetAggregateLogSink(s types.AggregateLogSink)`, `func (k Keeper) SnapshotAggregates(ctx) map[uint64]types.AggregateSnapshot`, `func (k Keeper) EmitAggregateLogs(ctx, before map[uint64]types.AggregateSnapshot)`; synthetic receipt kind 4; the EVM keeper's `EmitAggregateLogs(ctx, logs []types.AggregateLog)` |
| `n0.px-rpc` | px methods; reads rounds through `GetAggregateExt` of the seam, so it does not wait for `n0.pricefeed-v2` |
| `n0.first-in-block` | `func (k Keeper) OpenAggregate(ctx sdk.Context)` (aggregates when `IsOpenAggregationLive`); the sequencer price lane; `node/open_block.go` `func (app *App) OpenBlockOracle(ctx sdk.Context)` |
| `n1.pmmmath` | package `precompiles/pmmmath`: `const PmmMathAddress = "0x000000000000000000000000000000000000101f"`, `func NewPrecompile() (*Precompile, error)`, `const ContractVersion = "1.1.0"` |
| `n2.upgrade-plan` (terminal) | wiring: plan constant `GOAL2_PLAN_NAME`, handler setting `Goal2Flags`, activation, fail-fast, `SetAggregateLogSink(app.EvmKeeper)`, MidBlock `prev := k.SnapshotAggregates(ctx); k.Aggregate(ctx); if k.IsV2Live(ctx) { k.EmitAggregateLogs(ctx, prev) }` |

- Go verify commands start with `sh /opt/paxeer-native/prepare.sh` (the `paxeer-chain` profile installs the prebuilt native
  libraries into the tree and runs `make paxd-native-libs`).

## 8. Terminal tasks and hand-offs

| Pack | Task | Waits for |
|---|---|---|
| goal-2-evoswap | `g1.assemble` | `g0.manager-core`, `g0.cl-pool`, `g0.hooks`, `g0.oracle-entry` |
| goal-2-evoswap | `g1.ref-sim` | `g0.ref-oracle` |
| goal-2-evoswap | `g1.web-swap-routes` | `g0.sdk-pools`, `g0.web-shell` (pools settings in `config.ts`) |
| goal-2-evoswap | `g1.web-liquidity`, `g1.web-create-pool`, `g1.mcp-pools` | `g0.sdk-pools` |
| goal-2-evoswap | `g2.invariants` | `g1.assemble`, `g0.oracle-curve` |
| goal-2-evoswap | `g2.integration`, `g2.deploy-scripts` | `g1.assemble`, `g0.router`, `g0.periphery`, `g0.launchpad-adapter`, `g0.oracle-curve`, `g0.oracle-entry` |
| goal-2-evoswap | `g3.localnet-e2e` | `g2.deploy-scripts`, `g2.integration`, `g0.engine-routes`, `g0.engine-state`, `g0.sdk-pools` |
| goal-2-evoswap | `g4.release-gate` | every other task of the pack |
| goal-2-network | `n1.pmmmath` | `n0.harness`, evoswap `g0.ref-oracle` (hand-off H1) |
| goal-2-network | `n2.upgrade-plan` | `n0.pricefeed-v2`, `n0.pricefeed-log`, `n0.first-in-block`, `n1.pmmmath` |
| goal-2-network | `n3.qualification` | `n2.upgrade-plan`, `n0.feed-sidecar`, `n0.explorer-pools`, `n0.px-rpc`, evoswap `g3.localnet-e2e` (hand-off H2) |

H1: `tests/evoswap/vectors/pools/` of the landed `g0.ref-oracle` revision → `/workspace/handoff/evoswap/vectors/`.
H2: `tests/evoswap/rehearsal/out/` of the landed `g3.localnet-e2e` revision → `/workspace/handoff/evoswap/rehearsal/`.
