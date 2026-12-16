# Offline house quote engine

Package G accepts one verified market frame per decision and emits passive
intentions for the joint veto. There is no sender. The caller owns the
committed snapshot, reservations, clock, calendar, evidence and journal.

## Reproduce

Build the two static archives as in [the simulator](../sim/README.md).
Use Go 1.25.8 with cgo. In this directory run

```sh
export LIBRARY_PATH="$LPW_OUT/c-archive:$LPW_OUT/target/release"
go build ./... && go vet ./... && go test ./...
go test -count=1 -run '^TestSimulator$' -v . | sed -n 's/^.*go:[0-9]*: |/|/p'
```

The last command prints the body of [the comparison](COMPARISON.md).
The local replacements are necessary because Go ignores dependency
replacements. The production package imports only contract, reference
and the standard library. Only the tests import sim.

## Inputs and outputs

- Start from Defaults(id). Load accepts the complete JSON form of Config.
  Validate again after changes. The 18 IDs use contract.Seed and the
  service tier map in config.go. PAX and SID stay closed. Stage and Scale
  start at zero. Use the measured head interval and decision allowance.
  Pin the wire, calendar and reference settings before enabling. Approved
  scale is min(C/100000,10) or a smaller allocation. Call Tighten on each
  transition with the recorded intervals. Destination StageWidth is zero.
- Feed reference.Step outputs, retain the latch and pass economic escalation
  back as a floor on subsequent wakes. All reference prices and PlacedFair
  are exact fractions in whole dollars. All monetary and base Int fields
  use raw 18 decimals. Lots are counts. Position and endpoints are signed.
  Rates are attempts per second. Statistics and bounded parameters enter
  as finite floating point numbers. Price and size calculations convert
  decimal coefficients to exact rational numbers before any rounding.
- Verified certifies a coherent reconciled frame, valid configuration,
  current higher debit fees, measured mixed and removal capacity, complete
  account permissions and session inputs. Evidence expires in Unix ms.
  Supply frozen history, upper confidence costs by side, actual price,
  quantity, regime, age and delay cohort, including full adverse settlement
  in the funding guard. False means unavailable. Use peer bounds only
  with an approved minimum trial. NextUpdateMS stays overdue until a
  replacement aggregate is verified. Settled certifies fresh settlement.
- Mask supplies allowed sides, feasible incremental lots and the minimum
  applicable risk factor after all reservations. Check must certify
  each rounded order for both new and surviving exposure, including OI,
  residual dust, tier, paying-side carry and executable exits. Use immutable
  inputs and deterministic callbacks. The separate account controller
  must veto the combined Changes and any overlapping versions. Recheck
  state before each action. Reduce signals the close window to the exit
  controller. All orders produced here are ordinary passive limits.
- Schedule contains absolute projected inclusion and queue completion ms,
  measured emergency removal duration ms, rolling scope usage, height and
  a unique positive 48-bit generation per plan. Supply outstanding
  reservations even on expiry and refusal. Suppress means no expansion.
  Pass all known pending and confirmed orders and opposing best prices.
  Store the original admitted Order and remaining base separately.
  Changed marks position, regime, cost or permission changes.
- Plan.Orders is the economic target. Consume only Plan.Changes after
  veto. Replace means place the new order while reserving the old one.
  Set Replaces on its future Live record and keep Pending true until
  committed. Reevaluate on refusal, never escalate to a taker. The next
  plan may cancel a confirmed predecessor. Persist HoldStarted and EndHold.
  Pull revokes ordinary risk, including during close reduction. The caller
  must reconcile every survivor and arrange any enforced reduction.
- Direction requires the explicit market switch and current approved
  Forecast. Freeze the seed before fitting. Provide complete distinct
  updates, a new Segment across interruptions and captured effective
  placements. Preserve Validation across frames and restart with Started
  false. Supply seven prior daily residual means, rolling incremental net
  versus neutral and both projected endpoints. OtherPreferredUSD is gross.
  Queue evidence is paired by day through the requested horizon. Include
  queue ahead and partial fill estimates in the conditional observations.
  Charge only incremental action and overlap costs outside net edge.

## Traceability

Test names below omit the Test prefix.

|Rule|Implementation|Proof|
|---|---|---|
|4.1 fixed and bounded register, disabled rows and rollout|Defaults, Load, Validate, Tighten|Register, Tighten, Rollout|
|4.3 measured tail, positive times and stale evidence|prepare, floor|Pull, CostCohort|
|Side fee, slippage, gas, settlement, max of delay and adverse, buffer|floor, sqrtUp|Guards, Funding|
|Widest rounded floor, tick minimum, pre-multiplier warning and trip, escalation|solve, build|Guards, CostCohort, Levels|
|Update lead in D99 units, continuous guard, independent size and delay factors|prepare, budget, floor|Guards, LeanOff|
|Conservative valuation, zero capacity, capped inventory, horizon and risk shrink|prepare, skew, budget|Inventory, Pull|
|Side distances, proportional stage expansion and economic floors|distance, solve|Inventory, Rollout, BTC|
|4.4 operator drift, lag bounds and gaps|endpoint, change, feature|Fit, LeanOff|
|Effective placement, mature labels, through-origin fit, day resampling, validation bounds|Fit, validated|Fit, Latch|
|Residual gain, sign, regime caps and actual tick preference|direction, directionSafe|Direction, LeanOff|
|Inventory conflict, allowed side, filled and endpoint USD and units, account sum, stress and carry|direction, directionSafe|LeanOff|
|Startup, guard, warning, stale or failed evidence and manual reapproval|decide, validated, Reset|LeanOff, Latch, Pull|
|4.5 prefix, outward ticks, duplicates, crosses, pending and radius|build, crosses, prepare|Levels, Pending, Simulator|
|Scale, pilot, minimum, stage, guards and size|budget, build|BTC, Rollout, Guards|
|Floor lots, ceiling request, inverse, limits, risk callback and passive wire|build, safe|BTC, Levels, Simulator|
|Keep sequence, larger move, depletion, unchanged tick and quantity|safe, review|Move, Queue|
|Paired improvement bound through renewal, missing evidence and unsafe bypass|improves, diff|Queue, Renewal|
|Whole-second deadline, earlier pull, lead, projected schedule, attempt budgets|prepare, Renewals, diff|Timing, BTC, Renewal|
|Place first, confirmation, single overlap, surviving coverage, failed overlap|diff, hasSuccessor|Renewal, KeeperRenewal, Timing|
|Hold without replenishment or overlap|diff, stop|Hold|
|UTC guard, fresh settlement, close, halt, gap and warm recovery veto|prepare, stop|Funding, Pull, Simulator|
|Incumbent fixed mark rule and common scenario hook|Incumbent.Plan, replay, score|Simulator|
