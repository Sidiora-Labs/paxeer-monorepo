# Perps reference, package D

Offline Go reducers for one enrolled market per state. Run `go build ./... && go vet ./...` and `go test ./...` here with Go 1.25.8. Only the standard library is used. No wall-clock reads, requests, keys, orders or background work. Callers own storage, source acquisition and reconciliation.

## Integration

1. Start with `Defaults(symbol)` and validate the configured venue age cutoff, limits and enrollment against the pinned market. `Valid` checks the register bounds. Fixed rows reject overrides. PAX, SID and unknown symbols fail closed. Supply the verified tick for each observation.
2. Build a `Frame` at each wake. Supply Unix milliseconds, verified completed height and hash, source sequence, both fresh flags, accepted distinct source IDs, required count and the venue quorum decision. Feed and venue prices share the raw contract scale. Divide 18-decimal wire integers by 10^18 using `big.Rat`. Use immutable exact values and slices throughout. Supply house-separated levels in base units. Normalize price by units per contract times USDL per quote unit and divide size by units per contract. A split changes the verified factor effective at the observation. Do not revise prior observations.
3. Supply independent check snapshots in source order per upstream, including the as-of row and latest row. Use canonical upstream IDs across readers. Supply the session returned by `SessionAt`. Use `Classify` for raw history and `Evaluate` for guarded reference data. A warning leaves the price observable. A trip invalidates it even when diagnostic prices are present. `Reason` prioritizes the first trip over warnings. `Events` retains encountered codes. An absent value on early rejection has no evidentiary meaning.
4. Feed the previous `State`, frame, normalized tick, frozen history and current controls into `Step`. Retain the returned state even after a pull. Journal `Reference`, `Volatility`, `Transition` and restrictions. Supply external warnings, trips, reconciliation, clearance and regime floors on every wake. Recompute downstream widths and masks after escalation. A false `BlockAdditions` only clears this package's veto. All risk, transport, evidence and exit checks remain external.
5. For section 2 depth, pass the latest retained curves of a valid frame and F to `Depth`. Give `D` one slot per scheduled open minute in the prior seven days, with nil for missing observations. Only the recorder can certify schedule completeness. Depth supplies no exit guarantee.

## Bootstrap and replay

Use `Capture` in decision order with separate archive state. First collect seven complete UTC days of healthy raw deltas and spreads with nil cadence. Before each subsequent day call `Medians` on the previous seven days. Feed its result into `Capture`. Allow a full 900 s warm-up before the first usable estimate. Keep a precursor day when warm-up would otherwise consume the start of the first floor day. `TestBootstrap` exercises this with 45 synthetic days, including the seven raw days, one precursor and 37 estimation days. The recorder must set `Day.Complete` only after checking the entire schedule, including explicit outages. Mark verified full-day closures separately. An open day without usable data blocks the fit.

At each UTC midnight call `Freeze` with the 37 preceding complete days. It fits the 30-day floor separately for each of seven baseline days and for today. Storing v before the historical floor allows each day's v to be reconstructed with a maximum. Nearest rank uses ceil(p*n) in one-based order and medians average the central pair. Store the snapshot and version with the day's replay. Require successful freeze, current per-source history and warm estimates before admitting training examples. No quote, fitted regime or successful trading day is required to collect the history.

## Calendars

The six files in `calendars/` contain invented examples for testing. Never use them as verified schedules. `ParseCalendar` accepts a JSON object with Symbol, Zone (IANA), inclusive From and Through local dates, Weekly weekday arrays (Mon through Sun), Holidays, date Overrides and daily Breaks. Each interval has local Start and End in HH:MM, inclusive start and exclusive end. Split overnight windows at midnight. Each segment has its own close guard and warm-up. Omit auctions from regular windows or encode them as breaks. A holiday wins over an override. Omitted weekdays are closed. Pin the timezone database version for identical historical replay.

Provide three independently verified schedules for underlying, feed and exit, each with Example false and Verified true. A nil halt list means unknown. An explicit empty list means no halts. Halt ends are exclusive, with zero denoting an ongoing halt. Pass the prior halt end on reopening. Unknown, unverified, malformed, expired or wrong-symbol calendars prevent opening. At 900 s remaining the session enters closing soon and prohibits additions. At 120 s it also requires pulling. Verified continuous symbols use the same halt mechanism.

## Decisions where the specification leaves room

| Question | Reading used |
|---|---|
| Source identity and quorum | The operator provides canonical common-source IDs and the pinned quorum result, including power checks. Distinct check paths count once per upstream. A shared upstream is flagged even across the aggregate and the separate reader. A shared reader with the feed or venue is rejected. |
| Check alignment | Select the last valid row at or before F per upstream, with separation at most 1000 ms. Test all such rows and all latest rows. A bad latest book fails closed. Locked books are allowed, crossed books fail. A missing or nonpositive historical median spread fails. |
| Clock domains | Aggregate stamps must fit both wall and completed chain time. A separate check may arrive after the head but cannot exceed wall time. Both ages use the worse clock plus uncertainty. Head age is reported separately. The aggregate age applies to the feed mark and underlies venue freshness. No synthetic mark timestamp. A repeated source sequence and identical payload is a reread. A changed payload at that stamp is rejected. |
| Data health | Raw capture excludes warnings and trips observable without a fitted baseline. It uses consecutive distinct in-session deltas within age limits. The first cadence comes from that raw prefix. Each warm aggregate contributes once, with no interpolation or quote weighting. The prior 7 and 30 days are UTC calendar days, with verified closures excluded from samples. |
| Window and gap | Require full elapsed long-window warm-up in addition to both coverage and count tests. Equality at the cadence bound is continuous. A gap retains its signed log return and absolute standardized jump for escalation. Neither variance nor dwell spans it. Session changes are gaps even at short elapsed times. |
| Release and recovery | Release uses wall milliseconds with fresh data and explicit reconciliation. A missing frame must be supplied as an interruption. A wall step longer than the aggregate trip also resets dwell. Escalation can still occur on a retained gap jump. Start a new dwell after each release. Healthy resume time and warm-up can accrue concurrently. Both must pass. |
| Depth | Measure USDL notional at each level within 100 bp of F. Remove the largest accessible contributor on each side before taking the minimum. This is the minimum after loss of any one provider. Use nearest rank p10 and cap by current depth. |
| Precision and boundaries | Prices, sizes, conversions, spreads, depth and basis comparisons use integer fractions. Transcendental statistics use float64. Near release equality compare decimal products to avoid releasing on binary rounding. Warning and trip thresholds are inclusive. |
| Service boundaries | Review findings 10 to 12 and 14 bind cadence, sampling, dwell and separate observation clocks here. Decision budgets, order exposure, cancellation timing and the section 4.4 predictor belong to other packages. No service or trade is needed to run these tests. |

## Section 4.2 traceability

Rows follow the four paragraphs in order, one per sentence. Test names below omit the Go prefix Test.

| Sentence | Function | Test |
|---|---|---|
| 1.1 Positive normalized aggregate F | Classify | Validity, Split |
| 1.2 Verified units and conversion only | Conversion.factor, ReadBook | Split, Precision, Depth |
| 1.3 Distinct midpoint median with central mean | median, Classify | Median |
| 1.4 Crossed books | ReadBook | Validity/cross |
| 1.5 Each retained input and K | Classify, deviation | Median |
| 1.6 USDC symbol and USDL conversion | Classify, Conversion.factor | Validity/symbol, Validity/fx, Precision |
| 1.7 Enabled, pinned, matched, positive, fresh, quorum, session and separate two-sided reader | Classify | Validity, LimitsAndDuplicates |
| 1.8 Own levels and shared feeds | ReadBook, Classify | Depth, LimitsAndDuplicates |
| 1.9 Aligned and latest K | Classify | Median |
| 1.10 Common stale source provenance | Classify | Median, Validity/anonymous |
| 1.11 Check cannot substitute for F | Classify | Median, Validity/zero |
| 2.1 Worse clock plus uncertainty | age | Warnings, Clocks |
| 2.2 Future, regression, missing and replay | Classify | Clocks, Validity, AlignedReplay |
| 2.3 Original age on reread | Classify | Clocks |
| 2.4 Unchanged price at new time | Classify, Observe | Clocks, Variance |
| 2.5 Absolute basis deviation of K and marks | deviation | Validity, Precision |
| 2.6 Worst deviation | Classify | Median |
| 2.7 Worst full spread ratio by source | ReadBook, Evaluate, Medians | Warnings, Validity/spread_trip, DailyFloor |
| 2.8 Warning stress floor and withdrawal | Demand, Step | Warnings, HaltReopen |
| 2.9 Inclusive limits | Result.guard | Warnings, Validity, Precision |
| 2.10 Hard trips pull | Evaluate, Step | Validity, HaltReopen |
| 2.11 No independent venue mark time | Classify | Clocks |
| 2.12 Head and aggregate progress | Classify | Clocks |
| 2.13 As-of then latest | Classify | Median, AlignedReplay, LimitsAndDuplicates |
| 2.14 Age invalidation | Result.guard | Validity/check_trip, Validity/feed_trip |
| 2.15 House future limit | Classify | Validity/future, Validity/check_future |
| 3.1 Increasing source times, seconds and log returns | Observe, logReturn | Variance, Split |
| 3.2 Realized variance over complete intervals | window | Variance |
| 3.3 Seed both exponential estimates | Observe | Variance |
| 3.4 Clock-time exponential updates | ew | Variance |
| 3.5 Coverage and counts in both windows | Observe | Variance |
| 3.6 Cadence and age interruption bound | GapMS, Observe | Gap |
| 3.7 Preserve gap jump, reset and warm | Interrupt, Observe, Advance | Gap, Regimes |
| 3.8 No decay on reread | Observe | Variance |
| 3.9 Session-only samples and opening gaps | Capture, Observe, Freeze | SessionHistory, HaltReopen |
| 3.10 Full history for activation | Freeze, Evaluate | Bootstrap, LimitsAndDuplicates |
| 3.11 Count only whole trailing intervals | window | Variance |
| 3.12 No bridging | Interrupt, Capture | Gap, RawHealth |
| 3.13 Raw bootstrap health | Classify, Capture | RawHealth, Bootstrap |
| 3.14 Floor precursor and warm-up | Capture, Freeze | Bootstrap, DailyFloor |
| 3.15 History gate before training | Freeze, Evaluate, Observe | Bootstrap, Rollover |
| 4.1 Tick and historical floor | Estimate.scale, Freeze | Variance, DailyFloor |
| 4.2 Maximum variance and baseline v0 | Estimate.scale, Freeze | Variance, DailyFloor |
| 4.3 Daily freeze | Medians, Freeze, History.current | Bootstrap, Rollover |
| 4.4 Ratio and standardized jump | Estimate.scale | Variance, Gap |
| 4.5 Immediate worst ratio or jump | Demand, Advance | Regimes |
| 4.6 Calm instantaneous default | Demand | Regimes |
| 4.7 Latch and warning floors | Demand, Advance | Warnings, Regimes |
| 4.8 Gap resets dwell | Advance | Interruption, ReleaseProperties |
| 4.9 Strict two-metric release one step at a time | belowRelease, Advance | Regimes, ReleaseEquality, ReleaseProperties |
| 4.10 No directional signal | Demand | Regimes, Variance |
| 4.11 Stress subject to other controls | Step | HaltReopen, Warnings |
| 4.12 Disorder pulls | Step | DisorderPull |
| 4.13 No local volatility feedback | Step, Observe | NoFeedback |

## Venue evidence

At both 46cc7701ed2f and 3b5682023b8c, `precompiles/perps/views.go:697` returns mark, index, mid and fresh. `modules/pricefeed/keeper/price.go:61` carries aggregate time and freshness. `modules/pricefeed/types/params.go:19` gives the 15,000 ms age default and the same file specifies 2,000 ms future tolerance. `modules/pricefeed/types/market.go:53` defines the response symbol convention. The house limits are stricter. The two revisions have identical contents under modules/pricefeed, modules/perps, src/modules/perps, precompiles/perps and services/platform/perps-data. This comparison establishes source parity only. Actual operator parameters, upstream lineage, conversion, historical completeness and session schedules require verification before use.
