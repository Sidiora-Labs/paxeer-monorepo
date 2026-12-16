# Goal 2 design: EvoSwap pools, oracle curve and network integration

Design member of both goal-2 packs (identical bytes in `spec/goal-2-evoswap/design.md` and `spec/goal-2-network/design.md`).
Product and tool facts. The interface between the repositories is the contract member `contract/evoswap-pools-interface.md`.
Deployments, movements of funds, network upgrades and governance proposals are the owner's decisions and are outside every task.
Where this member and `seams.md` or the contract member differ (module split, file layout, task ownership, terminal tasks),
the contract member and `seams.md` govern.

## 0. The design in brief

1. **One central contract, `EvoPoolManager`.** A Uniswap-v4-style singleton written as our own code (GPL-3.0-or-later):
   every pool's balances in one contract, `unlock` with flash accounting in transient storage, ERC-6909 claims, multi-hop
   in one unlock, PAX through its pointer token, and two pool classes. Periphery: `EvoRouter`, `EvoQuoter`,
   `PositionManager`, `EvoTokenRegistry`, `OracleAdapterV1`.
2. **Oracle pools** (created by Sidiora Labs only) for verified tokens: a proactive-market-maker curve centred on the
   network feed (precompile `0x1020`), skewed by inventory, with depth that shrinks toward constant product as the
   oracle ages, a fee that grows with volatility × √age, short decaying memory, and a FALLBACK mode that keeps trading on
   a bounded constant-product curve when the feed is stale or fails checks (never an automatic halt: the owner's rule is that breakers never latch). The curve is a separate stateless contract, `OracleCurveV1`, under BUSL-1.1 with a two-year change to
   GPL-3.0-or-later. Protocol fee 20% of swap fees, to the treasury.
3. **Permissionless pools** for any pair: concentrated liquidity on the v3/v4 maths (MIT libraries verbatim, the v3
   state machine under GPL), four fee tiers, any hook, balance-changing hooks only from Sidiora's allow-list, exits
   never blockable. Protocol fee 0% at launch.
4. **Oracle layer in two stages.** Stage 1 runs on what the chain serves today (no network change): `getPrices` on
   `0x1020`, age from the aggregate's own millisecond timestamp, stables at par. Stage 2 is five separately gated network
   items on the owner's decision: stable markets and a streaming sidecar (feed additions), a pricefeed v2 read with dispersion and
   an EVM log per aggregate, first-in-block oracle refresh, a curve-maths precompile, and native pool/oracle reads for
   RPC, explorer and price service. No consensus fee or gas exemption.
5. **What exists.** The native PECOR spot venue is retired as a venue (empty, fees to the protocol not LPs, no curve);
   EvoSwap's oracle pools take its role. EvoVault stays deployed and byte-compatible as the `/v1` surface and as a
   router leg; its inventory (about $4.27M at block 50,494,067) seeds the oracle pools on the owner's decision. The Rust engine
   becomes the route quoter, calldata builder, vault-leg quote signer, seeding planner, indexer and monitor. Launchpad
   markets are a routing source.
6. **SID** is keyed by the held face, the legacy ERC-20 `0x21f7…8fEe` (the whole supply, what the vault holds), bound to
   feed market 12 in EvoSwap's own registry. Rebinding the network's spot registry or migrating faces are gates on the owner's
   word and not assumed.

---

## 1. The central contract: `EvoPoolManager`

### 1.1 Shape and build path

| Decision | Choice | Reason |
|---|---|---|
| Architecture | One singleton holding every pool's balances; pools are records inside it | Multi-hop and LP moves net in one settlement; one solvency invariant; v4's model |
| Upgradeability | None: no proxy, no `selfdestruct`; `delegatecall` only into the manager's own immutable extension and linked CL library, deployed together and fixed at construction; a new version is a new deployment | EvoSwap's rule d_6; fewer audit surfaces; the extension and library exist only to fit EIP-170 (ruling R8) |
| Chain lock | Constructor and every state-changing entry check `block.chainid == 125` | As EvoVault |
| Compiler | solc 0.8.27, `via_ir`, `evm_version = cancun` (TSTORE/TLOAD/MCOPY/PUSH0), a new Foundry project `pools/` beside `contracts/` | Same pinned toolchain as EvoVault; a separate project keeps EvoVault's byte-identity test and its 47-minute default suite out of every pool task |
| Code size | Manager ≤ 24,576 bytes (chain limit), checked by a gate on `forge build --sizes` | The curve maths live in the separate curve contract, which is also what the licence split needs |
| Source layout (ruling R8) | Three immutable pieces sharing the manager's storage: `EvoPoolManager` (ManagerCore, ClEntry, HookEntry; fallback to the extension), `EvoPoolManagerExtension` (ManagerAdmin with the oracle-pool entry points, OracleEntry) and the linked `ClPool` library; measured 17.5 KB and 20.2 KB against the 24 KB limit, where the single contract was 43.7 KB. Built from modules over an abstract `ManagerBase` (constants, namespaced storage, transient slots, shared helpers, one unimplemented virtual per module-owned function): `ManagerCore` (unlock, deltas, claims, PAX, fees, roles, dispatch), `ClEntry`, `HookEntry`, `OracleEntry`; `EvoPoolManager` only inherits them | Each module is built and tested on its own against harnesses at the same time; the composition is the one place they meet (seams.md 1.2) |

**Licence and provenance.**

| Part | Licence | Source |
|---|---|---|
| `EvoPoolManager`, delta ledger, unlock state, claims glue, PAX settlement, protocol fees, hook policy, periphery (router, quoter, position manager, registry, adapter) | GPL-3.0-or-later | Our own code, written from v4's published design. The seven BUSL-1.1 files of v4-core (`PoolManager.sol`, `Pool.sol`, `Position.sol`, `CurrencyDelta.sol`, `CurrencyReserves.sol`, `Lock.sol`, `NonzeroDeltaCount.sol`) are **not copied** |
| Concentrated-liquidity state machine (`ClPool`, `ClPosition`, tick crossing, fee growth) | GPL-3.0-or-later | Derived from Uniswap v3-core, which is GPL-2.0-or-later since its change date 2023-04-01 |
| Maths and helpers reused verbatim | MIT (headers kept) | v4-core: `TickMath`, `SqrtPriceMath`, `SwapMath`, `FullMath`, `BitMath`, `UnsafeMath`, `SafeCast`, `CustomRevert`, `LiquidityMath`, `FixedPoint96`, `FixedPoint128`, `LPFeeLibrary`, `Hooks`, `TickBitmap`, `ERC6909`, `ERC6909Claims`, `Extsload`, `Exttload`; Solady: `sqrt`, `expWad` (used by the curve) |
| `OracleCurveV1`, `PmmMath`, `OracleModes` and the Go port of the same maths (stage 2d) | BUSL-1.1, Change Date two years after the first mainnet deployment, Change License GPL-3.0-or-later | The owner's licence ruling. The curve is our own code from DODO's published closed forms (formulas, not code, are taken) |

Every vendored file is listed in `pools/lib/PROVENANCE.md` (repository, commit, path, SHA-256, SPDX); a check refuses a
vendored file whose bytes or header differ. Vendored from v4-core v4.0.0 (`e50237c43811bd9b526eff40f26772152a42daba`) and
Solady v0.1.9 (`1eb89b9af0a09468c6ccff51ce8ed5eb520b4fb5`).

### 1.2 Types and pool keys

- `Currency` is an ERC-20 address. **PAX is its bank pointer `0x7D4B7B8CA7E1a24928Bb96D59249c7a5bd1DfBe6` (6 decimals).**
  `address(0)` is refused as a currency. Reason, from measurements: the pointer and the native balance are one balance
 ; every PAX payout of EvoVault since 2026-11-20 was a pointer `transfer` and every native input a `msg.value`
  that is a multiple of 10¹², so both paths have run on mainnet; a native-wei currency would add sub-uhpx
  remainders and contract-originated value calls, which the chain splits across two balances and which have
  no mainnet record. Native PAX is still accepted as input: `settle` takes `msg.value` when the synced currency is the PAX
  pointer and the value is a multiple of 10¹², credited by the measured pointer balance change.
- `PoolKey {currency0, currency1, fee, tickSpacing, hooks}` with `currency0 < currency1`; `PoolId = keccak256(abi.encode(key))`.
- **Class is encoded in the key.** `tickSpacing == 0` is an oracle pool: `fee = 0x800000 | series` (series < 0x400000,
  0 at launch, so a later curve version can run beside the first for the same pair) and `hooks = address(0)`.
  `tickSpacing ≥ 1` is a permissionless concentrated-liquidity pool.
- ERC-6909 ids: a currency claim is `uint256(uint160(currency))`; an oracle pool's LP share is `uint256(PoolId) | 1 << 255`.

### 1.3 Unlock and flash accounting

- `unlock(data)` sets a transient lock flag (refuses re-entry), calls `unlockCallback(data)` on the caller, then requires
  the transient count of non-zero deltas to be zero (`CurrencyNotSettled`) and clears the flag.
- Inside the callback, `swap`, `modifyLiquidity`, `donate`, `addOracleLiquidity`, `removeOracleLiquidity`, `mint` and `burn`
  only change transient per-(account, currency) deltas. `sync(currency)` snapshots a balance; `settle()` credits the
  measured increase (or the PAX `msg.value` rule above); `take(currency, to, amount)` pays out; `clear` forgives dust.
- Reserves are internal (pool state and claims), never `balanceOf`, so tokens sent straight to the manager belong to
  nobody. Fee-on-transfer tokens are credited only what arrived; rebasing tokens are unsupported (refused by the
  registry for oracle pools).
- The transient slots are `keccak256("evoswap.pools.<name>") - 1`, as EvoVault's lock.

### 1.4 Operations

| Operation | Who | Classes | Notes |
|---|---|---|---|
| `initialize(key, sqrtPriceX96)` | anyone | CL | fee tier rules §3.2; hook address rules §3.3 |
| `initializeOraclePool(key, config)` | oracle-pool creator (Sidiora Labs) | ORACLE | config validated by the curve; needs a valid fresh round |
| `swap(key, params, hookData)` | any locker | both | v4 sign convention (`amountSpecified < 0` exact in); oracle pools treat `sqrtPriceLimitX96` as an all-or-nothing limit |
| `modifyLiquidity`, `donate` | any locker | CL | `donate` refused on oracle pools |
| `addOracleLiquidity(key, max0, max1, minShares, recipient)` | any locker | ORACLE | proportional only (§2.6) |
| `removeOracleLiquidity(key, shares, owner, min0, min1)` | owner or ERC-6909 operator/allowance | ORACLE | proportional; open in every mode and under every pause |
| `sync`, `settle`, `settleFor`, `take`, `clear`, `mint`, `burn` | any locker | — | flash accounting |
| ERC-6909 `transfer`, `transferFrom`, `approve`, `setOperator` | holders | — | claims and oracle LP shares |

**Multi-hop in one unlock.** The router runs every hop inside one callback, settles the first input and takes the last
output only; intermediate amounts never leave the manager. Exact-out routes run backwards. `minAmountOut`/`maxAmountIn`
and the deadline are checked once at the router.

### 1.5 Fees, roles and admin

- **Protocol fee** is a share φ of each swap fee (not a separate volume fee), per pool, set at creation from the class
  default: **2,000 bps (20%) on oracle pools, 0 on permissionless pools** . Code bound φ ≤ 5,000 bps as a
  guard against a mistyped value. Accrues per currency in the manager; the treasury collects it.
- **Roles, all held by Sidiora Labs** (the owner's ruling: no multisig scheme): `owner` (two-step transfer; sets the treasury,
  the oracle-pool creator, the oracle adapter, protocol fee shares, the hook allow-list and oracle-pool parameters
  within the curve's hard bounds), `guardian` (pauses a pool or the manager; may enter HALTED on an oracle pool),
  `treasury` (receives protocol fees; holds the protocol-owned LP shares), `oraclePoolCreator`. Changes take effect at
  once. The engine refuses to start if any of its operational keys holds one of these roles, as it does for EvoVault
  today.
- **What no role can do:** move a pool's reserves or anyone's claims; block a proportional withdrawal; change an
  existing pool's curve contract.

### 1.6 Periphery

| Contract | Does |
|---|---|
| `EvoRouter` | Exact-in and exact-out routes of up to 4 hops of kinds POOL (a manager pool), VAULT (an EvoVault `swapWithQuote` leg, §5.2) and LAUNCHPAD (a launchpad market leg, exact in, §5.4); EIP-2612 permits (SID and USDC have them) or exact approvals (no Permit2 on chain 125); PAX in as `msg.value` or as the pointer; oracle-pool liquidity add/remove including single-sided (swap plus proportional inside one unlock); permissionless pool creation; CL-to-oracle position `migrate` |
| `EvoQuoter` | `quoteExactInput/Output(route, amount)` by unlock-and-revert simulation, for `eth_call` |
| `PositionManager` | ERC-721 CL positions (mint, increase, decrease, collect, burn); positions are owned by it with salt = token id |
| `EvoTokenRegistry` | Sidiora's list: token → tier (VERIFIED, LISTED), feed market id, par flag, decimals; refuses the bank face of SID (§6) and rebasing or fee-on-transfer tokens for oracle pools |
| `OracleAdapterV1` | Reads `0x1020` and returns rounds (§4.1); swappable by the owner, so stage 2 changes the source without redeploying pools |
| `LaunchpadAdapter` | `ILaunchpadAdapter` over the launchpad router and quoter surfaces fixed at construction; the router's LAUNCHPAD hop and the quoter's launchpad quotes go through it (§5.4) |
| `Create2Deployer` | Own CREATE2 factory (none exists on chain 125) used to place hooks at flag-bearing addresses |

---

## 2. Oracle pools

### 2.1 Notation

Base X (decimals d_X), quote Y (d_Y). Reserves B, Q (raw units); references B₀, Q₀; total shares S. WAD = 10¹⁸.
Feed prices P_X, P_Y are 18-decimal USD indices from `0x1020`; P_Y = 10¹⁸ when the quote has no market (par).
Pool price p = P_X·10^{d_Y} / (P_Y·10^{d_X}) in raw Y per raw X (WAD). Round time t_r is the older of the two aggregate
timestamps (ms). Age a = max(0, (block.timestamp + 1)·1000 − t_r) ms: `block.timestamp` is whole seconds shared by up to
three blocks, so the age is taken at the top of the second, never under-stated.

**The Python reference model is normative for integer arithmetic.** The formulas below are the real-number definitions
and the rounding directions; `tests/evoswap/pools/reference/pmm.py` fixes every integer step, and the Solidity curve, the
engine's Rust port and the stage-2 Go precompile must equal it bit for bit on the vector corpora (§9.3).

### 2.2 Rounds and their checks

A round is accepted when its timestamps are not older than the accepted ones and differ from them; otherwise the stored
round stays in force and ages. (The module's aggregate timestamp is the oldest survivor's source time and can step
backwards when the survivor set changes, so "newer" is by timestamp, never by height.)

| Check | Stage 1 rule | On failure |
|---|---|---|
| V1 fresh | `fresh` true for each priced market (aggregate ≤ 15 s behind block time, market enabled) | FALLBACK |
| V2 sources | `sources ≥ minSources` (3; four validators report today) | FALLBACK |
| V3 bounds | p within the pool's [pMin, pMax] | FALLBACK |
| V4 mark | \|index/mark − 1\| ≤ d_mark | FALLBACK |
| V5 jump | \|p/p_last − 1\| ≤ j_max; otherwise the price is pending until N_conf consecutive rounds confirm it | FALLBACK while pending |
| V6 self-consistency | \|p/EMA − 1\| ≤ d_ema, EMA = the pool's own post-trade marginal price, time constant τ_ema | FALLBACK |
| V7 dispersion (stage 2b) | dispersion/p ≤ c_max | FALLBACK |

A failed or reverting read fails closed: it is an invalid round, never a pass.

**Volatility.** On each accepted round: r = (p − p_last)/p_last, Δt = max(0.25 s, (t_r − t_last)/1000);
σ̂² ← (1 − α)·σ̂² + α·r²/Δt, clamped to [σ_floor², σ_cap²].

### 2.3 The curve

1. **Inventory and anchor.** V = B·p + Q, q̃ = (B·p − w*·V)/V, **m = p·(1 − γ·q̃)**. The anchor sits below the oracle when
   the pool is long base and above when short, pulling flow back toward the target share w*.
2. **Depth from age.** **k_eff = min(1, k·max(1, a/a₀))**, rounded up to the next multiple of 0.05 once above k; k_eff = 1
   in FALLBACK. Fresh rounds give the configured depth (1/k times constant product near the anchor); at a ≥ a₀/k the curve
   is constant product. This is what keeps LPs positive on today's 5-second feed.
3. **Memory.** On the first touch after a new round, a new k_eff or a new anchor: let ρ = exp(−Δt_re/τ_mem) (Δt_re since
   the last re-anchor); ρ = 1 while the toxic-flow detector is tripped (|q̃ − q̃ at the start of the current W window| > θ)
   and on the first re-anchor after FALLBACK.
   - Base short (B < B₀): S = Q − Q₀, S′ = ρ·S, Q₀ ← Q − S′, **B₀ ← B·(1 + (√(1 + 4k·S′/(m·B)) − 1)/(2k))**.
   - Quote short (Q < Q₀): S = B − B₀, S′ = ρ·S, B₀ ← B − S′, **Q₀ ← Q·(1 + (√(1 + 4k·S′·m/Q) − 1)/(2k))**.
   - Balanced: unchanged.
   Short memory avoids DODO's double count under a lagging oracle;
   the switch to full memory under one-way flow bounds a wrong-but-fresh feed (S5: 2,130-2,267 against 9,541-9,662).
4. **Marginal price.** B ≤ B₀: **P = m·(1 − k + k·(B₀/B)²)**; Q ≤ Q₀: **P = m / (1 − k + k·(Q₀/Q)²)**. P → ∞ as the short side
   approaches zero for k > 0, so a side is never emptied.
5. **Trade maths** (π = price of the short side in the other side's units: m when base is short, 1/m when quote is short;
   V₀ its reference, V₁ its reserve):
   - Integral, moving the short side from V₁ to V₂ ≤ V₁: **Δ_other = π·(V₁ − V₂)·(1 − k + k·V₀²/(V₁·V₂))**.
   - Given Δ paid in, V₂ is the positive root of (1 − k)·V₂² + b·V₂ − k·V₀² = 0 with b = k·V₀²/V₁ − (1 − k)·V₁ + Δ/π:
     **V₂ = (−b + √(b² + 4k(1 − k)V₀²)) / (2(1 − k))**; for k = 1, V₂ = V₀²/(V₀²/V₁ + Δ/π).
   - A trade that crosses the balance point (B₀, Q₀) is split there: the part that returns the short side to its
     reference uses the integral on that side, the rest the root on the other side.
   - Rounding: amounts out down, amounts in up, references toward the pool; each step's error ≤ 1 unit.
   - Closed-form check: 100,000 USDL in at k = 0.10 on (185,185.1852 PAX, 1,000,000 USDL,
     m = 5.40) takes B to 166,867.7413 and leaves P = 5.5251; the reference model reproduces it as a vector.

### 2.4 The fee

Taken on input, in pips (10⁻⁶):

- NORMAL and AGING: **f = clamp(f_floor + z·σ̂·√((a + ℓ)/1 s) + c + f_inv, f_floor, f_max)**.
- FALLBACK: **f = clamp(f_fb0 + z·σ̂·√((a + ℓ)/1 s) + c, f_fb0, f_max_fb)**.
- f_inv = β·(|q̃_after| − q_soft) for a trade that raises |q̃| past q_soft (q̃_after from the trade at the fee without
  f_inv; then amounts are computed once more with the final fee); trades that reduce imbalance pay none.
- c is the confidence term: c_static (0 at launch) in stage 1, the feed's dispersion/p from stage 2b.
- Exact in: fee = ⌈amountIn·f/10⁶⌉, the curve prices the rest. Exact out: net = the curve's input rounded up,
  gross = ⌈net·10⁶/(10⁶ − f)⌉.
- Split: protocol part ⌊fee·φ/10⁴⌋ (φ = 20%) to the treasury balance; the LP part stays in the input reserve and, when
  the input side is the surplus side after the trade (or the pool was balanced), is added to that side's reference too,
  so a fee never moves the price.

Worked numbers: fresh stage-2 round (a = 0.5 s) 8.4 bps; a stage-1
round of typical age 4 s gives 3 + 2·2.72·√4.5 ≈ 14.5 bps at k_eff = 0.4.

### 2.5 Modes

| Mode | When | Pricing | Fee | Caps, band |
|---|---|---|---|---|
| NORMAL | round valid, a ≤ a_fresh | §2.3 | §2.4 | caps as set; band ±b around p |
| AGING | a_fresh < a ≤ a_stale | §2.3, k_eff grows with a | grows with √a | caps halved |
| FALLBACK | a > a_stale, any failed check, or an unconfirmed jump | anchor frozen at the last good value, k_eff = 1, ρ = 1 | fallback formula | caps quartered; band ±b_fb around the last good price |
| HALTED | guardian only | no swaps, no deposits | — | proportional withdrawal always open |

Leaving FALLBACK needs N_ok consecutive valid rounds with a ≤ a_fresh and |p − P|/p < b. Because k_eff reaches 1 before
a_stale (a₀/k = 10 s for PAX), AGING slides into FALLBACK with no cliff for an arbitrageur to target. Nothing halts on its
own: the owner's breaker ruling is that breakers never latch.

**Caps** are shares of pool value V at p, on the gross input's value: per trade, per block (`block.number`) and per window
(`block.timestamp / 900`). **Band:** a trade whose marginal price after would leave the band reverts. **Inventory bound:**
a trade that takes |q̃| above q_max and raises it reverts.

### 2.6 Liquidity, shares and value

- **One fungible ERC-6909 share per pool.** Add and remove are proportional and need no oracle:
  shares = ⌊S·min(ΔB/B, ΔQ/Q)⌋, amounts taken rounded up, paid out rounded down; references scale by the same factor so
  the marginal price does not move.
- **Single-sided or unbalanced** add and withdraw are a swap of the excess, priced exactly like any trade (fee, caps,
  band), plus the proportional leg, inside one unlock through the router. This shuts the stale-oracle deposit attack.
- **First deposit** (by the creator, right after creation): a valid fresh round, B·p within 1% of Q, B₀ = B, Q₀ = Q,
  m = p, S = Q + B·p (quote units), 1,000 shares minted to `0x…dEaD`.
- **No `donate`**; direct transfers are not reserves.
- **Withdrawal works in every mode**, HALTED and every pause included.
- **Value for display and accounting:** NAV = B·p + Q at the oracle price, per share NAV/S. Never used to mint or burn.

### 2.7 Parameters at launch

Pools at launch: **PAX/USDL, SID/USDL, USDC/USDL, USDT/USDL** (series 0). PAX↔SID and every other pair routes through
USDL in two hops: depth is concentrated where the inventory is (§7.2). A direct PAX/SID oracle pool is a later creation
by Sidiora if routing shows the demand.

| Parameter | PAX/USDL | SID/USDL | USDC/USDL, USDT/USDL | Hard bound in code |
|---|---|---|---|---|
| Markets (base / quote) | 11 / par | 12 / par | par / par (stage 1); stable markets from stage 2a | — |
| k | 0.10 (0.05 once stage 2c measures a lead under 0.5 s) | 0.15 | 0.002 | 0.001 to 1 |
| a₀ | 1 s | 1 s | 5 s | ≥ 0.25 s |
| τ_mem | 1 s | 1 s | 5 s | 0.25 to 60 s |
| W, θ | 60 s, 0.03 | 60 s, 0.03 | 300 s, 0.05 | — |
| γ | 2% | 3% | 0.05% | ≤ 10% |
| w*, q_soft, q_max | 0.5, 0.20, 0.35 | 0.5, 0.20, 0.35 | 0.5, 0.25, 0.40 | q_max ≤ 0.45 |
| β (inventory fee slope) | 200 bps per unit of q̃ | 200 bps | 60 bps | ≤ 1,000 bps |
| f_floor, z, ℓ | 3 bps, 2, 0.5 s | 5 bps, 2, 0.5 s | 1 bp, 2, 0.5 s | f_floor ≥ 0.5 bp |
| f_max / f_max_fb / f_fb0 | 100 / 300 / 30 bps | 150 / 300 / 50 bps | 20 / 100 / 10 bps | ≤ 1,000 bps |
| σ_floor / σ_cap (per √s), α | 2 / 30 bps, 0.05 | 4 / 40 bps, 0.05 | 0.2 / 5 bps, 0.05 | — |
| c_static | 0 | 0 | 0 | ≤ 100 bps |
| d_mark, d_ema, τ_ema | 3%, 5%, 300 s | 3%, 5%, 300 s | —, 0.5%, 900 s | — |
| Band b / b_fb | 3% / 10% | 4% / 12% | 0.5% / 2% | ≤ 50% |
| a_fresh / a_stale | 2 / 15 s | 2 / 15 s | 5 / 15 s | a_stale ≤ 60 s |
| j_max, N_conf, N_ok | 5%, 4, 20 | 7%, 4, 20 | 1%, 8, 40 | — |
| minSources | 3 | 3 | 3 (stage 2a) | ≥ 1 |
| Caps per trade / block / 15 min (share of V) | 5% / 10% / 30% | 5% / 10% / 30% | 10% / 20% / 50% | ≤ 50% / 100% / 100% |
| Protocol share φ | 20% | 20% | 20% | ≤ 50% |

Notes. In stage 1 rounds are typically 1-6 s old, so PAX and SID pools run mostly in AGING with half caps
(2.5% of V per trade, about $66K on a PAX/USDL pool of $2.66M; below the engine's $100K order limit, the owner's 2026-11-27 figure). Stable pools at par never age; their protection in stage 1 is the skew, q_max and the caps, and from
stage 2a they follow real stable markets and fall back on a jump over 1%. These values come from a two-asset simulation
with assumed volatilities; the engine's shadow phase (§7.2 M4) logs what each would
have done before LP money is exposed at full depth.

### 2.8 Creation by Sidiora Labs

`initializeOraclePool(key, config)` from the creator role only, for two registry-VERIFIED tokens with feed markets or a
par flag, with a valid fresh round; the config (base side, markets, decimals, curve address, parameters) is validated by
the curve's `validateParams` and stored. The creator then makes the first deposit (§2.6) in the same transaction through
a helper that holds the unlock. Parameters change later only through `setOraclePoolParams` within the bounds above.

---

## 3. Permissionless pools

### 3.1 The invariant: concentrated liquidity

Chosen over bins, weighted pools and stableswap invariants: the v3/v4 maths has the longest record (since 2021) and its
libraries are reusable under MIT or GPL; every aggregator, indexer and LP manager speaks it; full-range positions give
passive LPs constant-product behaviour on the same curve; the large concentrated-liquidity losses (KyberSwap Elastic
2023, Cetus 2025) came from modified maths, which argues for reusing the audited libraries verbatim; iterative stable
invariants carried the largest 2025 rounding loss (Balancer v2).

### 3.2 Creation and fee tiers

- Anyone calls `initialize(key, sqrtPriceX96)` (through the router's `createPool` or directly).
- Pools without a hook use one of four tiers: **1 bp / tick spacing 1, 5 bps / 10, 30 bps / 60, 100 bps / 200**. Pools
  with a hook may use any static fee up to 10% or the dynamic flag, and any tick spacing from 1 to 32,767.
- Full-range positions are the interface default.

### 3.3 Hooks and the allow-list

- v4's 14 permission flags in the hook address's low bits (`Hooks.sol`, MIT); hook calls are skipped when the hook is the
  caller; a hook address whose flags are invalid is refused at `initialize`.
- **Any hook may sit on a permissionless pool.** The four return-delta flags (balance-changing powers) are honoured only
  for hooks on the allow-list Sidiora Labs keeps (`setHookAllowed`); `initialize` with such a flag on a hook that is not
  on the list reverts `HookNotAllowListed`.
- **Revocation** puts every pool bound to that hook in HOOK_SUSPENDED: swaps, adds and donations revert; removals proceed
  without calling the hook.
- **Exits cannot be blocked.** `beforeRemoveLiquidity` and `afterRemoveLiquidity` are always called with a 300,000 gas cap
  inside try/catch; a failure is ignored (event `HookCallIgnored`) and any return delta from a failed call is zero.
- **No re-entry into the pool being operated on:** a per-pool transient lock refuses a hook's call back into the same
  pool during its own callbacks (a recurring hook failure class).
- `beforeSwap` may override the LP fee only on dynamic-fee pools, up to 10%.
- Oracle pools take no hooks.
- The engine routes only through hookless and allow-listed pools unless the client asks for open hooks; others are
  usable by explicit route.
- A `BaseHook` (checks the manager as caller, binds to the pools it accepts) and `MinAgeFeeHook` (fees only to positions
  older than N blocks, against just-in-time liquidity) ship as the first allow-list candidates.

### 3.4 Graduation to an oracle pool

When Sidiora verifies a token: a feed market is added (stage 2a feed addition, on the owner's decision), the registry marks the
token VERIFIED with its market, and the creator opens the token/USDL oracle pool. `EvoRouter.migrate` moves an LP's CL
position into oracle-pool shares inside one unlock (remove, proportional add, swap of the excess). The CL pool stays:
permissionless pools are never seized; the engine routes to the better price.

---

## 4. The oracle layer: the network's own feed

### 4.1 Stage 1: contracts only, on what the chain serves today

- `OracleAdapterV1.round(baseMarket, quoteMarket)` makes one `staticcall` of `getPrices([base, quote])` on `0x1020`
  (≈5.1k gas for two markets) or `getPrice` for one market, decodes `(indexPrice, markPrice, timestampMs,
  height, sources, fresh)` per market and returns them. The manager caches each market's round in transient storage for
  the rest of the transaction, so a route through PAX/USDL and SID/USDL reads each market once.
- Contracts must check `fresh` themselves; the curve does (V1).
- Every transaction that calls a custom precompile re-runs on the ordinary execution path, as EvoVault's
  priced settlements already do.

**Gaps and how stage 1 lives with them:**

| Gap | Stage 1 |
|---|---|
| No stablecoin markets | USDL, USDC and USDT at par, as EvoVault and the engine price them today; all are Sidiora-issued tokens whose admin key is Sidiora's, so par is the operator's statement; pools bound the exposure by skew, q_max and caps |
| No price-update event | New rounds are detected at first touch by timestamp |
| Age only in whole seconds on the EVM side | Conservative age (§2.1) |
| No confidence | c_static = 0; V2 sources and V4 mark checks |
| Oracle applied after the block's transactions | Age-scaled depth and the σ√age fee price the stale-oracle option |
| Feed stalls (about 3 h on 2026-11-20; 29 pauses on 2026-11-27) | FALLBACK keeps trading on a bounded curve |

### 4.2 Stage 2: network-native improvements

Each item is a separate change on the owner's decision, rehearsed first (§4.3). 2b, 2c and 2d ship in one binary behind one
upgrade plan (one halt); the first-in-block refresh (2c) is switched on only when the plan info the owner schedules says so, so
it can be approved at that plan or at a later one. Every consensus item is gated by an upgrade
plan height H: below H the binary replays exactly as today; from H the new behaviour applies on every node.

| Item | What | Network change | Effect on EvoSwap |
|---|---|---|---|
| **2a Feed additions** | Markets USDC, USDT, USDL appended to pricefeed (next ids, 18-20), published from Sidiora's market data (the Chainflow gateway, its own service); the sidecar gains index symbols beside `PERP_<SYM>_USDC` and a streaming source (the gateway's WebSocket index stream, 0.3-0.5 s cadence measured by the engine) in place of the 1 s REST poll whose `updated_at` steps every 5 s | Governance market append plus sidecar code and configuration on the four validator nodes; no binary upgrade | Stable pools follow real prices; rounds about a second old instead of 1-6 s |
| **2b Pricefeed v2 read and EVM log** | New views at `0x1020`: `getRound(marketId)` and `getRounds(ids)` adding newest source time, reporting power in bps of bonded power, dispersion (largest survivor deviation from the index, bps) and a per-market round sequence. A new synthetic receipt kind `pricefeed-aggregate` carries one `PriceAggregated` log per market whose (index, timestamp) changed in the block | Binary upgrade: versioned precompile, extended aggregate record from H, receipt kind 4 with its own provisional index (`MaxUint32 − 3 + kind` would overflow at kind 4; existing kinds keep their indices) | `OracleAdapterV2` supplies dispersion (V7, fee term c) and exact newest-source age; the explorer, price service and keepers see every update |
| **2c First-in-block oracle refresh** | At block Open, after BeginBlock and before any EVM transaction, the leader admits the pending `MsgSubmitPrices` of bonded feeders (gasless, one per validator per height) as a price lane, then runs the pricefeed aggregation; MidBlock aggregation stays for observations arriving later (perps EndBlock reads it as today) | Binary upgrade of the sequencer's Open and the block hooks, plan-gated | EVM transactions in block N price on observations admitted at the start of block N; with 2a, rounds of about 0.5-1 s: the regime simulated as fresh top-of-block rounds, where PAX k goes to 0.05 |
| **2d Curve-maths precompile** | `0x101F` `pmmmath`: pure, fixed-gas `integrate`, `solveTrade`, `solveTarget` and `quote`, bit-identical to `OracleCurveV1` (same vectors) | Binary upgrade: new precompile, activation entry, fast-path fail-fast entry; `0x101F` because no code references it, while `0x1026`/`0x1027` are held empty by the spot module and its tests (`precompiles/spot/spot.go:349`, `node/giga_precompiles_test.go:92`) | `OracleCurveV2` calls it (new oracle pools of series 1); later node and explorer quoting can use the same maths without an `eth_call` per candidate (stage 2e's `px_quotePool` calls the quoter until then) |
| **2e Native reads, indexing and receipts** | `px_getOracleRound(s)`, `px_getPools`, `px_getPool`, `px_quotePool` on the node RPC; the explorer indexes `EvoPoolManager` events into pool tables and API routes, and the feed API serves aggregate rounds from 2b's log | RPC-only node release (no consensus change) and an explorer deploy | Wallets, the explorer and protention read pools and oracle age without the engine |
| 2f Fee or gas treatment | **None in consensus.** A 200k-gas swap at 2.1 gwei costs 4.2·10⁻⁴ PAX (about $0.001 at the 2026-12-05 index); an exemption touches the ante handler, fast-path validation and the sequencer floor at once and opens spam | — | Protocol fees stay in contracts; embedded and agent wallets keep their gateway gas paths |

**Determinism and qualification for 2b-2d.** New state is written only from H; the extended aggregate and the Open
aggregation read only the store and the block time, so a follower replaying the sequenced batch gets the same result;
the price lane is part of the batch order, so followers apply it in the same place; the Open aggregation must leave the
MidBlock aggregation's result unchanged when no new observation arrived (mark EMA unchanged at equal timestamps), which
a test asserts. `0x101F` joins the fast path's fail-fast set so both paths serve it identically. Each item goes through
the release procedure: the consensus-commit ledger entry and gate script, the nine-step release, a plan handler that
refuses on bad plan info, and `paxd applycheck` (sequencer, fast follower, ordinary follower) on a copy of mainnet state
with the binary being released. The plan name is bound at release and is never `v7.0`.

### 4.3 Rehearsal before each change

| Change | Rehearsal |
|---|---|
| Stage 1 contracts | localnet (paxd built from the monorepo) with the full first-of-kind transaction set (§7.3), then `paxd applycheck` of the same set on a copy of mainnet state with the mainnet leader and follower binaries |
| 2a | sidecar against a localnet with the appended markets; governance proposal applied on a copy of mainnet state |
| 2b-2d | a multi-node localnet (leader plus follower) across H; `applycheck` on a mainnet-state copy at H; giga parity tests |
| 2e | RPC tests against a localnet; explorer suites |

---

## 5. Relation to what exists

### 5.1 The native PECOR spot venue: retired as a venue

Read from the code: it prices at the oracle index with no curve (`pricing.go:22-45`), at a price constant
within a block that is the previous block's aggregate; its only depth signal is an impact term on volume over reserves
capped at 500 bps (`fees.go:75-98`); its single-sided books leave a one-token LP carrying the whole other side; the fee
and impact go to the protocol collector, not LPs (`swap.go:369-392`, `fees.go:453-479`); listings are governance
messages; and all three books hold **0**. Routing through it adds a router leg and a test surface for no
liquidity, and seeding it would expose funds to exactly the stale-oracle arbitrage the oracle curve is built to price.

**Decision: EvoSwap does not route through PECOR or seed it; EvoSwap's oracle pools take its role as the network's
oracle-priced spot venue.** It stays live and empty. Pausing its tokens by governance is an optional later step on the owner's
word; nothing in this design depends on it. Its registry entries (USDL, PAX, SID with their market ids and stable flag)
seed `EvoTokenRegistry`, except that SID is bound to the held face (§6).

### 5.2 EvoVault and the signed-quote path: compatibility surface and router leg

- **The vault contract is unchanged** (non-upgradeable) and stays deployed with its EIP-712 domain, `Settled`
  event and topic, roles, caps and band.
- **`/v1` stays byte-compatible:** the nine public routes, their shapes and closed enums, the 18 error codes, the
  indicative `rate` rule, the signed-order and self-submit paths with vault transactions (the SDK checks `tx.to` is the
  configured vault, `sdk/ts/src/selfSubmit.ts:198`), the order lifecycle and stream, charts and feedback.
  The SDK's v1 functions, the MCP's v1 tools and protention's pinned selectors (`swapWithQuote 0x67a9263a`,
  `isQuoteSigner`, `isQuoteUsed`, `maxValidity`, `getPrice 0xe7572230`, the `Settled` topic) keep working.
  After the migration the vault keeps a float (5% of each asset, §7.2), so `/v1` quotes what the float allows and answers
  `INSUFFICIENT_INVENTORY` or `LIMIT_EXCEEDED` beyond it, as it does today.
- **New surface is additive:** `/v2` routes, an SDK pools module, new MCP tools, new web pages.
- **Router leg.** A route may include a VAULT hop when the float gives the better price: the engine signs a `Quote` with
  `owner = recipient = EvoRouter` and `quoteId = uint256(keccak256(abi.encode(payer, salt)))`; the router calls
  `swapWithQuote` as the owner (the vault requires `msg.sender == quote.owner`) only when the transaction's
  payer and the salt reproduce the quote id. The vault's band, caps and floor still apply, and the quote cannot be used
  by anyone but the payer it was issued to.
- **The settler relay is not extended to pools.** Every `/v2` swap is a user-sent router transaction (embedded wallets
  through their gateway, as they self-submit today): one path, no free option on pools (the self-submit free option does not carry over), no
  settler key in the pool path.

### 5.3 The Rust engine's new role

| Role | Module | Does |
|---|---|---|
| Pool state | `pools/state.rs` | One deployless aggregate `eth_call` per head (as the vault snapshot) reading slot0, liquidity, tick words, oracle pool state and the feed |
| Maths | `pools/cl_math.rs`, `pools/oracle_curve.rs` | Bit-exact ports of the CL libraries and of the oracle curve, proven on the shared vectors |
| Routing | `pools/router.rs`, `pools/calldata.rs` | Route search up to 3 hops over pools, the vault float and launchpad markets, single path; builds and simulates router calldata; `/v2/routes` |
| Vault leg | `pools/vault_leg.rs` | Signs payer-bound vault quotes for router routes with the existing quote-signer key |
| Launchpad leg | `pools/launchpad_leg.rs` | Quotes launchpad markets through their quoter surface |
| Liquidity | `api/liquidity.rs` | Add/remove quotes, single-sided splits, positions |
| Seeding | `pools/seeding.rs` | The migration plan from vault balances and oracle prices (§7.2) |
| Indexer | `pools/indexer.rs` | Pool events into the engine database for history, charts and positions |
| Monitoring | `pools/monitor.rs` | Oracle age, modes, cap use, solvency (manager balance ≥ reserves + claims + protocol fees), a reference re-quote of sampled swaps, alerts through the existing operator surface |
| v1 | unchanged | Vault quoting, orders, settler, reconciler, ledger |

Its breakers stay for v1; for pools the equivalent protections are on chain (modes, caps, bands), and the engine only
monitors and alerts. The v2 route API applies the $100K order ceiling to what it quotes (the owner's 2026-11-27 figure); on
chain, trades are bounded by the pool caps.

### 5.4 Launchpad markets: a routing source

The launchpad (`0x1017`) is the only AMM with liquidity on the chain (51 USDL-quoted markets). Its router
surface (`0x78FB…C6e4`, 51 bytes of forwarder code) exposes `buy(pool, usdlIn, minOut, deadline)` and
`sell(pool, tokenIn, minUsdlOut, deadline)`, and its quoter `quoteExactInput`. EvoRouter's LAUNCHPAD hop takes USDL or a
launched token from the manager and hands it to `LaunchpadAdapter`, which approves the surface for exactly the amount,
calls `buy` or `sell` with a per-hop minimum (optical hooks may reduce the priced input) and returns the
proceeds for settlement. Exact-in only, because the
launchpad quotes exact-in only. Graduation from the launchpad stays off; anyone may open a permissionless EvoSwap pool
for a launched token.

---

## 6. SID: the two-contract fact

The legacy ERC-20 proxy `0x21f7…8fEe` holds the entire supply (458,859,517.886864 SID) and is what EvoVault lists and
holds; the bank-denom pointer `0x7168…00E6` is what the spot registry binds to feed market 12, with supply 0; the
v6.12.0 holder migration ran and attributed nothing.

| Option inside Sidiora's control | Moves balances or changes the chain | Verdict |
|---|---|---|
| A. Key SID by the held face `0x21f7` in EvoSwap's registry, bound to market 12 | No | **The design's assumption.** It is what users hold and what the vault already prices with market 12 |
| B. Rebind the network's spot registry to `0x21f7` by governance | Chain state, no balances | Optional stage-2 step on the owner's decision; makes the network's own token list agree with EvoSwap's |
| C. Finish the legacy-to-`usid` migration with a real holder snapshot | Every holder's balance, binary upgrade | Not assumed; gate on the owner's decision. If done, SID pools are re-keyed: new oracle pool on the new face, LP moved by `migrate`, registry rebound |
| D. Upgrade the legacy proxy into a pointer face of the bank denom | Token-admin upgrade, implicit migration | Not assumed; gate on the owner's decision, same re-key plan as C |

The registry refuses `0x7168` as SID for oracle pools; a permissionless pool on it is possible (it is just a token) and
is shown as unverified.

---

## 7. Migration from today's vault to pools

### 7.1 What has to move

The vault held at block 50,494,067: PAX 590,740; SID 1,855,151; USDL 2,252,659; USDC 99,856; USDT 99,993 (about $4.27M at
index; the ruling's figure of about $6.75M is at 2026-11-20 prices). The only exit is the owner's `withdraw` to the
treasury; a different treasury needs
`proposeTreasury` and two days.

### 7.2 Stages and gates

Every step that deploys, moves funds or changes the chain is a gate on the owner's decision (**G**). Nothing in the packs crosses
one. G0, starting the goal-2 runs, precedes all of them.

| Stage | Work | Gate | Rehearsal first |
|---|---|---|---|
| M0 Build | Both packs to their closing gates | — | — |
| M1 Localnet | Deploy and drive the whole first-of-kind set (§7.3) on a paxd localnet in the run | — | in-run |
| M2 Mainnet-state check | `paxd applycheck` of the M1 transaction set on a copy of mainnet state with the mainnet leader and follower binaries; report to the owner before any send | **G1** (uses node data and binaries) | M1 |
| M3 Deploy | `Create2Deployer`, `EvoTokenRegistry`, `OracleAdapterV1`, `OracleCurveV1`, `EvoPoolManager`, `EvoRouter`, `EvoQuoter`, `PositionManager` from Sidiora's deploy key, behind the confirmation value and pinned reviewed digest (EvoSwap's deployment discipline); roles to the Sidiora Labs keys the owner names; deployment record and verifier | **G2** | M2 passed |
| M4 Smoke pools | Create the four oracle pools and seed each with a small amount from the treasury; the engine runs `/v2` in shadow mode beside `/v1` and logs what each pool would have quoted for a week | **G3** (real funds) | fork test of the same calls |
| M5 Vault withdrawal | Owner `withdraw` 95% of each asset from EvoVault to the treasury the owner names (a new treasury needs `proposeTreasury` and two days); the vault keeps 5% as the `/v1` float; caps re-set with `setAssetLimits` to the float | **G4** | fork test |
| M6 Seeding | Proportional deposits planned by the engine from the then-current balances and oracle prices; LP shares to the treasury | **G5** | the planner's dry run against chain state |
| M7 Clients | Engine with `/v2`, web, SDK and MCP builds deployed | **G6** (deploys) | in-run suites |
| M8 Stage 2 | 2a (G7); 2b and 2d, with 2c when the plan info says so (G8); 2e (G9); then `OracleAdapterV2` and the PAX k = 0.05 change as admin transactions (G10) | **G7-G10** | §4.3 |

**Seeding at block 50,494,067 prices (illustrative; the planner computes the real amounts at G5):** 95% of each asset,
balanced by value: PAX/USDL ≈ 561,203 PAX + 1,330,850 USDL; SID/USDL ≈ 1,762,393 SID + 398,260 USDL; USDC/USDL ≈ 94,863 +
94,863; USDT/USDL ≈ 94,993 + 94,993. USDL left after seeding ≈ 221,000 stays with the treasury; the 5% floats stay in the
vault.

**Other gates on the owner's decision, outside the stage order:** the wallet gateway's signer policy admitting the router as spender
for embedded wallets (the same class as goal 1's attestor policy item); the governance rebind of SID (§6 B); pausing
PECOR's tokens (§5.1); winding down the vault float; switching protention's swap on (standing stop).

### 7.3 First-of-kind transactions: through the follower check before mainnet

Mainnet halted twice on a first-of-kind transaction (the first `bindLayerX`; the first contract creation of the gas
station), and the standing rule is that no new transaction kind reaches mainnet before a non-sequencing node has applied
it on a copy of mainnet state with the mainnet binary. What has run on mainnet already: EvoVault's
deployed bytecode (byte-identical to the local build) contains, by a linear sweep of its runtime code, 2
TLOAD, 6 TSTORE and 1 MCOPY opcode, and its
lock runs TLOAD/TSTORE on every settlement, so transient storage has executed in its 189 settler transactions (whether
the MCOPY site executed is not established). What has not: a 24 KB CREATE, the CREATE2 opcode, a contract calling
`swapWithQuote`, a contract calling the launchpad surfaces, a 0x1020 read inside a callback, ERC-6909 movements, and
multi-hop netting. The M1/M2 set exercises each: manager deploy; factory deploy and a CREATE2 hook deploy; an unlock
with transient deltas and an MCOPY site; PAX `msg.value` settle and pointer `take`; oracle pool creation, first deposit,
swap in each mode the feed allows; a three-hop route; a vault leg; a launchpad leg; CL mint, swap across ticks, collect;
claims mint, transfer, burn; protocol-fee collection.

---

## 8. Engine API, SDK, MCP and web

- **Engine `/v2`** (shapes in the contract member): `GET /v2/tokens`, `GET /v2/pools`, `GET /v2/pools/{id}`,
  `GET /v2/pools/{id}/history`, `POST /v2/routes`, `POST /v2/liquidity/quote`, `GET /v2/positions/{owner}`. Same error
  envelope; new codes `NO_ROUTE`, `POOL_NOT_FOUND`, `ROUTE_EXPIRED`, `ORACLE_UNAVAILABLE` appear only on `/v2`.
- **SDK** `@evoswap/sdk` gains a pools module: the `/v2` client, router calldata encoding and its own re-check of the
  engine's transaction (as `selfSubmit` does for the vault), liquidity builders, positions and token tiers. v1 unchanged.
- **MCP** gains `evoswap_pools` and `evoswap_route_quote`, and `evoswap_route_swap` that sends a router transaction
  through the agent wallet's send route; the signing guard admits only the configured router with a decoded route whose
  recipient is the agent wallet and whose value is within the existing ceilings ($100 per swap, $500 per day, valued
  from the Paxscan feed). Liquidity tools stay off for agents. v1 tools unchanged.
- **Web**, on both interfaces (DesignX desktop, Konsta phone) within EvoSwap's finish standard and goal 1's unified
  shell: the swap form quotes `/v2/routes` and shows the route, per-hop fees and an oracle-mode notice; tokens reached by
  EvoSwap pools no longer use goal 1's wallet-core router, which stays for anything else; new pages for pools, pool
  detail, liquidity (oracle shares and CL positions), pool creation, and a positions section on the wallet page.

---

## 9. Security design

### 9.1 The trust model, stated plainly

Sidiora Labs operates the chain's single sequencing leader, the validators and sidecars that make the feed, the
upstream market data, the pools' admin keys, the treasury and the admin keys of SID, USDL, USDC and USDT. Traders and LPs
rely on Sidiora not to misprice, censor or reorder. That is the model, not a risk to be engineered away. The contracts
are built so that a mistake (a wrong parameter, a stalled or wrong feed, a bad hook, a rounding edge) is bounded:
parameter bounds in code, caps, bands, FALLBACK, the hook allow-list, internal reserves, and withdrawals that nothing can
block.

### 9.2 Invariants (property, fuzz and invariant tests)

| # | Invariant |
|---|---|
| I1 | After every `unlock`, every transient delta is zero and the non-zero count is zero |
| I2 | Solvency: for each currency, the manager's balance ≥ Σ pool reserves + Σ claims + protocol fees |
| I3 | No value beyond the quote: a swap never pays more than the fee-adjusted curve quote for the state, round and mode; within one round a round trip X→Y→X returns at most the input; n split trades return at most the single trade within n units |
| I4 | Monotonicity: output increasing and concave in input; marginal price non-decreasing in base bought; fee ≥ floor |
| I5 | Rounding: out down, in up, references toward the pool; per-operation error ≤ 1 unit; no sequence of operations (dust balances and repeated tiny operations included) favours the caller |
| I6 | Curve safety: reserves > 0 for k > 0; marginal price inside the band after any trade; \|q̃\| ≤ q_max after any trade that raised it; at k = 1 equals constant product on the virtual reserves exactly |
| I7 | Oracle discipline: no fresh-depth trade when a > a_fresh; FALLBACK on every failed check; accepted round times never decrease; a missing read never passes |
| I8 | Liquidity: proportional add then remove returns at most what was added and at least that minus rounding; NAV per share does not fall under fee-paying flow at a fixed oracle; withdrawal succeeds in every mode and pause |
| I9 | Hooks: a hook without allow-listed return-delta rights changes no balance; removal succeeds when a hook reverts or burns its gas; only the manager calls hook callbacks; no re-entry into the operated pool |
| I10 | PAX: `msg.value` is credited once and only as the pointer currency; `address(0)` is never a currency |
| I11 | CL: the v3 tick-crossing and fee-growth invariants (liquidity net sums to zero across initialised ticks; fee growth inside never decreases) |
| I12 | Reference equivalence: Solidity, Rust and Python agree bit for bit on the vector corpora |

Foundry profiles in `pools/foundry.toml`: `gate` (fuzz 2,000 runs, invariants 64 runs × depth 64) for task gates,
`deep` (fuzz 10,000, invariants 256 × 128) for wave gates, `release` (fuzz 50,000, invariants 1,000 × 128, as EvoVault's
default) for the closing gate; seeds pinned (`--fuzz-seed`).

### 9.3 Formal-ish maths, reference and differential tests

- `pools/docs/oracle-curve-math.md`: definitions, the closed forms with their derivation (the target root uses
  (1 − 2k)² + 4k(1 − k) = 1), and the lemma list (monotonicity, concavity, the k → 1 limit, the crossing split,
  rounding bounds), each lemma mapped to a property test.
- **Reference model** (`tests/evoswap/pools/reference/`, Python standard library only): `pmm.py` (normative integers),
  `ideal.py` (exact rationals with `fractions`, used to prove rounding direction and bound the error), `cl.py` (bit-exact
  TickMath/SqrtPriceMath/SwapMath and a tick-crossing swap), exhaustive checks on small integer grids, and
  `gen_vectors.py` with pinned seeds.
- **Vectors** (`tests/evoswap/vectors/pools/*.json`, schema in the contract member): read by Foundry tests through
  `vm.readFile`, by engine tests, and by the stage-2d Go precompile's tests. `ffi` stays off, so the vectors are the
  differential medium. The committed corpora (2,000 cases per primitive, 500 liquidity cases and 500 multi-step
  scenarios) keep the repository small; the wave and closing gates regenerate ten-fold corpora from the same pinned
  seeds into an ignored directory and run the same tests on them.
- **Fork tests.** The node keeps only about 100k blocks of history, so pinned-block forks expire within a day,
  and Foundry cannot execute Paxeer precompiles. In the tasks, fork-lite tests use token doubles that reproduce the
  measured behaviours of the five assets (6 decimals, EIP-2612 on SID and USDC, return values, the pointer's single
  native balance) and drive `0x1020` from a feed replay fixture shaped on the measured cadence (5 s steps, ages of 1-6 s,
  a 3-hour stall, 29 pauses in 12 hours). End-to-end drivers run on a local chain with chain id 125 and the doubles
  installed. The real token code, the real precompiles and a latest-block fork run in M1 (paxd localnet) and M2.

### 9.4 Audit-relevant risks and designed mitigations

| # | Risk | Mitigation |
|---|---|---|
| 1 | Wrong but fresh feed (a sidecar or upstream fault) | V4 mark and V6 self-consistency checks, V5 jump confirmation, full memory under one-way flow, q_max, caps; stage 2b dispersion. Loss bounded to the S5 order |
| 2 | Stale-oracle arbitrage | Age-scaled depth, σ√age fee, AGING caps, FALLBACK past 15 s; stage 2c and 2a shrink the age |
| 3 | Feed liveness | FALLBACK trades on; nothing halts on its own |
| 4 | Rounding and precision (Balancer v2, Bunni, KyberSwap, Cetus) | One rounding rule, normative reference, bit-exact vectors, dust and repeated-operation fuzzing, verbatim CL libraries |
| 5 | Donation and share inflation | Internal reserves, no donate on oracle pools, dead shares, creator-only first deposit |
| 6 | Hook faults and re-entry (Cork, Trail of Bits' seven classes) | No hooks on oracle pools, allow-list for balance-changing powers, suspension on revocation, non-blocking removal, per-pool re-entry lock, audited base hook |
| 7 | Fee-on-transfer and rebasing tokens | Credit of measured arrivals; rebasing unsupported; refused for oracle pools |
| 8 | PAX double representation | Pointer as the only PAX currency; `msg.value` multiples of 10¹² credited by measured pointer delta |
| 9 | Router approvals and calldata | Exact approvals or permits; per-route minimum and deadline; external calls only to the vault and launchpad surfaces configured at deployment |
| 10 | Vault leg replay | Quote id bound to the payer and salt; vault band, caps and single-use quote ids |
| 11 | Launchpad leg | Per-hop minimum; exact approval; the surface addresses checked by code hash at deployment |
| 12 | Code size and deployment | Size gate; own CREATE2 factory; deployment record with code hashes; first-of-kind set through the follower check (§7.3) |
| 13 | Admin powers | Operator-trust model (§9.1); no role moves reserves or claims or blocks exits; parameters bounded in code |
| 14 | Just-in-time liquidity | `MinAgeFeeHook` on CL pools; oracle-pool deposits earn pro rata and land in arrival order |
| 15 | Correlated failure with perps (same feed) | The pools' own checks and caps bound their loss independently |
| 16 | Stage-2 consensus changes | Plan-gated, determinism tests, `applycheck` across the three forms, release procedure, the owner's decision |
