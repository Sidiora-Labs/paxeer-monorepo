# Local trade diagnostics

From the repository root on a disposable, single-user Linux machine run

```sh
LPW_OUT="$(mktemp -d)" LPW_PORT=3570 tools/launchpad/e2e/run
```

Use an absolute, fresh output directory outside the checkout. The script builds the production web, Go processes and Solidity contracts sequentially. It deploys with new in-memory keys on an empty loopback Anvil 125, mines every second after setup and runs 20 desktop and 5 phone swaps. Allow time for a cold Next build. Set DIRECT=1 for a 20-swap run without the browser. The internal --built option assumes the same Next build, bin/ and compiled chain/ project are already present with no prior deployment.

Requires Bash, Python 3.11+, Node, npm, pnpm, the web Playwright Chromium, Go, Anvil, Hardhat's cached Linux solc 0.8.27, PostgreSQL 18 tools on PATH, Redis and OpenSSL. NATS is built with Go if absent. Sparse checkouts also need apps/perps/apps/web/public/static/charting_library, services/wallet/gateway/src/auth and services/platform/hosted/indexer/tests/fixtures. Keep loopback ports 18401-18410, 18443-18444, 18448, 25433, 31222-31224, 31379, 32222-32224 and LPW_PORT free. PostgreSQL uses local trust. Use a short output path for its Unix socket.

The production wallet requires the activated native deployment. This rig deliberately leaves that check intact. It sends direct local Router orders and observes visitor tabs. It cannot qualify wallet prompts or signed-in balances. It uses test ranking visibility, a second read endpoint on the same node for PnL, and pool-specific socket subjects. Identity, gateway, metadata and social services are absent.

Read service-status.json and stack-*/ logs even on success. direct.ndjson records submissions and receipts, readings.ndjson holds rendered text and requests, frames.ndjson holds projection commits and shots/ holds PNGs. report.py and screens.py take the output directory as their argument and regenerate projections.csv and screen.csv. Screen matching assumes the single six-decimal market used here. A miss or unchanged value gives no latency. Process success means the diagnostic ran, even if service readiness or screen agreement failed.

The browser probe opens coin, terminal, home and Explore together. It records
a desktop idle minute before the first order. The active minute starts at the
first receipt. Use the printed swap count (mining can change the rate).
The report counts API reads by screen including proxied authority, pool and snapshot reads, and 429s by endpoint.
The list cap is scoped to the row, footer fields to Platform activity.
Compare screen.csv with projections.csv by block for receipt-to-render and
receipt-to-commit times. The final coin holder capture follows the trade
capture. A missing tab, row or figure is not a successful measurement.

After the timed orders a new desktop context runs a separate 12-swap
load sample with only coin, home and Explore open. Filter readings by
size=budget and count requests by start time in the 60 seconds from
the first swap receipt. These extra swaps appear in direct.ndjson but
are excluded from the 25 order rows in screen.csv.
