# Perps market making | offline integration

* **contract** contains the chain 125 ABI inventory, typed codecs and integer units.
* **recorder** verifies ordered capture files, journals observations and checkpoints, reconstructs depth and tests completeness across boundaries.
* **sim** runs unsigned scenarios through the venue keeper and precompile in memory. The proof uses a single scripted house on the BTC book.
* **reference** computes validity, volatility, regimes and session gates from supplied observations. Its example calendars are synthetic.

## Reproduce from the monorepo root

Use Linux, Go 1.25.8 with cgo, gcc, OpenSSL headers, Rust 1.91.1 and Cargo. Set LPW_OUT to a private directory outside the checkout. In a sparse checkout first include the native workspaces, Go dependencies, ABI and golden fixtures.

```sh
git sparse-checkout add api cmd consensus core custodyproof daemon docs/swagger engine include interchain layerxproof modules node precompiles programs rpc scripts sdk services/agent/crates services/interop/crates services/platform/perps-data services/platform/perps-mm spec/layerx-merge/contracts src storage tools utils wasm wasm-runtime
export CARGO_TARGET_DIR="${LPW_OUT:?}/target"
make -j6 BUILD_DIR="$LPW_OUT/c-archive" "$LPW_OUT/c-archive/liblayerx.a"
(cd programs && cargo build --offline --locked --release --config 'profile.release.panic="unwind"' -p layerx-programs-sandbox --features host-ffi)
export LIBRARY_PATH="$LPW_OUT/c-archive:$CARGO_TARGET_DIR/release"
cd services/platform/perps-mm
(cd reference && go build ./... && go vet ./... && go test ./...) || exit 1
(cd contract && go build ./... && go vet ./... && go test ./...) || exit 1
(cd recorder && go build ./... && go vet ./... && go test ./...) || exit 1
(cd sim && go build ./... && go vet ./... && go test ./...) || exit 1
b="$LPW_OUT/blocks"  # new directory
(cd sim && go run ./cmd/proof "$b")
(cd recorder && go run ./cmd/complete -blocks "$b" -early "$b/early.json" -late "$b/late.json" -to 320)
```

The proof writes scenario.json, numbered captures, two checkpoints, the canonical journal and an isolated recovery drill. It compares every price, remaining base and FIFO queue with IterateBook, counts all seven families and checks the same final digest after a gap and a replaced block. Venue calls and logs use contract v1. Native feed and pause messages carry the keeper protobuf payload with no EVM destination. Hashes, clocks and nonces are simulated. Gas records only precompile work at zero price. No signatures, network access or trading authority are involved.

## Section 10 next steps

E needs chronological production evidence, latency and counterfactual queue bounds. F needs owner budgets, stress, recovery and vetoes. G needs calibrated costs, ladder adoption, diffing and holdout evaluation. H needs nonce management, durable outbox, fencing and simulated transport faults. I needs the independent watchdog, private stop controls, residual checks and daily equity reconciliation. Scripted decisions and account snapshots here provide replay fixtures only.
