# Pools rehearsal

`run.py` builds `paxd` with `make paxd-build`, runs one sequencing validator and
one ordinary follower on loopback, and compares the supplied transactions through
`paxd applycheck`. Python 3.11 or newer is required; no Python packages are needed.

```sh
python3 tools/pools-rehearsal/run.py \
  --home .local/pools \
  --transactions .local/pools/transactions.txt \
  --plan-height 20
```

`--home` is a prepared, stopped localnet fixture containing `sequencer/` and
`follower/`, each with `config/config.toml`, `config/app.toml`,
`config/genesis.json`, and its own node data and node key. The genesis files must
be identical. The sequencer must have a registered receipt key, the consensus
validator key, a funded transaction sender, and a valid sequencer configuration
(including relative `receipt-key-file` and `wal-dir` paths). The follower has its
own identity and follows the same chain. Prepare the fixture with the repository's
normal genesis commands and the desired local upgrade plan before running this
tool. Native libraries required by `make paxd-build` must already be available.
`--paxd PATH` selects a previously built binary instead.

The harness copies both homes into a new private `pools-rehearsal-*` directory
under `--home`. It configures their peer connection, enables consensus sequencing
on both nodes and transaction sequencing only on the validator, and disables
peer discovery, state sync, WebSockets, public API services, and metrics. Relative
node paths resolve inside each copied home. Original fixture files remain intact.
Symlinks, special files, locked databases, external state paths and non-loopback
endpoints in the input node configuration are refused. Even disabled endpoint
settings must be empty or loopback; sanitize a fixture's generated defaults before
using it. No remote fixture fetch or genesis construction is performed.

The default consensus endpoints are `http://127.0.0.1:26657` and
`http://127.0.0.1:27657`; the sequencing node's EVM endpoint is
`http://127.0.0.1:8545`. Override them with `--endpoint`, `--follower-endpoint`, and
`--evm-endpoint`. Every endpoint must be a loopback HTTP URL with an explicit port,
without credentials, a path, query, or fragment. IPv6 loopback is accepted and
`localhost` is pinned to `127.0.0.1`. Arbitrary DNS names, wildcard addresses,
HTTP redirects and environment HTTP proxies are never used. Peer ports and the
follower's unused EVM port are allocated locally.

The transaction file contains one signed Ethereum transaction, prefixed by `0x`,
or one signed chain transaction in base64 per line. Blank lines are ignored.
Transactions are neither signed nor funded by this tool. Their original order is
preserved. Ethereum transactions use `eth_sendRawTransaction` and receipt polling;
chain transactions use `broadcast_tx_sync` and `tx`. All submissions go to the
new localnet processes. An unsuccessful transaction receipt may be an intentional
test case; its status is reported without interpreting it as a parity failure.

The harness waits until the sequencer reaches H-1, stops it, waits for the follower
to reach H-1, and stops the follower. Only then does it copy the sequencing home and
add the regular `applycheck-copy` marker. One `paxd applycheck --home ... --tx-file
... --output ...` invocation runs **sequencer**, **follower_fast**, and
**follower_ordinary** on independent disposable states, as implemented by `paxd`.
There is no invented `--form` flag or replay of already-consumed live nonces.
The harness verifies all three names, transaction counts, result equality, state
hash equality, the command's exit status, and `committed_height == H-1` /
`height == H`. A node that advances beyond the sampling point causes a refusal;
use a fixture with sufficient block time and a later H if needed.

After successful offline comparison it restarts both copied nodes, submits the
same list, waits for each inclusion and follower catch-up, and stops both nodes.
`--plan-height` selects the sampling boundary; it does **not** install or schedule
an upgrade, choose its name, or claim that any stage-2 behavior is active. Those
behaviors require the prepared plan and transactions supplied by qualification.

Output includes one JSON line per transaction per execution form and one per live
transaction, followed by `report=PATH`. The run directory retains `comparison.json`,
the original `applycheck.json`, command/node logs, the normalized transaction list,
and the stopped homes. `equal` describes offline parity; `completed` is true only
after all live submissions, catch-up and shutdown succeed. Keep the directory
private: node copies contain local signing material. Exit 0 means a completed,
equal rehearsal; exit 1 means a comparison failed; exit 2 means invalid input or
an operational failure. `--timeout` bounds each readiness/transaction/command wait
(default 120 seconds); `--build-timeout` defaults to 1,200 seconds. Forced node
termination is a failure and cannot produce a new snapshot.

## Contract check and assumptions

```sh
python3 tools/pools-contract/check.py \
  --member spec/goal-2-network/contract/evoswap-pools-interface.md
python3 -m unittest tools/pools-contract/test_check.py tools/pools-rehearsal/test_run.py
```

The checker compares the member's version to `precompiles/pmmmath/version.go` when
present, validates the PriceFeed address, and checks v2 declarations when any are
present. Missing dependencies and a v1-only feed are explicitly reported as
unchecked, not as v2 qualification. `PriceAggregated` is emitted by the synthetic
receipt path independently of the Solidity read interface. Its declaration is
checked when present; its absence is explicitly reported as unchecked and does
not prevent checking `Round`, `getRound`, and `getRounds`. This checker does not
qualify synthetic receipt emission. A supplied `IPriceFeedV2.sol` seam controls the
Round layout and, when declared there, the event layout. The network pack currently lacks that referenced Solidity
seam, so the checker records these assumptions derived from P5 and the network
types: `Round` fields, in order, are `uint256 indexPrice`, `uint256 markPrice`,
`uint64 timestampMs`, `uint64 newestSourceMs`, `int64 height`, `uint32 sources`,
`uint32 reportingPowerBps`, `uint32 dispersionBps`, `uint64 roundSeq`, `bool fresh`.
`getRound(uint256)` and `getRounds(uint256[])` are external views returning `Round`
and `Round[]` in memory. `PriceAggregated` has `uint256 indexed marketId`,
`uint256 indexPrice`, `uint256 markPrice`, `uint64 timestampMs`, `uint32 sources`,
`uint32 dispersionBps`, `uint64 roundSeq`. Supply the frozen seam to resolve any
layout ambiguity; do not change the contract member.

Tests use a fake executable `paxd` with loopback HTTP servers, transaction receipts,
process lifecycle records and the existing applycheck JSON shape. The build-command
test substitutes the build invocation. These are test doubles only; production
execution never substitutes a dependency or a successful report.
