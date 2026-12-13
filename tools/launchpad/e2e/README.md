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

## Development pages with an injected wallet

From the repository root, with the prerequisites above, run

```sh
LPW_OUT="$(mktemp -d)" LPW_PORT=3834 GROUPED=1 tools/launchpad/e2e/run --pages
```

Use GROUPED=0 for an ordinary injected wallet. Chromium opens Create when
DISPLAY is set. Accept the rules and connect MetaMask. The rig generates a
fresh wallet in memory, funds it with mock USDL and local gas, and asks for
confirmation before signing. Close the page to stop. Without DISPLAY the
command checks the actual form, wallet balances, authority revision and all
seven readiness endpoints. Wait for `pages-ready` in LPW_OUT before driving
the browser. The rig submits 20 local swaps using separate generated traders
and rechecks health and authority ten minutes after the form is ready.
See `direct.ndjson` for mined approvals and swaps. Close the interactive
window to stop the stack or wait for the headless check to exit. For automation use
`require(process.env.LPW_OUT + '/chain/pages-wallet.cjs')` on a fresh
Playwright context as in pages.cjs. Supply a prompt callback and a record
callback for each request. Browser RPC reads use slow-rpc.cjs (300 ms per
item). The wallet and indexer use only local Anvil. The grouped wallet
executes both calls in one self-authorized EIP-7702 transaction.

The pages option uses Next dev, the verified local profile and a private
build of the Go API. Its overlay pins this run's mock USDL and registers
core_market for the private deployment in the revision builder and API.
Never ship those binaries. The gateway adapter exposes only the creation
capability from the API attestation. There is no identity, profile or
metadata backend. The ordinary production build and direct rig are unchanged.

The page origin is https://localhost:$LPW_PORT. Playwright forwards it to
Next on loopback. Ports 18401 through 18410 are API, sockets, stats,
portfolio, capability adapter, reserved metadata, Anvil, charts, indexer
and ranking. The TLS bridge uses 127.0.0.2. Keep the other ports listed
above free. Each run needs a fresh output directory and no existing services.
Use a disposable checkout with pnpm, npm, Go and solc caches. No account,
external RPC or staging configuration is needed.

The route can demonstrate local wallet prompts, receipt recovery and
projection reads. It uses a development server, so cold compilation and
routing overhead are included in timings. It cannot establish production
latency, public CORS behavior, identity or published metadata. Only count
rows actually rendered. Service readiness alone does not prove page data.
