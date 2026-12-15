# Offline perps venue simulator

Run unsigned, ordered scenarios against the Go perps keeper and the 0x1015
precompile executor. No RPC endpoints, key material, token calls or persistent
chain state are used. Start from empty books with the v6.12.0 seeds.

## Build

Use the monorepo Go toolchain with cgo enabled. Transitive node packages
require both native archives from chain.mk even though the driver never
runs a program. A full checkout with those archives built needs only the
last four commands. On Linux, from the repository root, to build separately
outside the checkout with Rust 1.91.1, gcc and OpenSSL headers installed:

```sh
export LPW_OUT=${LPW_OUT:-$(mktemp -d)}
export CARGO_TARGET_DIR="$LPW_OUT/target"
make -j6 BUILD_DIR="$LPW_OUT/c-archive" "$LPW_OUT/c-archive/liblayerx.a"
(cd programs && cargo build --offline --locked --release --config 'profile.release.panic="unwind"' -p layerx-programs-sandbox --features host-ffi)
export LIBRARY_PATH="$LPW_OUT/c-archive:$CARGO_TARGET_DIR/release"
cd services/platform/perps-mm/sim
go build ./... && go vet ./... && go test ./...
go run ./cmd/sim run example.json
go run ./cmd/sim replay example.json house
```

For sparse checkouts include the root Go module dependencies, the C sources
and headers, Makefile includes, vendored Rust workspace and generated
address table. The root go.mod replacements are repeated here because
Go only applies replacements from the main module. Keep them synchronized.
The keeper differential test reads the original matching_golden.json from
the repository.

## Input

See [example.json](example.json) for a partial fill. The CLI accepts one JSON
object, with case-insensitive Go field names. Unknown fields are errors.
Write unsigned decimal strings without exponent notation for monetary
amounts, leverage, prices and IDs. Up to 18 fractional digits are accepted
for USD, prices and leverage, six for USDL, zero for IDs and wei.
Use JSON integers for counts, codes, timestamps and heights.

- Accounts maps scenario names (1 to 19 bytes) to opening USDL. The reserved
  names fees and insurance can seed the protocol accounts and cannot trade.
- Markets lists the seed IDs to report (default BTC, ID 0). The venue itself
  runs all 18 markets. Depth limits distinct price levels per side, zero
  selects all. MaxOrders overrides the per-account slot limit. NoRebates
  reproduces the keeper matching fixture.
- Powers gives positive voting power by zero-based source, default [1].
  Each source stands for a bonded identity of the existing feed.
- Blocks is ordered. Height must increase from a positive value. TimeMS is
  nondecreasing UTC Unix milliseconds. No implicit blocks are synthesized.
  The first block lists markets at its time. Start with a price-only block
  if calls in the next block need a fresh price.
- Each block may override MaxAgeMS and SkewMS before calls. Prices contains
  observations with Market (default 0), Source (default 0), Index and
  optional Mark (defaults to Index), TimestampMS and Sequence (zero selects
  block time and height). Observations form one submission per reporting
  source in source order after account calls. Refused observations and
  quorum skips are visible in Diagnostics. A malformed submission is fatal.

### Calls

Calls are ordered by ascending Priority, then submission order, including
earlier delayed calls. Delay counts subsequent listed blocks. Optional
explicit Nonce starts at zero per account. A gap waits for predecessors,
including within a block. Reverts consume explicit nonces. An already used
nonce is an input error. Omitted nonces are unconstrained. GasUsed and
GasPriceWei together record observed transaction cost on success or revert.
No gas price or inclusion model is inferred.

| Op | Fields |
| --- | --- |
| place | Account, Market, Buy (false sells), USD, Limit, Leverage (default 1), Type, TIF, Trigger, Bound, TP, SL, ReduceOnly, Deadline (Unix seconds), Cloid (up to 16 text bytes, zero padded), Collateral (ignored by generic placement) |
| cancel | Account and order ID, or Market and Cloid |
| execute | Account and order ID |
| close, liquidate | Account and position ID |
| pause, resume | Scenario control for the venue |
| disable, enable, cap | Scenario control for Market, with USD on cap |

Type codes are 0 limit, 1 stop limit, 2 take profit, 3 stop loss, 4 market
and 5 stop market. TIF is 0 GTC, 1 IOC, 2 FOK or 3 post-only. Invalid
combinations reach real admission. Grid rounding and fee rules come from
the keeper. Use Label on a placement and the same Label instead of ID on
that account's cancel or execute to survive ID changes on strategy replay.
Labels are unique per account, including refused placements. A missing
target sends ID zero and gets a refusal. Literal IDs always stay literal.

## Results and replay

Each frame has ordinary Receipts, including sent height, index, ABI error
and selector, precompile gas, optional PaidWei, immediate Placed state
and ordered Events. A refusal discards the call's state and logs. End
contains synthetic logs after price aggregation and all nine EndBlock
steps. SyntheticIndex counts included calls and feed submissions.
Check Diagnostics for perps_endblock_error even when the process succeeds.

Event arguments are ABI-named strings. Fill also includes exact sizeBase
from sizeUsd times 10^18 divided by price. The seed tick and lot product
is exactly representable, and a remainder fails replay. Follow order IDs
through receipts and End, then consult Orders for every persisted order,
including terminal records and silent size changes. Status codes are
0 waiting, 1 resting, 2 filled, 3 cancelled and 4 expired. Market levels
show remaining base and queue IDs. Account snapshots include cross margin,
positions, fee tier, 14-day volumes, deficit and withdrawable USDL. Books
holds rounding residue and aggregate deficit. FundingSettled gives the
hourly transfer, PositionFundingApplied the account posting. Use FeeCollected,
TradeSettled and Fill as different views of the same charge.

Output USD, price, leverage and base values are raw 18-decimal integers.
Collateral, withdrawable and token amounts use six decimals. Signed keeper
words (funding index, premium sum and EMA, hourly rate and position funding
basis) are unsigned decimal encodings of two's complement int256. ABI
events decode signed fields directly. OI has both marked USD and base.
Pending reports unlanded calls with a zero-based Due block index.
Digest is SHA-256 of compact Go JSON with Digest set to the empty string.

Use Run for a scenario or New and Step to consume one block at a time.
Replay(s, account, lag, strategy) removes that account's recorded calls,
then appends the strategy's calls to the remaining flow before scheduling.
The strategy sees a detached previous committed frame, delayed by lag
additional blocks. No callback runs before that observation exists. The
CLI accepts lag after the account. Symmetric refreshes BTC at 10 and 20
basis points on each side with $25 post-only orders. It illustrates the
interface and has no risk controller.

This is a deterministic scenario tool. It exposes full simulated state,
including information unavailable to a public reader. It cannot establish
network ordering, nonce replacement, observed gas, feed authenticity,
transport latency, reactions to changed liquidity, or parity with an
unknown opening checkpoint. No ERC20 custody, consensus, reorg or historical
receipt ingestion is simulated. The input must provide exterior flow and
timing. Full order history per block favors small diagnostic scenarios.
