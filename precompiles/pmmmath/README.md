# PMM math precompile

`0x000000000000000000000000000000000000101f` implements the pure curve math
surface of pools interface contract 1.1.0. `NewPrecompile()` requires no keepers.
Registration and activation belong to the network upgrade plan.

The four methods are `integrate`, `solveTrade`, `solveTarget`, and `quoteSwap`.
`integrate(v0, v1, v2, piWad, kWad)` returns `(amountDown, amountUp)`;
rounding is selected by the return word, not an extra calldata argument.
Gas is `2000 + 16 * len(calldata)`, including the selector, for successful calls
and refusals. Calls and static calls are supported; delegate calls and nonzero
value revert. Revert data uses `Error(string)` with the `LXP_PMMMATH_` prefix,
followed by a framework refusal or the reference curve error name.

Arithmetic uses checked unsigned 256-bit intermediates and 512-bit products for
multiply-divide operations. The reserve, reference, and amount limit is exclusive
`2^112`. Rounding follows the integer formulas, including the Solady v0.1.9
exponential approximation. No EVM state, block context, logs, or keepers are read
or written. All time, oracle, and pool state enters through the quote input.

## ABI assumptions

The contract member references `IPmmMath.sol` and `OracleTypes.sol`, but their
seam files are absent from the network package. The primitive arguments
are represented as `uint256`; `quoteSwap(bytes)` returns `bytes`, each
containing one ABI-encoded static tuple. `SwapInput` field order is `config`,
`state`, `baseRound`, `quoteRound`, `baseIn`, `exactIn`, `amount`, `priceLimitWad`,
`protocolShareBps`, `nowMs`, `blockNumber`, `blockTimestamp`. JSON object order
does not define the ABI. The two integral outputs are assumed to be ordered
down, then up. Nested parameter groups and result fields follow the reference
model's named fields.
Numerical tuple fields use `uint256`, except signed `toxicQStartWad` (`int256`);
flags use `bool` and `config.curve` uses `address`. Narrower unsigned Solidity
integer fields have the same word encoding for values within their range.
The exact omitted type widths and declarations require confirmation against the
Solidity seam before integration. No dependency stubs are used.

The four files under `testdata` are unchanged reference corpora; integrity hashes
and all 8,000 outcomes are checked by the tests. Vector calldata and expected
return data use an independent word encoder with explicit field order, without
the implementation's ABI metadata or Go struct layout. Integral vectors check
the return word selected by their `roundUp` field; regression cases check both
words and reject the obsolete six-argument selector.

Set `POOLS_VECTOR_DIR` to run the vector suites against an alternate corpus,
including the larger deep corpora. Missing external files are skipped with a
reason. Integrity checks and fixed regression inputs always use `testdata`.

Run:

```sh
sh /opt/paxeer-native/prepare.sh && go test ./precompiles/pmmmath/... && python3 tools/pools-contract/check.py --member spec/goal-2-network/contract/evoswap-pools-interface.md
```

Curve code is SPDX BUSL-1.1, with a change to GPL-3.0-or-later two years after the
first mainnet deployment. The exponential approximation retains its MIT attribution.
