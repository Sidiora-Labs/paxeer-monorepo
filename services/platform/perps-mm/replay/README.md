# Perps replay lab

Offline package E for chain 125, BTC market 0, one synthetic house, venue
0x1015. There is no network client, signer, account key or trade authority.
Run from this directory after building the two native archives and exporting
LIBRARY_PATH as in ../README.md. The module repeats the simulator's Go
replacements and uses the existing module graph.

## Reproduce

Use a fresh private output directory. The recording, frozen manifest and
reports are separate files. Use the same fixture directory names for the
example regime calendar.

```sh
go build ./... && go vet ./... && go test ./...
go build -o "$LPW_OUT/lab" ./cmd/lab
cd "$LPW_OUT" || exit 1
for name in proof calm jump; do
  "$PWD/lab" record "$name" "$name" &&
  "$PWD/lab" plan "$name" "$name/manifest.json" &&
  "$PWD/lab" run "$name" "$name-report" || exit 1
done
"$PWD/lab" sensitivity proof proof-sensitivity
```

The original proof uses sim.RecordProof unchanged. The two 24-hour tapes
use 6,001 snapshots at 14,400 ms spacing, a deliberately sparse synthetic
clock. Day(false) has alternating market takers and a same-price peer.
Day(true) jumps from 60,000 to 66,000 at height 3,061 and adds a burst of
market buys. The simulator's symmetric example uses two $25 quotes per
side at 10 and 20 bp. The CLI calls it every 10 blocks for the short
fixture and every 180 for a day, holding between refreshes. Idle submits
nothing. These are diagnostic schedules.

The journal is canonical MMJ/1. Verify needs its sibling scenario.json
because the journal hashes the unsigned requests. It reconstructs the
opening checkpoint from the empty simulator seed, applies the original
house script through the strategy callback in its original slots, reruns
every other input and compares every canonical entry including headers,
receipts, checksums, portfolio, attempt times and links. A frame hash also
commits to the full sim.Frame including positions and terminal orders.
Every verified line ends with one LF. An invalid link, missing sidecar,
gap, orphan branch, unexplained checkpoint or unbound target fences the
experiment. Use a canonical export after recovery. An unknown opening
cannot be substituted with a latest-state snapshot.

Read incumbent.json, symmetric.json and idle.json. Differences names
checkpoint residuals, Orders contains house deltas including partial and
terminal transitions, Attempts contains included and reverted calls,
Fills contains exact base and signed fees. Points records the position,
bases, collateral, equity, depth, mark, fair, cancels and cumulative
earnings at each checkpoint. A successful program exit means the
experiment completed. Each gate has its own Pass and Evidence.

## Counterfactual contract

Only accepted house calls are scheduled. Other historical instructions
remain in their recorded order. Price submissions retain their clocks.
The keeper redoes matching, fees, funding, margin and EndBlock. A different
book can change the mark, fills and subsequent admissions. Historical
prints are outcomes. Other traders do not react. Responses to a changed
spread, missed fills, latencies of unsent calls and future flow cannot be
known. Supply a distinct synthetic scenario to study responsive flow.

| Hook | What its provider supplies |
| --- | --- |
| Hooks.Strategy | sim.Strategy on a detached, committed lagged frame, live and waiting orders only. Return unsigned BTC calls or an error. Bind replacements to committed IDs or unique placement labels. The runner pins the account. |
| Hooks.Veto | Risk callback on the same observation and proposed bundle. Return an empty reason to allow it or a reason to suppress the whole bundle. Errors stop the run. Keep any required pending reservations in the adapter. |
| Hooks.Transport | Offline scheduler taking a detached observation, approved call and proposed block delay. Return total nonnegative inclusion delay, optional explicit nonce and error. A gap remains pending. This callback never sends anything. |

Use fresh hook state per run. Missing veto means no risk controller. Lag
adds committed observation blocks. A submission after frame h can first
land in h+1. Measured delay counts blocks from the send slot, including
zero. The seeded empirical sampler uses only earlier house inclusions
through the training cutoff. The report preserves milliseconds and
congestion alongside blocks. Fallback is used without samples. Extra adds
0, 1, 3 or 10 blocks. Queue ahead/behind puts the house before/after the
other arrivals in that block, which also brackets cancel races. It never
jumps an earlier resting order. Price then venue sequence decides FIFO.
LevelQueue is a separate bound for aggregated data. Never feed historical
volume into a keeper replay. Order labels survive changed IDs. Literal
external cancel/execute targets must resolve to same-account placements.
Unresolved position links are rejected.

## Scorecard and acceptance

Base, prices and USD are integer atoms at 18 decimals. Collateral is USDL
at six decimals. Funding words in Points use the keeper's two's-complement
encoding. Ratios and time means are exact rational strings. Width is
20,000 times ask minus bid divided by their sum. Depth uses actual
remaining base times limit within inclusive 10/25/50/100/200 bp bands
around fair or public midpoint. Keys identify reference, participant,
band and side. A missing midpoint has no midpoint sample. Duration is the
interval to the next committed state. Unknown service earns zero. Pauses
remain scheduled and are excluded from eligible time. The terminal point
has zero duration.

Ordinary fills see the last committed operator index, synthetic fills the
new index. A maker buy has positive sign. Selection uses the latest valid
observation at or before each horizon, records its age and cross-day flag,
and censors unavailable futures. Gross and drift divide by pre-fill fair.
NetFeeBP subtracts the signed fee once. Markouts never enter earnings.
Count a transaction sweep once. Half-life starts strictly above one
quarter of CapBase and ends at half the initial absolute position or a
sign crossing. Open excursions are censored.

The independent cash ledger settles signed position cost at each fill
and the keeper sweep mark, floors each USDL credit and rounds each debit
up. Fair P&L moves old inventory before each fill, credits signed base
times fair minus fill price, then carries new inventory. Add posted and
still-accrued funding and subtract signed fees once. Keeper collateral is
mark based and includes settlement rounding. Net is before unpriced gas
and terminal unwind. GasWei and UnpricedCalls make this gap explicit.

Freeze copies the time split, stage, bands, amounts, material cohorts,
seed, clocks, confidence method and thresholds. Its SHA-256 travels with
each report. Change a tuned version only with a fresh untouched period.
FixturePlan deliberately uses short illustrative splits. Partition purges
labels reaching the next partition. The holdout alone determines window
and service gates. Windows use nonoverlapping UTC quarters, exact elapsed
milliseconds and nearest ranks. Missing samples cannot earn the gate.
Closed periods suspend evaluation. Two measured failures roll back to a
declared safe predecessor or pull. Review applies safety and hold-only
stops independently. Neither elapsed time nor a single fill approves a
larger step. Missing evidence fails closed. No aggregate score is used.

## Specification trace

Each row covers the consecutive sentences described in its first column,
in specification order. Test names without a package prefix are local
unless the function is in sim or contract. Partial rows identify what the
fixtures cannot establish.

| Section and sentence subjects | Executed function | Test or explicit gap |
| --- | --- | --- |
| 9.1 clock and observation queue, remove direct mark writes, real keeper/feed/precompile/EndBlock | sim.NewCaptureDriver, sim.Driver.Step, engine.decide | TestParityAndQueue, sim.TestFeed, sim.TestFundingFeedback. Local revision only |
| ABI and units, projection versus simulation, V1-7 fixture semantics | contract.Venue, recorder.Reduce, Verify | contract.TestABIParity, contract.TestSeed, TestMismatch |
| Entry units, lot floor, min/max, ticks, enabled, leverage, fees, 9.60 versus 10.20 | sim.venue.apply, contract.MarkedUSD | sim.TestGoldenMinimum, sim.TestDisable, contract.TestLegacyBTC |
| Type and TIF matrix, generic collateral, limit trigger | sim.Call.encode, venue.apply | sim.TestAdmissionMatrix, sim.TestGoldenPartialCancel |
| Cloid scope and slots | venue.apply | sim.TestLiveCloid, sim.TestSlots |
| Price and sequence, smaller base, resting price, equality, self-cross, rollback | sim.Driver.Step | sim.TestMatchingPriority, sim.TestMatchingPostOnlyFOK, sim.TestMatchingSelfTrade, TestParityAndQueue |
| Bounds, FOK and zero, IOC residue, GTC exhaustion and both fill-cap branches | venue.apply | sim.TestMatchingSlippage, sim.TestFillCap, sim.TestMatchingGolden |
| Expiry, equality, budget, trigger priority and resting IOC/FOK, reduce-only and siblings | venue.endBlock | sim.TestPostOnlyExpiry, sim.TestExpiryBudget, sim.TestTriggeredLimit, sim.TestReduceOnlyStale. No separate sibling matrix here |
| Within-block race, nonce gaps, charged reverts | sim.Driver.Step, ledger.consume | sim.TestCancelRace, sim.TestNonceGap, TestParityAndQueue |
| Transaction then MidBlock then nine steps, synthetic receipt | sim.Driver.Step, CaptureDriver.Step | sim.TestProof, TestParityAndQueue |
| Priority variants, no future reads, sequenced versus committed | engine.decide, replace | TestParityAndQueue. Sequencer mode remains unknown |
| Quorum, timestamp, outliers, power, both age boundaries, changes, stale and absent feed | venue.midBlock | sim.TestFeed, sim.TestAge |
| Both mark medians, fallback, clamp, basis time weight and own-book effect | venue.midBlock, venue.endBlock | sim.TestFundingFeedback, sim.TestFeed. No additional EMA golden here |
| Fourteen days, both roles, venue once, thresholds, share replacements, equality, UTC and rounding | venue.apply | sim.TestFeeDays, sim.TestFeeThresholds, sim.TestRebateShare. No separate fee-account depletion proof here |
| Paid gas on reverts | ledger.consume | sim.TestCancelRace. No priced gas in these captures |
| Position bases, keeper equity, IM, both resting sides, admission, fees, tiers, reduce-only and fill-time risk | venue.snapshot, ledger.consume | sim.TestPositionFlip, sim.TestMarginTier, sim.TestReduceOnlyStale |
| MM, tier deductions and $1M boundary, withdrawal, OI changes and cap | venue.snapshot, venue.apply | sim.TestMarginTier, sim.TestOI, sim.TestCapReduction. No independent withdrawal sweep here |
| Funding sample times, impact, insufficient fallback, premium, zero index, mean and caps | venue.endBlock | sim.TestFundingFeedback, sim.TestPausedStaleFunding |
| Initialization, elapsed hours, signed details, rounding, example payments, no proration, stale and paused | venue.endBlock, keeper.FundingOwed, ledger.total | sim.TestGoldenFunding, sim.TestMultiHourRounding, sim.TestPausedStaleFunding, TestProfit. No independent getFundingDetails parity here |
| Pause, stale close paths, protective triggers and disabled markets | venue.apply, venue.endBlock | sim.TestPause, sim.TestReduceOnlyStale, sim.TestStopWhilePaused, sim.TestDisable |
| Dust and stale liquidation, ordinary close, slice size, minimum and cooldown, full close | venue.endBlock | sim.TestGoldenSlices, sim.TestProof. Dust and stale account matrix incomplete |
| Backstop versus public liquidation, insurance, deficit, ADL ranking, profitable leg and continuation | venue.endBlock | sim.TestInsuranceClose, sim.TestADLPreviousMark. No full continuation or loss-allocation campaign here |
| 9.2 trusted opening, full hidden state | opening, sim.NewCaptureDriver | TestParityAndQueue. Empty synthetic seed only |
| Sanitized ordered failures, reconcile first, compare decisions at observation time | incumbent, engine.compare, ledger.consume | TestMismatch, TestParityAndQueue, sim.TestProof. Scripted incumbent only |
| Gaps, latest-only, missing requests, links, prospective restrictions | Verify, relabel | TestGap, TestMismatch, TestLiteralRebinding. Reject incomplete segments |
| Remove house and dependent cancels, remap IDs, rerun external calls, fills as outcomes | replace, relabel, sim.Driver.Step | TestLiteralRebinding, TestParityAndQueue. Fixed external response |
| Level join, aggression, consume once, cancellation extremes and fitted fraction, touch, missed and adverse fills | Join, LevelQueue.Apply | TestLevelBounds. Fraction is supplied, no fitted live model |
| Joint delay, age, congestion, added blocks, cancel races, nonce, lost acknowledgements and restart | engine.decide, Hooks.Transport, lab sensitivity | TestMissingDelay, TestParityAndQueue, sim.TestCancelRace. Marginal block draws only. Sender faults require transport adapter |
| Chronological warm-up, 30/7/14, purge and past-only fits | Freeze, Partition, Verify | TestFreeze, TestParityAndQueue. No full historical span |
| Pair days and seeds across challengers, intensity including zero fills, identification, AS/GLFT parameters, centre and width, exclusions | Tape.Run, Frozen.Bootstrap | TestPaired. Quote engine supplies fitted challengers. None admitted here |
| 1,000 paths, synchronized resampling, shock list and precedents, worst and tail, remaining inventory | Day, Tail | TestTail. Two deterministic days only. Risk package must supply full stress paths and exit envelope |
| Correctness gate, injected controls, liquidation, limits and jumps | Report.finish, Verify, Review | TestGap, TestMismatch, TestReview. Missing risk proof fails |
| Destination presence, band, dollars, misses, scheduled comparator, p99s, drain and capacity | Windows, Window.evaluate, Report.finish | TestWindows, TestScorecard. No capacity or drain evidence |
| Episodes, sweep counting, predictions, paired profitability and incremental variants | Measure, Report.finish, Frozen.Economics | TestMarkouts, TestPaired. Missing predictions, exit costs and optional variants fail |
| Dry duration, reads, comparison, hours, sessions, injected controls, continuity, divergence and inclusion limits | Report.finish | No chain evidence. Gate fails |
| Minimum approval, levels, watch cadence, execution checks and freeze | Report.finish, Review | TestReview. No owner approval or trading path |
| BTC scale, times, episodes, by-side markouts, grid, paired additions, clean steps, tightening, confidence, destination and subsequent tiers | Report.finish, Windows | TestWindows, TestReview. No authorization or scaling implementation |
| ETH after BTC, joint days and correlated tests, A/S/T ordering, cycles, hedge, N off and rechecks | Report.finish | BTC only. All expansion gates fail |
| Cold minimum conditions, credible costs, missing evidence, trial versus destination, hold-only stop | Freeze, Review | TestFreeze, TestReview. No timing bounds or pilot |
| Subminimum clips, pilot retention, equivalent sizes, disabled levels, no trades, fresh holdout, no hold promotion and dry comparisons | Report.finish, Partition | TestFreeze, TestReview. External stage approval and dry decisions absent |
| Immediate safety, frozen periods, cohorts, samples, clocks, confidence, clean definition | Freeze, Review, Windows | TestFreeze, TestReview. Quality alone cannot establish safety |
| UTC quarters, eligible blocks, seconds, bands, size, cancels, intermediate and destination thresholds, nearest rank | Window.add, Window.evaluate | TestWindows |
| Empty metrics, closures, missing state, consecutive failures, predecessor, immediate trips, missing proof and no relaxation | Windows, Review | TestWindows, TestReview, TestFreeze |

## Before read-only dry mode

Obtain canonical complete capture and restore of pre-period keeper,
pricefeed, pending and fee-window state. Verify deployment settings and
receipt order, reference availability, clock errors and gas. Acquire
untouched days, empirical timing and exit costs, cohort prediction
intervals and incident/control evidence. Run all required challenger,
stress and terminal-exit comparisons. Reconcile actual incumbent decisions
against identical observations. A separate read-only process must prove
every head, failover, stop, restart, rollback and veto over the required
additional days. No deployment or change to the existing maker follows
from these synthetic reports.
