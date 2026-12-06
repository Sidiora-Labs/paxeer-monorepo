# Goal 2 qualification and owner decisions

Contract: EvoSwap pools 1.1.0. Network pack: goal-2-network 0.2.10.
The single consensus plan is `GOAL2_PLAN_NAME` (`v7.1.0`). Its info contains
`{"first_in_block":false}` or `{"first_in_block":true}`. Qualification does not
schedule a release or submit a governance proposal.

Run the closing gate from the repository root:

```sh
sh /opt/paxeer-native/prepare.sh && python3 -m unittest tools/pools-rehearsal/test_scenarios.py && python3 tools/pools-rehearsal/scenarios.py --localnet --all
```

Record the revision, command, exit code and retained log for each gate. A command
that did not run, an absent receipt, an unloaded fast execution library, a missing
vector corpus or an incomplete matrix is not qualification. Keep individual gate
results separate; a successful unit suite cannot stand in for the closing gate.
Touched-package tests, Giga parity and the sidecar suites belong to their task and
wave gates; retain those records for release review without adding them to this
localnet closing command.

`scenarios.py` creates a private run directory under `.logs/pools-qualification/`
and prints its report path. `native.log`, the exact native bridge source and
configuration, `applycheck-*.json` and `evidence-*.json` remain beside
`qualification.json`. The report records the exact command, native exit code,
native source digest and H2 digests, including on a failed run. Only a
complete successful run sets `completed` and `equal` to true. Retain these files
with the revision and H2 digests for review. Disposable node homes and build scratch
directories are removed after use.

The driver uses native application stores, the native sequencer, the same
`ApplyCheckHomeWithOptions` implementation as `paxd applycheck`, and leader/follower
applications connected over loopback HTTP. It supplies deterministic block headers
and times, reopens committed homes, and compares transactions, receipts, synthetic
receipts and committed state. This is a controlled application localnet; the
production consensus peer protocol and production state copies require the
separate M2 rehearsal below. No remote RPC endpoint is accepted.

The upgrade module deliberately stops a new major binary when its plan is still
pending below H. The controlled fixture therefore installs the real plan in each
disposable execution state immediately before BeginBlock at H, and runs earlier
blocks without a pending plan. The actual handler, flags and activation run at H;
the guard is retained. M2 must additionally exercise the operational binary switch.

| Scenario | Required evidence |
|---|---|
| `stage1_first_of_kind` | H2 bytes and references checked; all 131 handed-off transactions, intended refusals and all 20 first-of-kind categories; native PAX settlement, pointer output and exact-out excess refund; the full corpus below, crossing and above the plan; all three applycheck forms per transaction and loopback replay |
| `pricefeed_v2` | H−1/H/H+1 with both first-in-block choices; unchanged v1 reads; all round fields; ordered batches, duplicates, empty/64/65 ids, unknown ids and unreported markets; extended state absent below H |
| `aggregate_log` | Changed markets in id order at `0x1020`, exact event data and topic, kind-4 hash and provisional index; kinds 1–3 unchanged; synthetic receipts equal on both replicas; native HTTP `eth_getLogs` by block hash and range, plus committed px round and batch reads |
| `first_in_block` | Signed bonded-feeder transactions precede the EVM read; that read sees the new round only with the plan option enabled; MidBlock has the new aggregate in either case; repeated aggregation leaves the aggregate and extension unchanged |
| `pmmmath` | Every committed primitive/swap vector checked bit for bit with fixed gas; representative boundary, success and refusal vectors executed through all three forms at H−1/H/H+1; delegatecall and malformed calls refused; no code, nonce or balance at the precompile |

H2 is copied unchanged from `tests/evoswap/rehearsal/out/` through the rehearsal
hand-off into `tools/pools-rehearsal/fixtures/`. Its schema is
`evoswap-first-of-kind/1`; `expected.json` binds the bytecode and transaction files.
The imported token doubles are installed as fixture setup. H2's mock feed setter
`0x6c5c51c8` takes six ABI words: market id, index price, mark price, timestamp,
source count and fresh bit. Those setters become native aggregate fixture records
and nonce-preserving setup transfers; the real
`0x1020` serves all pool reads. The PAX double is replaced by the native bank pointer
at the frozen PAX address, with the same six decimals and native denomination
`uhpx`. Its setup mint becomes the funded development balance. Setup receipts are
checked for status; the contract transactions retain their status, deployment
addresses, log topics and log data assertions. Native PAX cases additionally check
the sender's balance after gas and require a positive same-call excess refund.
The H2 fixture sets native `MaxPriceAgeMs` to 60 seconds to preserve its explicit
fresh source bit during the 26-second clock advance. The pool still applies its
own timestamp-age guard and must reproduce H2's exact staleness reason event.
Stage-2 fixtures retain the native default freshness window.

The driver assumes the existing exported application fixture/applycheck APIs,
`GOAL2_PLAN_NAME`, the pricefeed store types and keys declared in Shared seams,
the frozen v2 Round/event ABI, `pmmmath.NewPrecompile` and its pure-call interface,
the native pointer constructor/registry and the H2 single-hop router ABI. The
pointer setup copies its runtime and the first 12 constructor storage slots to
the frozen address; native amounts use six bank decimals and 10^12 wei per bank
unit. Native PAX cases reuse H2's single-hop router layout and exact-out selector
`0x62c7cc1b`. Committed
synthetic transaction indices follow the existing RPC rule: consensus transaction
count plus kind minus one; the kind-4 provisional index remains `MaxUint32 − 4`.
The HTTP checks use `NewEVMHTTPServer`, `sdk/client.LocalClient` block/status reads
and the frozen px round JSON fields.
It does not replace missing native dependencies with a
successful report. The complete pmmmath corpus is required at
`precompiles/pmmmath/testdata/`. The independent expected output is the handed-off
vector; the native-call representatives supplement the full differential check.

The local doubles are the imported H2 SID, USDL, USDC and USDT token runtimes, the bytecode observation
probe, and `committedBlockSource`, a read-only consensus block source returning
the replicas' actual executed header and transactions. The RPC server, receipt
store, bloom handling, filters and px round methods are native code. The loopback
`Replica` service only forwards block execution to the real application. The
native aggregate and PAX mint setup adapters described above preserve the H2 nonce
sequence. No dependency implementation is stubbed. Expected EVM reverts require
native SDK code 45, status zero and a VM error receipt; other admission errors fail.
Probe code is installed in address order because native address association
allocates SDK account numbers; every execution form must allocate them identically.

| Frozen H2 file | SHA-256 |
|---|---|
| `bytecode.json` | `68b5664fb09b9c8e8f6a1bbc40e41d7db3db1192f77db43f6a67810eb0f7e010` |
| `transactions.json` | `7091779ea31a31c56b82fa28bba17f54419213cebd1a3878f4e394734b53b94d` |
| `expected.json` | `b49b79a002a7eabe483df0a75195a994bc089db2914efa4306a8476f368994d1` |

Every decision below needs an explicit owner record identifying its evidence,
approved addresses/parameters and the release revision. Unchecked items stay open.

| Owner decision | Evidence required before the decision |
|---|---|
| G0 / M0 build and parameters | Both specification packs' closing gates; S0–S5 simulations, fee/skew/cap limits, mathematical vectors and invariant results; bounds and oracle-mode review; agreed launch configuration |
| M1 local rehearsal | Complete scenario report and H2 digests; loopback leader/follower receipts; touched-package tests, native Giga parity and feeder suite; explorer/RPC suites for stage 2e |
| G1 / M2 follower rehearsal | A stopped copy of current chain state; actual leader and follower release binaries and hashes; full first-of-kind applycheck results in all three forms, across H for consensus changes; chain-state/token-code parity and receipt review |
| G2 / M3 deploy | M2 accepted; exact deployment calldata and gas, size checks for the manager/extension, linked CL library and code hashes, CREATE2 salts, verifier output, owner/guardian/treasury addresses and deployment record |
| G3 / M4 smoke pools | Rehearsed pool-creation/seed transactions, treasury amounts, unblocked exits, rollback/pause procedure and a week of shadow `/v2` quote evidence |
| G4 / M5 vault withdrawal | Fork-tested withdrawal of 95%, retained 5% float and reset asset limits; approved treasury, including the two-day proposal delay for a new treasury |
| G5 / M6 seed liquidity | Planner dry run against current balances/rounds, proportional deposit amounts, caps, minimum shares and treasury share recipient; preserve withdrawal evidence in every mode |
| G6 / M7 clients | Engine `/v1` compatibility and `/v2` suites, desktop/phone, SDK and MCP results; reviewed addresses, route verification and deployment artifacts |
| G7 / M8 stage 2a | Draft stable-market proposal with next free ids and existing markets unchanged; proposal applied only to a state copy; feeder index-symbol, fresh-stream preference, polling fallback, reconnect and staleness evidence on loopback; validator configuration review |
| G8 / M8 stages 2b–2d | Consensus-commit ledger and draft release notes; full closing gate; exact plan height/name/info and binary hashes; below-H replay parity, H/H+1 rounds/logs, ordinary/fast parity and first-in-block option evidence; all nine release-procedure steps reviewed before scheduling |
| G9 / M8 stage 2e | px oracle/pool/quote RPC localnet results, typed failures and paging; explorer event/round indexing, keyset paging, restart/idempotence suites and deploy artifacts; `eth_getLogs` aggregate-log results from the RPC/filter suite |
| G10 / M8 adapter and curve | Accepted G7–G9 evidence as applicable; reviewed OracleAdapterV2 transaction and new pool/curve series; PAX k = 0.05 simulation and current parameter bounds; exact admin calldata and post-transaction checks |
| Embedded-wallet router spender | Existing gateway signer-policy review and explicit router admission decision, bound recipient/value checks and route verification evidence |
| SID governance rebind | Approved held token face, exact proposal and state-copy tests; registry/decimals/pointer checks and custody wording review |
| Optional PECOR pause | Explicit owner instruction and exact token-pause governance proposal; no pool migration depends on this decision |
| Vault float wind-down | `/v1` usage, outstanding quote/order reconciliation, approved balances/treasury and rehearsed withdrawal/limit changes |
| Protention swap enablement | Standing stop lifted explicitly; gateway, pool/RPC integration and signer-policy evidence accepted |

Release approval is separate from these artifacts. No table entry records an owner
decision or certifies an unexecuted gate.

## Qualification record

Base native revision:
`sha256:5502ce93a4ea290656eaebcf4a5f7a725f1402d48c5b7cf7a4ae2d4de9c074bd`.
Task package:
`sha256:414ffa6565be85532d0f5fd72c00af1caed30697d0aba90b2e66e59ed2f573d4`.
No release or owner decision is recorded by these test results.

| Command | Observed result | Log |
|---|---|---|
| `sh /opt/paxeer-native/prepare.sh` | Exit 0 | `.logs/goal-2-closing-gate-0.2.10-confirmed.log` |
| `python3 -m unittest tools/pools-rehearsal/test_scenarios.py` | Exit 0; 20 tests | `.logs/goal-2-closing-gate-0.2.10-confirmed.log` |
| `python3 tools/pools-rehearsal/scenarios.py --localnet --all` | Exit 0; native runner exit 0; all 27 matrix cells passed | `.logs/pools-qualification/run-68k2nk9v/native.log` |
| Full closing command above | Exit 0 | `.logs/goal-2-closing-gate-0.2.10-confirmed.log` |

Matrix report:
`.logs/pools-qualification/run-68k2nk9v/qualification.json`, with `completed=true`
and `equal=true`. All 426 blocks passed the three applycheck forms (1,278 form
executions) and loopback leader/follower replay. Requirement 9.2 is qualified on
this native revision; requirement 9.3 is covered by the owner evidence checklist.

| Scenario | Passed cells | Blocks |
|---|---:|---:|
| `stage1_first_of_kind` | 3 | 402 |
| `pricefeed_v2` | 6 | 6 |
| `aggregate_log` | 6 | 6 |
| `first_in_block` | 6 | 6 |
| `pmmmath` | 6 | 6 |

H2 ran in full below, across and above the plan. Every stage-2 scenario ran at
H−1, H and H+1 with both first-in-block choices. The previously divergent Open
price-lane replay and reopened-follower precompile dispatch cells now pass without
changes to their comparisons, gas expectations or semantic assertions.

Native bridge source SHA-256:
`252a8bee5f7a7e259e80a3b69fa2c596a9c9f8f42ecb46ada1a9229302c1054b`.
The touched-package, Giga and sidecar gates are maintained with their respective
task and wave evidence and were not rerun by this closing command. Mainnet-state
rehearsal and every deployment or owner decision remain separate checklist items.
No dependency stub or shared seam was added for this qualification repair; the
fixture doubles and interface assumptions are listed above.
