# BTC pilot operator guide

## Start

Use one Linux amd64 replica with a dedicated account, trusted chain 125 RPC and a persistent private volume at /opt/mm/data (0700, UID 10001). Build from the three upload files or unpack payload.tar beside start.sh. Set MM_RPC, MARKETS=BTC, CAPITAL_USDL=20000 and MM_DATA. Keep the clock synchronized. Start ./start.sh with MODE=dry and no key. Expect approved=6 on fresh heads. Stop dry before signing.

Only after owner authorization, fund a fresh address with 20000 USDL and native gas. Set PILOT_ACCOUNT, the secret PILOT_KEY and OWNER_APPROVED=BTC_PILOT_20000 on the signer only. Use MODE=setup once. Expect two simulations and two successful receipts, verified collateral and ENROLL_NONCE. If interrupted, inspect the allowance, receipts, collateral and committed nonce before proceeding. Never repeat a deposit blindly.

Verify ENROLL_NONCE independently. Set it and GAS_TOKEN_USD (conservative whole dollars per native unit), then MODE=live. Keep the key exclusive. Allow at least 10.2 native units for the live gas reserve plus operational costs. Disable automatic restarts. Never move funds during the session.

## Read a minute

Run MODE=watch ./start.sh separately with PILOT_ACCOUNT and no secrets. Expect three bids and three asks near the index, remaining BTC sizes, signed position, collateral, venue equity and change from 20000. Newest quote age uses the pinned planning second inferred from deadline minus 60. Watch excludes native gas. The live log reports inventory and gas-adjusted losses in 18-decimal integer units. Inspect journal.json for actual receipts. Loss limits are 200 USDL daily and 400 total from peak or inception.

Expect orders=6 between renewals, fewer on fills or skipped crosses. Every 50 seconds the pilot drains and refills without overlapping depth. A 60 bp outer quote can sit outside the market order reach. Repeated gaps, growing inventory, missing heads or an old watch height need attention.

## Stop and reset

Create stop in MM_DATA or send TERM or INT. Wait for halt verified zero and independently confirm orders=0. A pull leaves inventory. Assign an operator to manage it. A dead process relies on block-time expiration after the 60-second deadline. Chain stalls delay expiry. Preserve the volume and stop any second writer.

Resolve the cause and verify every nonce and hash. Remove stop. With authorization, put only the current StopID from journal.json into a 0600 file named reset in MM_DATA and restart live. Reset requires an empty book and clear risk conditions. It preserves loss anchors. Never discard the journal or automate resets.

## Refusals

- Missing authorization, wrong key, invalid account, market, capital, RPC or nonce means fix inputs before signing. Keyless modes reject keys.
- Short balance, existing collateral, active account or used directory means review funding and account history. Failed simulation, receipt or verification requires independent reconciliation.
- Stale or future price, invalid prices or registry mismatch means check feed, head lag, clock and BTC grid. A post-only cross skips that level.
- Margin, leverage, position or gas veto means stop adding and inspect risk, fees and balances. Daily loss, total loss and session ended stay closed while the trigger persists.
- Watchdog, revert, changed head, nonce mismatch, missing receipt or unverified drain means treat orders as live. Inspect the preceding cause and use an independent RPC. Keep the drain running. Missing or mismatched reset leaves the incident latched.
