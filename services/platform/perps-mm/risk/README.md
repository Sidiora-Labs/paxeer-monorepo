# House risk for 0x1015

Offline Go package F. One account, no I/O, no signing or execution. The
risk code uses the sibling contract and reference packages. Only the keeper
tests need sim, the root module, its replacements and the native archives.

## Run

Build the two archives with the commands in ../sim/README.md. Include
the root Go dependencies, tools Makefile includes, programs vendor tree,
services/agent and services/interop path dependencies and the generated
address table in spec/layerx-merge/contracts in sparse checkouts. From here:

```sh
export LIBRARY_PATH="$LPW_OUT/c-archive:$LPW_OUT/target/release"
go build ./... && go vet ./... && go test ./...
go test -count=1 -v -run 'TestKeeper|TestCapitalWaves|TestFailedWaveFrame'
```

## Reader and sender contract

1. Supply one complete immutable observation per event, including timer
   events. Pin the hash, writer epoch, clock and earliest invalidation in
   ExpiresMS. Complete attests to ledger, event history, opening anchors,
   parameter and account coverage, including disabled markets with risk.
   Amount is signed raw 18-decimal USD, price, leverage or base. Units(1)
   constructs one whole unit. Use contract.USDFromCollateral for USDL6.
   Rates are bp unless explicitly PPM. Durations and times are ms.
2. Supply economic equity and comparable anchors net of transfers, including
   all actual expenses. PositiveGains and PositiveCarry are sums of positive
   components already in unrealized and funding. Debits, ExitReserve and
   Backstop are disjoint additional amounts. Available is free after existing
   order and withdrawal commitments. Keep gas and off-venue balances separate.
   Assigned is confirmed incremental forced base. Express uncertain transfers
   as additional possible orders. Pass every executable remainder once, with
   confirmed identity only when proven. For triggers supply a conservative
   execution bound as Limit. Cancel requests never free a reservation.
3. Use Market.ApplyReference on the verified reference result and session.
   Evidence attests to live grid, fee, delay, upper unwind, basis, gas, gap,
   session and depth measurements. Use the weaker side, excluding house and
   lost provider, for both current and historical route capacity. Hedged
   denotes a separately approved route, never collateral credit. All ordinary
   openings require Approved and a positive stage. Run Estimate on aligned,
   continuous healthy returns. Leave missing series absent. Events.Before is
   the last positive pre-window cap. Retain original execution identity and
   time across confirmation, both recent blocks and any episode beginning
   before the window. Attempts includes unresolved incidents and intervening
   successes in order. Archive cleared incidents outside this input.
4. Persist Decision.Locks with the frame. CarryForward applies the previous
   committed checkpoint before the next reduction. Supply independently
   reviewed new-day and session enrollment flags, including FrozenUnits floored
   to lots. Call Recover per cause with continuous clearance and that cause's
   metrics. Preserve audit evidence and restart promotion at quarter scale.
   A retired lock remains fenced. Only the integration layer can attest to
   cancellation finality, operator review, technical recovery and a fresh
   enrollment. Do not feed a rejected hypothetical book back as a real stop.
5. Call Veto(Defaults(), frame, proposal). Approved is parallel to Place.
   Zero means omit. Use RequestUSD for the exact approved lots. Level is
   zero-based. Proposed wire fields are limit, 1x, post-only except explicit
   exit IOC. ID identifies the client order, Replaces names the incumbent.
   Follow Cancel and Controls even for an empty proposal. Widen, NoLean and
   StressWidth instruct the price engine. PlanExit gives an instruction to
   propose back through Veto. It never frees inventory. Revalidate Valid
   immediately before use and commit the entire reservation against the
   unchanged frame version. Discard on conflict, expiry, partial execution or
   any change. SHA-256 binds the inputs and output, with no authentication role.

## Rule coverage

| SPEC rule | Implementation | Executable example |
|---|---|---|
| 5.1 keeper equity, positive components, charges, capital and loss anchors | capital, CarryForward | TestEquityAndIntervals, TestCheckpoint |
| 5.1 both versions, cancellations, triggers, forced inventory, endpoint shocks and frozen lots | Reduce, reserve, finish, capacity | TestEquityAndIntervals, TestReplacement, TestCheckpoint |
| 5.1 marked OI, verified base, depth, slots and tiers | goodOI, capacity, checked, Controls | TestConfigAndReference, TestKeeperPrefixes |
| 5.1 overlapping groups, missing signs, beta, components and shrunk covariance | Estimate, groups, Interval.weight | TestGroups, TestFailedWaveFrame |
| 5.1 both margins, turnover, fees, basis, survival and prefix checks | reserve, shock, admit | TestEquityAndIntervals, TestKeeperPrefixes |
| 5.2 market inventory, loss and precedence | Controls, Control.impose | TestLadder, TestZeroAndExit |
| 5.2 group gross and factor, account gross, net, IM, MM, distance, losses and collateral | accountRules, Controls | TestLimits, TestLadder |
| 5.2 priority, whole lots, one-leg acceptance, overlap and atomic binding | batches, admit, Veto, Decision.Valid | TestDigestAndPairs, TestReplacement, TestKeeperSameFlow |
| 5.2 single, common, independent, factor, history, joint and severe shocks | stress, shock | TestShocks, TestFailedWaveFrame |
| 5.2 liquidation threshold and tier breaks | distance, Market.mm | TestDistanceTier |
| 5.2 first observation, rolling side totals, adverse blocks and acknowledgements | EventTrip, ReliabilityTrip | TestEpisodes, TestReliability |
| 5.2 cause-specific release, technical reset, supervised exit and retirement | Capture, Recover, CarryForward, PlanExit | TestRecovery, TestCheckpoint |
| 5.3 nominal scenarios and failed replacements | CapitalWave, Wave.Cents, stress | TestCapitalWaves, TestFailedWaveFrame |
| 5.4 minimum reducible, no crossing flat, passive first, IOC, time and dust | remaining, incompatible, PlanExit, admit | TestZeroAndExit, TestAges |
| 5.4 hold substitution, single use, review and lost exit | capacity, trialBook, shock, CarryForward | TestTrial, TestZeroAndExit |
| 5.4 optional hedge defaults off | capacity, shock | TestTrial, TestShocks |

## Policy choices and bounds

Defaults pins the stop sheet and shock parameters. Valid permits only
tightening H, order IM, slots, overlaps, clips and exit distance within the
register. The active exit distances stay positive. Live evidence has no seed
fallback. Invalid input prevents opening. Zero capacity blocks increases even
when the position is still visible. Separately approved, reconciled exits
remain subject to execution and solvency checks.

- "Simulate both sides filling sequentially." Bound every ordering by charging
  all turnover, both order margins, adverse execution against mark, all opening
  OI growth and no favorable basis. The surviving position is stressed at
  1x alongside the remaining order reserve. This can over-reserve.
- "Test unit weights, estimated betas and adverse sign reversal." Use the
  independent adverse envelope for reversal and shocks, including each
  unknown at unit magnitude. The factor floor is one. Compute sample
  covariance with the common denominator retained, report confirmed USD
  variance and flag incomplete history. Unknowns also form a separate group.
- "Earliest fractional move." Report a conservative lower bound in whole bp.
  Combine adverse loss with enlarged maintenance and close charges, taking
  the largest absolute factor loading per name. This dominates the individual
  directions and can trigger earlier. Search the monotone envelope through
  tier boundaries. A far sentinel means no crossing through the search range.
- "Severe survival" and "prolonged carry." Use 24 capped hours, two losses
  and two entry waves, at least a 20 percent gap, adverse signs and a
  replacement 10 percent haircut. Report overshoots separately. The all-cap
  tier case diagnoses the ceiling vector. Admission tests actual reservations
  including proposed replenishment, never allocates all ceilings.
- "Within each priority." Rotate markets and treat a market-level pair as
  one sizing unit. Bisect a common integer denominator covering both lots.
  Check both individual legs and the pair. A lone confirmed replacement may
  proceed. A new unmatched leg is omitted. At equality with an exposure
  ceiling refuse increases. Loss scenario ceilings permit equality.
- "Suppress contributors." Freeze group additions conservatively. At a
  directional inventory restriction all new exits require enforcement. An
  existing compatible reducing order still consumes reducible base.
- "Resetting a latch restores no permission." Qualify technical health
  independently, then require continuous cause-specific release evidence.
  Keep a bilateral block when recovery lacks a safe direction. Never infer a
  fresh hold decision from a day boundary. Use the worse fivefold short
  envelope for both sides including turnover. Price external hedge loss with
  zero offset. No external hedge execution is part of F.

## Numerical checks

| Capital | Flat IM | Sweep | Raw loss | Sweep cost up | All overlaps up |
|---|---:|---:|---:|---:|---:|
| 100000 | 6280 | 3140 | 680 | 893.63 | 1259.80 |
| 500000 | 31400 | 15700 | 3400 | 4468.14 | 6298.97 |
| 1000000 | 62800 | 31400 | 6800 | 8936.28 | 12597.93 |

The sizing table charges one swept side. The full-book test also charges
opposite turnover, giving 908.857 and 1274.896 USD at one unit. The first
passes with complete independent fixture histories. Without history the
pooled unknown group exceeds 750 USD. The second fails the joint loss
test even though sufficient margin remains. These are scenario bounds.
The seeded keeper tests exercise committed prefixes on synthetic BTC flow
and do not establish network latency or a finite worst loss.
