# incipio explorer link

Run one replica. The link reads public Paxeer (chain 125) HTTP projections and fills existing Blockscout tokens. It needs no launchpad database, broker, RPC access, wallet or migration.

## Environment

| Variable | Meaning |
| --- | --- |
| API_URL | Required public data API base, same as NEXT_PUBLIC_DATA_API_URL |
| METADATA_URL | Public metadata gateway base, same as NEXT_PUBLIC_METADATA_API_URL. Defaults to API_URL for a combined origin |
| EXPLORER_DATABASE_URL | Required pgx connection string for the explorer writer using the restricted login |
| DENY_LIST | Comma-separated 0x contract addresses, case insensitive. Required for writes. Include every address from MARKET_CHAINFLOW_TOKENS, currently four |
| DRY_RUN | Defaults to true. Logs proposed counts and issues no UPDATE |
| INTERVAL | Go duration from 1s to 24h, default 60s |
| PORT | HTTP health port, default 8080 |

Use HTTPS for both origins. Only loopback tests may use HTTP. Set bases before the resource paths, including any gateway prefix. Inject the database connection through the runtime secret manager. Never put it in an image or command line.

## Release

1. Have the DBA provision a dedicated login with no inherited permissions, using the normal database CONNECT and public schema USAGE. As the table owner, with psql already pointed at the explorer database, run from the repository root

   ```sh
   psql -X -v ON_ERROR_STOP=1 -v role=explorer_link -f services/launchpad/explorer-link/grants.sql
   ```

   The file grants seven column reads and six column writes on public.tokens and execution of a restricted function for the two public address tags. Reapply it before upgrading the writer. Use a direct PostgreSQL connection supporting startup parameters.
2. Build from the repository root

   ```sh
   docker build -f services/launchpad/explorer-link/Dockerfile -t explorer-link .
   ```

   Inputs are this module's go.mod, go.sum and three production Go files, sdk/launchpad/shared/go.mod and interfaces/v2/{types,validators}.gen.go under that module, plus services/launchpad/metadata/go.mod and its pkg/types/types.go. The scratch image contains the static binary and CA bundle.
3. Prefer the database's private DNS name on its network. For the public endpoint restrict ingress to the service's egress IP, use the certificate hostname and sslmode=verify-full, and set sslrootcert to /etc/ssl/certs/ca-certificates.crt or a mounted provider CA. Set the environment in the scheduler. With exported variables on a private Docker network named explorer, a dry run looks like

   ```sh
   docker run -d --name explorer-link --network explorer -p 127.0.0.1:8080:8080 \
     -e API_URL -e METADATA_URL -e EXPLORER_DATABASE_URL -e DENY_LIST \
     -e DRY_RUN=true explorer-link
   docker logs explorer-link
   curl -i http://127.0.0.1:8080/health
   ```

4. Check the counts against the public pool list and the deny list. Replace the dry-run container with the same configuration and DRY_RUN=false. Check GET /api/v2/tokens/{tokenAddress} on the explorer after the next cycle. Update the deny list before expanding Chainflow coverage.
5. Stop the service with SIGTERM or `docker stop explorer-link`. Last written values stay in place. The next start rereads the public API immediately.

## Data and scheduling

GET /v2/pools?sort=new&limit=50 follows nextCursor. The current ranking publication caps the snapshot at 100. When saturated, the link also pages through explorer contract hashes in groups of 100. It sends remaining public token addresses to GET /metadata/batch?addresses=... and accepts only a matching canonical token and pool with matching healthy stats. Unknown addresses get a placeholder without a pool. An older coin beyond the ranking cannot be discovered this way until the explorer has its row.

The same metadata batch supplies name, symbol and images.logo (the public HTTPS logo route). The web swap picker uses this endpoint. POST /v2/pools/stats:batch reads up to 25 poolAddresses alongside metadata. It serves the same market.stats projections as GET /v2/pools/{poolAddress}/stats. No currency conversion or floating point rounding is applied.

| Coin header | Quote asset units in USD | public.tokens |
| --- | --- | --- |
| Price | spotPriceWad / 10^18 | fiat_value |
| Market cap | circulatingMarketCapUsdlRaw / 10^6 | circulating_market_cap |
| Volume 24h | volume24hRaw / 10^6 | volume_24h |

The explorer field holds the circulating valuation. Zero circulation and zero volume are valid. Missing or invalid figures, nonpositive price, unavailable valuation, quarantined stats and invalid source positions skip that quote. Name, symbol and icon are fill-only. A missing or rejected logo leaves the icon untouched and other fields eligible. Logos must be HTTPS with a host, no credentials, query or fragment and at most 512 bytes before and after URL escaping. Neither timestamp is changed.

A move of 10x or more in either direction from a positive stored price holds the row for one normal interval. The next cycle writes the latest reading if it is between half and twice the held price inclusive, from the same pool and at an equal or newer sourceUpperPosition (height, transaction index, log index). Older positions cannot replace the held observation. A different jump starts a new hold. A return to ordinary prices clears the hold and follows normal update rules. Holds live in memory and expire on a missing or invalid reading, failed snapshot or restart.

A failed HTTP snapshot results in no writes. Comparisons use batches of 25 on one connection. For each batch, the writer also attaches Launched on incipio to matched coins and incipio bonding curve to their pools, even when prices are unchanged. Dry runs skip tagging. Each changed row gets a separate autocommit UPDATE rechecking the price and missing fields. A later database error can leave earlier updates committed. Every statement has a 2s timeout and a 150ms lock timeout. Busy rows wait for the next regular cycle. Outages double the start interval up to 8 times the setting. Cycles never overlap.

GET /health returns 503 until a successful cycle, then 200 until the last success is older than five intervals. Use it for readiness. One JSON log per cycle includes elapsed_ms, next_ms, dry_run, a redacted error category, and counts. Found counts matched rows with usable quotes. Changed and the column counters represent proposed changes in dry run. Skips distinguish Denied, Uncatalogued, Missing, Invalid, JumpHeld, Unchanged and Busy. Missing includes extra metadata tokens absent from the pool list, once per cycle. JumpWritten counts only successful jump updates and stays zero in dry runs.

## Verification

From this directory run `go build ./... && go vet ./... && go test -count=1 -v ./...`. For standalone builds set GOWORK=off. Run as a non-root user with PostgreSQL 18 utilities under /usr/lib/postgresql/18/bin or set PG18_BIN. Confirm TestPostgres passes. It creates and stops an isolated Unix-socket-only cluster in a temporary directory and applies grants.sql through psql. A missing installation or root user skips the integration test. The testdata captures are sanitized public responses from 2026-12-15. The metadata batch contains 13 tokens. Two have no corresponding pool or stats in the earlier 11-pool captures. The replay checks their rows stay untouched.
