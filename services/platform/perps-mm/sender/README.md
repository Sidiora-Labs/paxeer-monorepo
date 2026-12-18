# Perps sender

The existing Manager runs the offline scenarios below. The separate
[BTC pilot](PILOT.md) signs real chain 125 transactions with a dedicated
key. Keep it on the disposable validator until the release gates pass.

## Simulator
Use the same native build and LIBRARY_PATH as [sim](../sim/README.md).
From this directory run

```sh
go build ./... && go vet ./... && go test ./... && go test -race ./...
```

Go applies replacements only in the main module. The sibling modules and
the root are local replacements. The simulator's replacements, including
the repository geth fork, apply to the whole graph here.

## Section 3 traceability

| Step | Implementation | Evidence |
| --- | --- | --- |
| 1. Fence and reconcile | Open, recorder.Open, Manager.sync, Manager.stop | TestFence, TestUnknownWriter, TestTornTailAndWatermark |
| 2. Recheck, allocate ID, persist before signing | Manager.send, Manager.sign, Manager.save, Envelope.wire, Manager.Import | TestRevalidate, TestAllowlist, TestCrash, TestTornTailAndWatermark |
| 3. Resolve nonce and attempt | Manager.Retry, Manager.sign, State.apply | TestIdenticalRetry, TestWindow, TestLostReceiptCongestion, TestPullHeld, TestRevert |
| 4. Join events and retain reservations | State.reserve, joined, State.fills, State.apply | TestLife, TestSameBlockFill, TestCancelLosesRace, TestExpiry |
| 5. Rebuild on restart or fork | Manager.sync, Manager.restore, Simulator.Rewind | TestRewind, TestCrash, TestPullHeld |

## Driving a scenario

1. Create a Simulator from a sim.Scenario with a funded **fictional** account
   and a first block in Blocks for the genesis clock. Step the first price
   block. There are no transactions outside the in-memory keeper.
2. Supply Defaults with the healthy median head interval, then populate
   Account and Markets with measurements for this exact workload and width.
   Mixed, Cancel and Churn are milli-actions per second. Tail is p99 time
   beyond service, including queued work. Burst is the maximum count proven
   by replay. Zero evidence cannot admit a placement. Set VerifiedWidth
   above one only after proving each intermediate width with ordered
   admission, contiguous nonces, preemption and full reservation.
3. Open with the same private durable directory for every invocation,
   the account name, simulator, deterministic test signer and synchronous
   approval callback. Keep one canonical directory per account. The OS
   lock lives on the journal inode. Never replace, copy back or unlink an
   active journal. Close fences the handle before releasing the lock.
4. Pass the current queue to Dispatch. Recompute after each action and call
   Sync after every block or control change. Use Retry for the earliest
   uncertain admission. Never advance past an absent pending predecessor.
   Pull latches the account and schedules cancellation. Continue Sync until
   all reservations and nonces resolve. A held nonce can prevent a drain
   indefinitely. Closing a manager does not remove any orders.
5. Read State for a detached view. Unknown reserves the entire requested
   base. Resting and partial charge Base minus Filled, even during cancel.
   The caller must also charge the resulting position from the same frame.
   All amounts are decimal strings of raw contract units. Gas and PriceWei
   are the scenario's observed gas used and effective price in wei.

## Evidence and scope

The first record in each MMJ/1 batch is a sender/v1 input containing the
reducer snapshot. Transaction records in the same fsync carry the original
intent number in Decision, a distinct durable Attempt on every retry,
the current epoch, nonce, fees, ABI digest and reconstruction fields. Hash
is SHA-256 of simulated signed bytes. No signed buffer is serialized.
The final unterminated batch is recoverable by recorder.Open. A malformed
complete frame fails closed. Clean rollback of all storage requires an
independent recorder cursor to detect and lies outside the crash model.

Each canonical hash commits to the parent, inclusion identities and the
whole sim.Frame, including order details, synthetic logs, account balances,
positions, fees, market funding and block clock. Replay uses the ordered
receipt and log indices once per hash. The keeper snapshot independently
checks exact cumulative base and status. All historical frames must be
available for this offline adapter. It favors small diagnostic scenarios
over storage efficiency. The simulator must survive a manager crash or
be independently restored to exactly the same sequencer and chain state.
No claims about live consensus, signer safety or measured venue throughput
follow from fixture rates.

## Interpretation of the specification

- "Acquire an exclusive durable account epoch and OS lock." The one operator
  supplies a stable private directory. The lock, epoch and synchronous
  callbacks fence cooperating processes on that filesystem. There is no
  external lease or independent broadcaster.
- "Revalidate most recent state and risk immediately before signing."
  Approval is the caller's synchronous strategy and risk veto at the
  supplied hash, including collateral, gas reserves and enforcement of
  reductions. It also runs on pending placements at reconciliation.
  The sender times its own decision. The surrounding controller owns the
  head-arrival stopwatch, health baseline, watchdog and trigger cadence.
- "Assign nonzero bytes16 client ID." Use one global generation, including
  imported high water. No reuse even on revert or rewind. Import seeds ID
  history only. A fresh scenario has no inherited open orders or positions.
- "A hash alone says submitted at most." A positive sequencer response is
  provisional. Committed means inclusion in the simulator's complete
  canonical history. Pending counts and hashes are mandatory. No fallback
  to account nonce alone. A missing tail prevents new sends until identical
  reconstruction or canonical inclusion. A foreign or gapped prefix stops.
- "Rebroadcast identical bytes only for still-valid approved work or a
  cancel." A caller requests Retry explicitly. After a fork the original
  hash must match and the current approval callback must accept. An orphan
  appearing before fresh approval is marked for a pull. Explicit revocation
  survives restart. A changed order ID cannot retarget a signed cancel.
- "Deduplicate by canonical event and order identity." The adapter supplies
  a complete ordered frame per height. A hash checkpoint commits every log
  index atomically. A repeated frame has no effects. Contradictory detail,
  missing orders and unexplained shrink fail closed. Passive orders have
  no triggered resequencing path. The keeper normalizes a limit's trigger
  field to its limit on admission (modules/perps/keeper/orders.go:235).
- "N/R_cancel + p99 pipeline tail." Use conservative whole nanoseconds and
  a measured burst bound in both scopes. Replay the two queues separately,
  charging the rolling history to each. A predicted completion at expiry
  is too late. Rates in tests are scenario inputs. A fixture cannot establish
  p99 on a running venue. Select width one unless the operator supplies
  evidence for ordered wider admission. No automatic widening is implemented.
- "Continue cancellation even with unhealthy pricing." Emergency cancels
  bypass placement estimates and still require a verified live order,
  approval, budget and nonce. The simulator has a single local source.
  Endpoint failover, price generation and external hedges are outside H.
