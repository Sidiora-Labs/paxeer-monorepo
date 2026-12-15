# BTC offline runner

This is the chain 125, 0x1015 house experiment. There is no network adapter,
key, listener or real transaction. Run from this directory with the native
libraries on LIBRARY_PATH as in [sim](../sim/README.md), a private, empty
LPW_OUT outside the checkout, and the repository Go toolchain.

```sh
go build ./... && go vet ./... && GOFLAGS=-v go test ./... >"$LPW_OUT/runner.log" 2>&1
(cd ../replay && go build -o "$LPW_OUT/lab" ./cmd/lab)
for n in calm jump; do
  "$LPW_OUT/lab" record "$n" "$LPW_OUT/$n" &&
  "$LPW_OUT/lab" plan "$LPW_OUT/$n" "$LPW_OUT/$n/manifest.json" || exit 1
done
go build -o "$LPW_OUT/packet" ./cmd/packet
"$LPW_OUT/packet" run "$LPW_OUT"
"$LPW_OUT/packet" seal "$LPW_OUT"
"$LPW_OUT/packet" check "$LPW_OUT"
```

Run uses new directories. Keep the large MMJ files under
LPW_OUT/evidence. Seal replaces the compact [packet](packet/gates.json)
and [owner page](packet/owner.md). Check verifies the inventory and file
hashes, then prints individual verdicts. A clean verification of a FAIL
verdict grants no authority to trade. [Unproven gates](packet/unproven.md)
remain blocked even with a perfect dry comparison.

|Part|Functions|Tests|
|---|---|---|
|1 Serialized scheduler|loop.reduce, loop.wake, Config.reference, Config.portfolio, loop.plan, loop.approve, sender.OpenReplay|TestTiming, TestBound, TestWatch|
|2 Dry|run, shadow.Broadcast, Summary.audit|TestDayJoin|
|3 Tape, joins, daily close|ReplayDay, loop.record, book.apply, Summary.audit, controls.Reconcile, controls.Page|TestDayJoin and packet run on both days|
|4 Fault recovery|loop.pull, open, loop.reduce, controls.Verify|TestStale, TestHeld, TestLostReceipt, TestRewind, TestWrite, TestWatch, TestRestart, TestEpoch, TestClock|
|5 Open and reverse|loop.selectOne, loop.transfer|TestOpen, TestReturn, TestUnprovenReturn, TestTransferFailure|
|6 Evidence|Seal, assess, Check, versions|TestMissingEvidence and packet check|

## Reading the experiment

The recorder frames are keyed by parent, height and sender digest of keeper
state, receipts and inclusions. Each decision carries epoch, nonce, config
digest, reference, quote diff, portfolio input, exact proposal and risk
digest. Check the Intent in frames.mmj, the Transaction under the account
MMJ, and watch-1.mmj for the controls verdict. A simulated signature is a
checksum. The dry adapter holds only an observed view and intended
envelopes. Its outbox sees the same future receipts as the simulator.
It has no path back into the venue. The comparison covers no-ops as well
as each order. The watchdog has its own journal and local presence check.
Its lease is an additional veto. No control can bypass the sender.

* The 6,001 observations of each replay.Day span exactly 24 hours, with
  14,400 ms between observations. Replay.Verify first checks unchanged
  incumbent requests and all checkpoint bytes. The challenger removes
  house calls including dependent cancels. Original exterior instructions
  and timestamps remain. A 400 ms prior median is synthetic. Two missed
  heads trigger withdrawal before the next recorded frame. A held order
  can land after the pull and must be removed on sight.
* The burst is a separate sensitivity experiment. It uses the first 24
  calm observations at 400 ms to exercise both sides and a real keeper
  fill. Its clock is unsuitable for scoring the original service day.
  The owner report scores only observed intervals. A missing local order
  counts as a gap even when the cause was a necessary safety pull.
* Monetary values are integer USD18, USDL6 and base18. Each cash posting
  floors independently to USDL. The bridge uses posted and accrued
  funding. Gas uses scenario wei at a declared synthetic conversion.
  Rounding is computed before comparing closing equity.
* The version digest hashes sorted SHA-256 lines for Go files, JSON,
  go.mod and go.sum relative to each module, excluding generated packet
  files. Sources and the register must be rechecked after edits.

## Interpretations and operating limits

|Specification sentence or phrase|Offline choice|
|---|---|
|3, before a healthy baseline stay read-only|Defaults supplies a hypothetical healthy profile, flat prehistory and a separate synthetic check book around the keeper price. These cannot establish independence, capacity, actual costs or a healthy live baseline.|
|3, one uncommitted nonce|One BTC market, one inner pair, one replacement. Virtual observation and computation durations are inputs. Host file latency is outside that model. The sender counts attempts and enforces both rolling limits, deadline feasibility and emergency priority.|
|7, reserve both legs and reapprove the second|Persist the entire pair before dispatch. At the second head charge even a hypothetical renewal of the surviving first leg because the risk module checks all subsets of a pair. Send only the missing side. A failed leg, partial or full fill ends expansion.|
|7, incumbent policy|Replay verifies the scripted incumbent unchanged. The transfer drill uses the fixed 10/20 bp, USD 25 quote.Incumbent reconstruction with the inner pair enabled under the common sender. No live environment or multi-market policy is inferred.|
|7, signal handover|A simulated armed, quiesced, exited and fenced incumbent transfers policy on the resolved head. Check keeper identity and options against the known placement. Unknown history, expired protection, zero deadlines and missing authority cannot be adopted. Postpone an unarmed transfer.|
|7, return|Restore the fixed policy with fresh targets and overlap one side at a time in reverse order. Missing proof triggers cancellation, an independent residual read and no automatic restart. The test operator supplies the predecessor evidence.|
|3, restart|A new epoch is cancel-only. The independent sequencer survives. Unresolved reservations remain charged. A missing nonce requires reconciliation before progress. No automatic resume or implicit loss reset.|
|9, dry on the real chain|The twin observes simulated views only. Calendar length, funded inclusion, active service, real fees and economics require future approval. All missing proofs fail.|
