# Chain 125 observer

Use Linux amd64, cgo, gcc and Go 1.25.8. From here run

```sh
export GOTOOLCHAIN=go1.25.8 CGO_ENABLED=1
go build ./... && go vet ./... && go test ./...
./package.sh
MM_DATA="$LPW_OUT/watch" "$LPW_OUT/mm-bin/observer"
```

See [hosting settings](host/SETTINGS.md). Use one process. All workers share
the same request limiter and typed read allowlist. The executable contains
neither a sender nor an RPC passthrough. TestNoSend exercises the boundary
against a counting HTTP server. This module uses the production packages
of quote and risk without importing their keeper test harnesses.

Three independent records have different coverage.

* dry.mmj stores pinned snapshots and decisions, first BTC then the registry.
  Each sample reads the account, IDs, positions, order details, configurations,
  marks and feed, checks counts and rechecks the hash. Active orders include
  waiting triggers. Only resting balances contribute to the observed ladder.
  The address is an inferred incumbent. Supply a confirmed public address
  for attribution. The scope is that account, not a global opening book.
* events.mmj stores contiguous ranges of filtered events with height and
  block hash. Each range rechecks its end. Rewinds remove the last range
  from the active history. A range alone cannot prove empty blocks or
  receipt completeness. Use the strict audit for those checks.
* blocks/chain.mmj is the recorder journal. A checkpoint seeds all open
  orders of the observed address. Node reads every subsequent height,
  receipt, synthetic suffix, touched and live detail, account and feed.
  Reader.Sync verifies the tip on resume, tombstones replaced blocks and
  stops on gaps. It can lag substantially. Keep numbered JSON captures
  and state-H.json files for complete. Do not assume full exchange depth,
  independent book checksums, invisible keeper state or verified account
  authority. Unresolved foreign orders or a missing operator export at
  a day boundary may halt this audit. Investigate before relying on it.

For a local recovery exercise, set MM_EARLY to a state-H.json path with two
subsequent captures and run go test -count=1 -run TestRecovery -v .
The test changes a copy in a temporary directory. It never contacts a node.

The runner/dry package keeps the strict reference and quote outputs apart
from the calm sensitivity. The latter uses the real feed index, venue mark,
house crossing bounds and grids, with hypothetical open sessions, flat
inventory, a par conversion, calm volatility, budgets and costs. It asks
the neutral engine for rounded targets. Risk sees the observed account
and the proposed targets. It cannot certify a complete portfolio from
these public views. The per-level veto records are counterfactual, not
pending transactions. Never interpret them as eligible liquidity.
