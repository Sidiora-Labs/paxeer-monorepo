# Offline house controls

The watchdog runs separately from the one fenced order manager. It reads
local MMJ/1 evidence and writes private audit records. No listener,
credentials, transaction construction or external service is needed.
Use the simulator's [native archive setup](../sim/README.md) and run

```sh
go build ./... && go vet ./... && go test ./...
OWNER_PAGE="$LPW_OUT/owner.md" go test -count=1 -run '^TestLedgerAndPage$' .
go run ./cmd/watchdog -config "$LPW_OUT/config.json" -source "$LPW_OUT/stream.mmj" -audit "$LPW_OUT/watch.mmj"
```

[Example owner page](owner-2027-01-15.md) comes from a deliberately sparse
UTC simulator day. Opening and closing balances are keeper reads. A maker
fill leaves inventory through the closing funding update. The brief
observation window cannot earn a service gate.

|Requirement|Implementation|Executable evidence|
|---|---|---|
|1. Independent tightening|cmd/watchdog.run, Read, inspect, Desk.Tick, Health.BoundTo|TestStaleButReady, TestEvidenceBinding|
|2. Residual proof|Verify, Desk.DrainStep|TestSurvivor, TestLedgerAndPage|
|3. Private controls|Desk.Execute, Config.change, Desk.append, Desk.apply|TestCommands, TestResume, TestWriteFailure|
|4. Single health answer|Desk.Tick, Health.depth, Desk.MayAdd|TestMissing, TestStaleButReady, TestEvidenceBinding|
|5. Daily reconciliation|Reconcile, Desk.RecordDay|TestBridge, TestLedgerAndPage|
|6. Owner page|Page, score.interval|TestLedgerAndPage, TestWriteFailure, TestStaleButReady|
|7. Failure drills|sender.Simulator, recorder.Journal, reference.Evaluate, keeper.FundingOwed|TestStaleButReady, TestWriteFailure, TestLedgerAndPage, TestSurvivor|

## Data contract

Use JSON encoded Config from Defaults with the recorder house pseudonym,
exclusive expected epoch, enrolled numeric market IDs, prior healthy median
head milliseconds and UTC expiry in milliseconds. Pin the original config
on every reopen. The desk replays signed-off changes in order. ScaleBP is
capital in ten-thousandths of one unit. Only enroll enabled markets. All
work here is offline.

For each canonical recorder checkpoint include the Block clock and
recorder.Intent with a decimal market ID, decision ID, frame hash and
action, including keep. Append Observation.Record with the independent
reference.Result, risk.Control, writer progress, observed heartbeat, epoch,
pinned count, all positions and pending identities. Use explicit empty
collections for verified absence. Producer timestamps must survive
forwarding. Ages use Unix milliseconds, recorder clocks use nanoseconds.
F is a rational in USD. Amounts are signed decimal integers in 18-decimal
contract units. Read verifies the MMJ chain and uses only the latest frame.
See rig.sample in drills_test.go for a complete keeper-backed producer.

The executable polls a bounded offline journal on its own goroutine.
It replays changed files, so rotate to bounded offline inputs between
runs. A slow read cannot renew a health lease. The separate audit is the
output. Each controls/audit/v1 Input stores an event in Normalized["event"].
A tick contains per-market Health, its clocks, expiry, cursor, causes,
IDs, positions and evidence digest. An empty Action signals no additional
restriction. Never interpret this as a resume. Check BoundTo with the
same evidence and config. A stop implies pull, page and cancellation only.
Treat loss of watchdog progress as a veto. SIGTERM closes the journal.
No process here starts a signer or launches another process.

Use one Desk per audit. The private operator interface is local Go data.
Execute checks a regular 0400 or 0600 file with Lstat for every request,
including retries. It never opens the secret. Supply a trusted private
parent directory. Set ID, Person and Reason for stop, pull (Market),
pull-all, reduce-only, resume or set. The last two also need Tested,
Evidence, ExpiresMS and Rollback. Resume needs IncidentCleared. Use unique
IDs. An identical replay has no effect and conflicting reuse fails.
The audit append and fsync precede state changes. Absence of a clean
close records a recovery stop, including after a zero-byte failure.
Keep an independent cursor for whole-file rollback detection.

Check MayAdd immediately before simulated admission with the observed
hash and requested rollout fraction. It provides only a veto. The caller
still needs package F approval, venue enforcement of every reduction and
the sender's own checks. On a pull or stop, keep calling DrainStep after
each sender sync until independent verification. It enumerates waiting
and resting orders even outside the enabled set, checks keeper counts,
retains every pending nonce and cancels at most one joined ID per step.
Unmatched survivors require operator reconciliation. A zero-order proof
does not imply flat inventory. Run this in the serialized offline reducer
with the same simulator and manager. The approval callback for cancellation
must not re-enter the desk. Wiring these boundaries into a live scheduler,
sender takeover and promotion are outside package I.

## Interpretation of the specification

- "Pull on two missed expected heads" sets the inclusive frame trip at
  2B. "Halt additions on a missed decision budget" also rejects decisions
  made later than min(100 ms, B/4) after arrival. A decision and the
  independent input heartbeats age out after B plus that budget. Missing
  account, writer, risk or nonce evidence takes the stronger stop.
- "Only O can change the algorithm or loosen a bound" limits local set
  to transport.decisionMS, clock, age.aggregateMS and age.checkMS. The
  age warning thresholds stay fixed. The earliest expired override fences
  the run. No automatic rollback. The operator supplies a reviewed profile
  for a new run.
- "Remove transient restrictions one step at a time" leaves risk recovery
  and threshold clearance to package F. RecoveryClear attests to that
  independent check. Desk requires continuous clear samples, reconciled
  empty orders and pending lists, 300 s for a pull or 600 s for stop,
  corrected daily gaps, explicit review and a fresh tick after reset.
  Resume clears the desk latches together with a quarter-scale ceiling.
- "Any unexplained residual stops additions" fixes the bound at zero.
  Supply signed receipts for funding exactly once, positive debits for
  fees and gas, positive increase for deficit, net deposits for transfers,
  and documented signed settlement rounding. Products accumulate at
  double precision in integers before truncation to raw USD. The displayed
  basis contains any final split carry. External gas and hedge results
  change economic net separately from keeper equity.
- "Scheduled time is the predeclared session" uses the full UTC day for
  this continuous pilot. Only independently verified unavailability
  (Excluded) removes observed time from eligibility. Unknown intervals
  earn zero. Depth is weaker-side USD averaged over the wall day. The
  removal percentile uses nearest rank from single-cancel request to
  verified absence. Durations are clipped to the day and remain open
  until explicit reset. Page never grants promotion. The example uses
  synthetic independent depth, budget and check history. External gas
  costs are zero in this USD-only fixture.
