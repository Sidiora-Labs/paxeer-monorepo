# Perps quoter

`perps-quoter` maintains a bounded ladder of limit orders around the
pricefeed index. Orders are post-only by default. It uses one dedicated account on chain 125. Run exactly one
quoter for that account; it reconciles and cancels all of the account's orders,
including orders outside the configured market list when stopping.

The default mode is `dry`: it reads the chain and logs the intended cancellations
and placements, and sends no transaction. Set `PERPS_QUOTER_MODE=live` explicitly
to trade. Quoting always uses 1× leverage. It never approves tokens, deposits
collateral, transfers collateral or withdraws funds.

The index comes directly from the pricefeed aggregate. The venue copies it
into market state before reading the book and returns it as the second value
of `getMarkPriceDetails`. The mark also depends on the moving average of the
midpoint minus the index and the median of bid, ask and last trade. When our
orders dominate the book, centering on that mark feeds our old prices back
into our next quotes. The index breaks that feedback loop.

## Configuration

All amounts named `USD` are decimal dollar amounts, with up to 18 decimal
places. Market ids include zero. Durations ending in `_SECONDS` are whole seconds from 1 to 86400.

| Variable | Default | Meaning |
| --- | --- | --- |
| `PERPS_CHAIN_ID` | required: `125` | Expected chain id, checked against the node before signing. |
| `PERPS_RPC_URLS` | required | Comma-separated HTTP or HTTPS node endpoints. Startup selects an endpoint that answers with the expected chain id. |
| `PERPS_QUOTER_KEY_FILE` | required | Mounted regular file containing one hexadecimal secp256k1 private key, optionally prefixed with `0x`. Permissions must be `0600` or `0400`. Used in dry mode to identify the account too. |
| `PERPS_QUOTER_MARKETS` | `all` | All active markets, or distinct comma-separated unsigned market ids. |
| `PERPS_QUOTER_GUARD_MOVE_BPS` | `0` | Stop an individual market beyond this move in either direction. 1000 means 10%. Zero disables the common threshold. |
| `PERPS_QUOTER_GUARD_MARKET_BPS` | empty | Overrides by active numeric market id, for example `2=1500,7=1800`. Each threshold is a whole number from 0 through 9999. Zero disables that market's move test. Unknown ids, duplicate ids and bad numbers refuse startup. |
| `PERPS_QUOTER_GUARD_WINDOW` | `30m` | Look back this far for the high and low. Use a positive Go duration up to 24h. |
| `PERPS_QUOTER_MAX_LOSS_24H_USD` | `0` | Stop all markets at or beyond this rolling loss in dollars. Zero disables this test. |
| `PERPS_QUOTER_HISTORY_RPC_URLS` | `PERPS_RPC_URLS` | Ordered comma-separated HTTP(S) endpoints for historical reads only. |
| `PERPS_QUOTER_HISTORY_STALE_LIMIT` | `2h` | Positive Go duration limiting how much longer than a day a missing baseline may make the window. |
| `PERPS_QUOTER_GUARD_STATE_DIR` | unset | Required with either guard. Absolute path to a private writable persistent directory shared by successive processes for this account and mode. |
| `PERPS_QUOTER_GUARD_CLEAR` | empty | Clear only the listed market holds, each with its exact start time. |
| `PERPS_QUOTER_GUARD_CLEAR_LOSS` | empty | Clear only the account hold with this exact start time. |
| `PERPS_QUOTER_FIRST_MARKET` | none | Market that is worked on first and looked at again after every other market with transactions. |
| `PERPS_QUOTER_LEVELS` | `2` | Levels per side, from 1 through 16. |
| `PERPS_QUOTER_SPREAD_BPS` | `10` | First level's distance from the index, in basis points. |
| `PERPS_QUOTER_STEP_BPS` | `10` | Additional distance per level, in basis points. The outermost distance must be below 10000. |
| `PERPS_QUOTER_LEVEL_USD` | `25` | Maximum notional of each level before lot rounding. |
| `PERPS_QUOTER_REFRESH_BPS` | `5` | Absolute index movement from the ladder's anchor that renews the ladder. |
| `PERPS_QUOTER_INVENTORY_OFFSET_BPS` | `0` | Whole basis points. Zero keeps quotes unchanged. A positive value moves both quotes of a market toward the side that reduces its position by at most this offset. Offset plus refresh must be smaller than spread; outermost ladder distance plus offset must be at most 9999. |
| `PERPS_QUOTER_MAX_INDEX_GAP_BPS` | `30` | Additional room outside the outer level and configured inventory offset, whole basis points from 1 to 1000. |
| `PERPS_QUOTER_MAX_CROSSED_GAP_BPS` | `0` | Whole basis points from 0 through 1000. Zero disables moving quotes around another account's order. A positive value caps the distance of each moved level from the index and requires `PERPS_QUOTER_FILL_CROSSED=false`. |
| `PERPS_QUOTER_FILL_CROSSED` | `false` | Exactly `true` or `false`. Allow one ordinary limit per market per round against a strictly better maker price. |
| `PERPS_QUOTER_MAX_QUOTE_AGE_SECONDS` | `30` | Age that renews the ladder even without a price move. |
| `PERPS_QUOTER_MAX_POSITION_USD` | `500` | Absolute position cap per market, measured at the higher of mark and index. |
| `PERPS_QUOTER_MAX_PRICE_AGE_SECONDS` | `10` | Maximum age of both the pricefeed timestamp and the block against the local clock. The chain must also report the price as fresh. |
| `PERPS_QUOTER_INTERVAL_SECONDS` | `2` | Delay between rounds. |
| `PERPS_QUOTER_REFUSAL_LIMIT` | `3` | Consecutive transaction refusals before the market rests, from 1 through 100. Refusals of an order by its price do not count toward the limit. |
| `PERPS_QUOTER_COOLDOWN_SECONDS` | `30` | Rest after consecutive refusals. Refusals of an order by its price do not count toward the limit. Cancellation remains available. |
| `PERPS_QUOTER_MAX_TRANSACTIONS_PER_ROUND` | `8` | Maximum transaction attempts across all markets in a round, from 1 through 256. |
| `PERPS_QUOTER_MAX_OPEN_READS` | `2` | Maximum concurrent contract reads per client, from 1 through 256. |
| `PERPS_QUOTER_MODE` | `dry` | Exactly `dry` or `live`; other values refuse startup. |
| `PERPS_QUOTER_STOP` | `false` | Exactly `true` or `false`. `true` starts in cleanup mode and exits after checking the remaining orders. |
| `PERPS_QUOTER_HANDOVER` | `false` | Exactly `true` or `false`. A signal leaves resting orders for the next process when true; the stop variable still cancels them. |
| `PORT` | `8081` | Private health listener port. |

Spread, step and refresh bounds are positive integers below 10000. Enabled USD bounds
must be positive and fit below 2^128 fixed-point units. Invalid configuration
refuses startup. Configuration diagnostics omit the key file and the complete
RPC endpoint, including path credentials. Neither health responses nor refusal
logs contain the key or node credentials.

## Operating the guards

Keep the current offer sizes while enabling the guards. Use a private volume
that supports file locking, sync and atomic rename. Stop the previous sender
and check the book and index before the **first** activation. Mount an empty
directory owned by the quoter and initialize it once, with overwrite disabled.
Use a separate volume for dry runs.

```sh
export PERPS_QUOTER_GUARD_STATE_DIR=/var/lib/perps-quoter
(set -C && umask 077 && printf 'INIT\n' > "$PERPS_QUOTER_GUARD_STATE_DIR/guard.json")
export PERPS_QUOTER_GUARD_MOVE_BPS=1000
export PERPS_QUOTER_GUARD_WINDOW=30m
export PERPS_QUOTER_MAX_LOSS_24H_USD=3000
```

The first fresh index starts each market's history. A fall is measured from
the highest index, a rise from the lowest. At 1000 bp a move from 100 to
90 or 110 is allowed. One price unit farther stops the market. Even after
a long gap the first fresh index is checked against the last good one.
The ordinary stale-price and three-round rules still apply. Three agreeing
rounds and a price recovery cannot release a guard hold.

For full coverage from the first round, include a node retaining more than
24 hours of headers, historical contract state and complete collateral logs
(about 455,000 blocks per day). Block 1 is unnecessary. The quoter tries
the list in order, passing over pruned nodes for a full day. It checks the
chain ID and a shared block hash against the trading node. Historical
connections never sign or send orders. The trading node supplies the current
account and new logs.

The first scan takes about 228 log requests of up to 2,000 blocks each.
The guard saves cumulative external flows through the current height and
resumes at the next block, including after handover. Each minute it saves
height, block time, index equity and cumulative flows. The newest sample
at least 24 hours old supplies the baseline. Trades, fees and funding count.
Deposits, withdrawals and transfers do not. Only initial startup and gaps
(including minutes before sampling began) need older data.

On a fresh volume with only short history the oldest readable point stays
fixed while the window grows. Check `guard.historyShort` and
`guard.historySeconds`. Below one hour `guard.reason` is
`historyTooShort` and no offers are placed. From one hour the house can
quote subject to both brakes. If a full baseline later falls in a gap
and cannot be recovered, the previous point stays fixed. From the first
missing minute `historyStale`, `historyStaleSeconds` and warnings report
the extension. Beyond the stale limit `historyExpired` stops offers.
An unreadable result gives `historyUnavailable`, a disk failure gives
`stateUnavailable` and an actual loss hold gives `loss`. Watch
`guard.reason` in health and `reason` in logs and guard state.
All stops drain resting quotes. Venue reduce-only orders remain available.

Allow space for 26 hours of samples (at most 1,561), the baseline and
up to 8,192 account flow changes by block. The guard file is capped at
16 MiB, with up to another 16 MiB during atomic replacement. Leave free
space for filesystem overhead. An exceeded bound stops quoting.

Every restart, new image and handover must use the same current volume.
Keep the guard settings in place. Never repeat initialization or restore an
older snapshot to clear a hold. An unreadable account or missing, damaged
or interrupted state freezes new orders and starts cancelling resting orders
on the first affected round. The quoter retries each round under the normal
transaction budget. Keep gas available. If the volume has a `guard.next`
file, stop quoting and have the owner reconcile both versions before restoring
the latest complete state. There is no timeout that authorizes a fresh start.
Only one sender may run. Keep old images stopped and deny them the signing
mount. An old binary has no knowledge of these holds.

Read the private health response's `guard` object or the once-per-minute
`quoter guard` log. The list `held` gives each market id, `since`, `low`,
`lowTime`, `high` and `highTime` at the trigger. The account fields include
`lossSince` while held, `result24hUsd`, `limitUsd`, `asOf`, `unreadable` and
`historyUnreadable`. Guard prices and results are decimal strings. A blank
result is unavailable or disabled. Keep these logs and health routes private.

After checking the feed, the account and the cancellations, set the relevant
variable on the **next** process. Replace the example ids and timestamps with
the exact values from `held` or `lossSince`. A single id and time is enough
to clear one market.

```sh
export PERPS_QUOTER_GUARD_CLEAR='2=2026-12-14T19:50:36.123456Z,7=2026-12-14T19:50:37Z'
export PERPS_QUOTER_GUARD_CLEAR_LOSS='2026-12-14T20:01:02.345Z'
```

Restart with those settings, verify the named holds have cleared and omit
the clear settings on later starts. The matching market starts a new window
at the fresh index. Other markets keep their windows. The account clear
starts counting from current index equity until the rolling cutoff passes it.
This permits another full loss. Old timestamps cannot clear later holds.

## Fund the account

The owner supplies native coin for transaction gas and deposits collateral
before starting live quoting. The venue uses USDL with 6 decimals at
`0x85FcD13735F4309833A503EE804ea32395851479`; the perps precompile is
`0x0000000000000000000000000000000000001015`.

Using the quoting account's wallet, approve the intended USDL amount to the
perps precompile, then call `deposit(token, amount)` with that token and its
6-decimal amount. For example, 1000 USDL is `1000000000` token units. Confirm
the deposit and inspect `getAccountSummary(account, token)` and
`getAccount(account)` before enabling live mode. Keep native gas funds available
for cancellation. Funding and withdrawal are owner operations.

Mount the key file outside the image, readable only by its owner, and set the
required variables. Start with `PERPS_QUOTER_MODE=dry` and inspect the logged
`quoter place` and `quoter cancel` actions. Each action identifies market, side,
level, round, client id, price, notional and base size. Logged prices, sizes,
positions and USD notionals use the venue's 18-decimal integer scale.

The shared service image accepts `SERVICE=perps-quoter`. Its image is published
as `ghcr.io/sidiora-labs/perps-quoter` alongside the indexer, gateway, explorer
and portal images. The owner pulls the quoter image by its published digest.
The deployment registry makes it an owner-started private manual process with
zero default replicas and no automatic restart. Start one instance after
funding; keep its health port private. The key is a mounted file, not an
environment value containing the key.

## Bounds and reconciliation

Each market round reads the market's tick and lot, index, mark, block time, pricefeed timestamp,
open orders, position and account collateral. Bids round down and asks round up
to the tick. Sizes round down to the lot; levels whose resulting notional is
below the supported venue minimum of 10 USD are omitted. Orders use the
canonical `placeOrder` entry point with a client id and zero collateral amount.

The ordinary maximum absolute distance from the current index in basis points is
`spread + (levels - 1) * step + inventory offset setting + max index gap`.
The comparison uses the actual tick-rounded price without truncating the
distance. It applies to resting orders, including those found at startup,
and to every placement after the final price and account read. An order
exactly on the boundary qualifies. A coarse tick can exclude a level.

Before ordinary replacements, the engine inspects the resting markets and
spends the shared transaction budget on unsafe cancellations first, even
ahead of the preferred market. A market with an outstanding unsafe order
cannot place a replacement. A large simultaneous move may need multiple
rounds to drain the book. A failed cancellation consumes an attempt too.

A round first reads every market at one block. A market whose orders already
match its plan is done for the round; `quiet` in the `quoter round` log line
counts these. Every other market is read again on its own before anything is
sent for it. When the sweep fails or exceeds 30 seconds, individual reads cover
resting markets first.

Markets with transactions follow one another, so a move of all prices makes a
round long. `PERPS_QUOTER_FIRST_MARKET` names the market that does not wait for
its end: it goes first, and after every other market with transactions it is
read again and, when its price has moved, brought to its new plan.

Snapshot reads run side by side at one block under `PERPS_QUOTER_MAX_OPEN_READS`.
A node response containing `rejected due to rate limit` is asked again up to eight
times, with waits growing from 50 milliseconds to 6.4 seconds, within the read
context deadline. Order details are read for the
market being quoted and for newly seen order ids; the client retains only each
id's market. A closing snapshot follows
only a transaction for that market, including a refused transaction. Otherwise
health reports the last snapshot read, and dry rounds take no closing snapshot.
The `quoter round` log line includes its duration in `seconds` and counts busy
answers received during that round in `busy`. The `position_limited` field counts
quotes omitted by the position cap across quoted markets, including targets
refused by the position check before placement. Collateral and self-cross
omissions do not add to this count.

Client ids encode market, side, level and round. Reconciliation retains matching
orders and cancels obsolete orders by client id (by order id for an order without
a client id). An in-band obsolete order that has a successor on the same side and level
is cancelled only after the successor rests, so both sides stay quoted during a
renewal. When prices rise the asks are replaced first, when they fall the bids.
If a successor does not fit beside the old orders because of the position cap,
the collateral or a self-cross, one old order at a time is cancelled to make room
for it. A placement refused for any reason other than its price, or a failed cancel withdraws the remaining old orders of the market. A filled or
partially filled ladder is renewed around the current index. Repeating a round
after a refusal preserves the intended client ids. An uncertain submission
retains its signed transaction and nonce until its receipt is resolved. When the
node answers that no block is open, the same signed transaction is sent again up
to three times within about two seconds.

On the first snapshot of each market after startup, the engine tries once to
keep its resting ladder. It keeps the orders only when all five conditions hold:

1. The market is selected, its price is fresh and it is outside cooldown.
2. At least one order rests; every client id decodes for this market and all
   orders carry the same round.
3. The client ID timestamp is at most two seconds ahead of the local clock and
   its age is below the quote lifetime.
4. An integer anchor reproduces every resting order exactly once, with no
   missing or extra orders, using the current ladder settings and position cap.
5. Every order is within the index band and the current index has not moved from that anchor by the refresh threshold.

At each renewal, the engine computes a whole basis point offset from the filled
position divided by the position limit in base units at the renewal index,
capped by `PERPS_QUOTER_INVENTORY_OFFSET_BPS`. Both price factors rise for a short
position and fall for a long position. Flat positions and limits rounded to zero
base units use zero. The anchor and offset stay together until renewal; tick
rounding, lot rounding and level notional bounds still apply.

The engine derives the anchor from the intersection of the bid and ask rounding
intervals, using integer arithmetic and the existing snapshot. With an enabled
offset, it first tries the offset implied by the current position and index,
then neighboring whole offsets outward through the configured bound in the
position's direction. A flat position tries only zero. The first anchor and
offset that reproduce the complete resting ladder are retained. A successful
`quoter keep` log identifies the market, original round and order count. The
quote lifetime still starts at that original round. If keeping fails, ordinary
renewal applies; the engine does not retry keeping after a renewal or cooldown.

Each round attempts at most `PERPS_QUOTER_MAX_TRANSACTIONS_PER_ROUND`
transactions across all markets, counting cancellations and placements, including
refusals. The range is 1 through 256; the default is eight. Each transaction waits
for inclusion before the next is submitted, so at most one signed transaction is
outstanding. The first attempt that would exceed the budget ends the transaction walk. Subject to unsafe cancellations, the next round starts at that market, walks
once around the list in order, and resets to the first market after a walk
finishes without a transaction refused by the bound. The final market receives
its closing snapshot after any transaction; unreached markets retain their last
observed health. Cancel and place logs describe submitted transactions or dry
plans. Obsolete orders without a successor are cancelled first. A replacement
starts only when the placement and its cancellation both fit in the round's
bound; otherwise the old order stays until the next round. Shutdown drains all orders independently of the round budget,
confirming each cancellation before sending the next.

Dry and live quoting also work through a node that does not serve the pending
tag. When the node returns a JSON-RPC error for the pending account count, the
quoter uses the mined count and waits sixty seconds before asking for the tag
again. Its retained signed transaction remains the record of the one transaction
in flight; the next transaction uses the mined count as its nonce after that
receipt is resolved. A transaction sent elsewhere from the same account can
therefore cause a nonce conflict, counted as a refusal. On a node that serves the
pending tag, the quoter still waits while pending and mined counts differ.
Transport failures, timeouts and unreadable responses remain failed chain reads.

The sum of each side's resting base exposure plus the signed current position
must fit the position cap at the higher of mark and index. Levels that would breach it are
omitted. If a position passes the cap, orders that would grow it are withdrawn;
the reducing side may remain. Price moves can change the dollar value of an
existing position; the cap bounds new quoting exposure rather than liquidating
that position.

Before every live placement, the account is read again. Available collateral is
bounded by equity less initial margin, idle collateral and withdrawable
collateral. Each new order reserves its full 1× notional at the highest of its
limit, the mark and the index, plus the account's taker fee. Existing reservations and
placements in other markets consume the same account budget. A level that the
account cannot cover is omitted. Dry planning also shares a conservative budget
across markets and does not spend anticipated cancellation proceeds.

A disabled market, missing or nonpositive index, loss of a previously valid
mark, or stale price withdraws quotes. The feed time, block time and timestamp
read from a resting client ID may lead the local clock by up to two seconds.
The maximum ages and the block-to-feed age check are unchanged. After excessive
clock lead, a still-ahead clock must be within tolerance for two rounds before
quoting resumes. This prevents repeated replacement and withdrawal when the
clock swings across the limit.
One failed snapshot suspends placement. Two consecutive failures or expiry of
the last good price trigger cancellation. Cancellation requires a responsive
transaction path. Fresh valid reads allow recovery.

On the first fresh observation, the engine compares the index with the mark.
An absolute difference greater than 10% of the mark, or a zero or missing mark,
starts the same hold as an index jump. The warning includes the mark. At exactly
10% or closer the first round can quote. Once the hold clears, a persistent
difference does not block quoting. If no mark has yet been available, the
confirmed index is the risk price until a valid mark arrives.

An index move strictly over 10% from the last index withdraws orders and logs
`quoter index jump`.
Quoting resumes on the third consecutive fresh round with no further jump,
counting the changed observation as the first. A reversal over 10% restarts
the count. Multiple reads in a round cannot shorten the hold.

With `PERPS_QUOTER_MAX_CROSSED_GAP_BPS` positive, the engine checks whether the
first post-only ask would cross another account's bid, or the first bid would
cross its ask. The venue has no best-price view. Read-only post-only simulations
at the snapshot block find the first clear tick by binary search within the gap.
The probes use no client ID and exclude the account's own opposite orders.
They do not submit transactions. A crossing at the last allowed tick omits that
side. At index 1529.41, spread 25 bp, tick 0.01 and another bid at 1562.13,
a 300 bp limit puts the first ask at 1562.14. A 100 bp limit omits the asks.

Every moved ask adds the same positive tick distance to its ordinary rounded
price. Every moved bid subtracts it. The sizes are recalculated at these prices
and rounded down to lots. The configured gap replaces the ordinary index band
only for the moved prices, including on the final read and while resting.
Outer levels beyond it are omitted. The position, collateral, self-cross and
transaction limits still apply. These orders remain post-only. The engine
rechecks a moved side each round and uses the ordinary refresh threshold and
quote lifetime. A price refusal during a race leaves the market eligible to
retry next round. At zero there are no extra reads or changes to the ladder.

With `PERPS_QUOTER_FILL_CROSSED=true`, a read-only post-only simulation one
tick better than the intended limit tests for a strictly better price at the
same block. Only a typed crossing refusal permits a regular good-till-cancelled
limit at the original ladder price and size. It can fill at the resting
maker's price and leave a remainder at the ladder limit. The book can change
before inclusion. The same position, collateral, fee, self-cross, index and
transaction bounds apply. A second attempt on that market in the same round
is post-only, including on a preferred-market revisit. With the default
setting there is no simulation and every order is post-only.

No buy can stand at or above the account's lowest
sell. Transaction refusals are logged with a sanitized venue reason and counted
per market. A refusal with reason `PerpsPostOnlyWouldCross` is logged and counted
in the market's total, but does not change its consecutive refusal count, start
a rest or end the placements of the round. While an order of another account
rests beyond one price of the plan, the other orders of the plan stay and the
refused order is tried again in the next round. Other refusals count toward the
refusal limit; at that limit, the market withdraws its quotes and rests until the
cooldown ends. Fresh prices and collateral checks still apply when it resumes.

## Stop and health

`SIGINT` or `SIGTERM` stops new quoting. With the default
`PERPS_QUOTER_HANDOVER=false`, it starts cancellation with a separate two-minute
cleanup context. With `PERPS_QUOTER_HANDOVER=true`, it reads the account's orders
once and exits without cancelling. The final `quoter stopped` message includes
`handover: true` and `ordersLeft`; remaining orders are a successful handover.
An unreadable book reports `-1` and exits nonzero.

Starting with `PERPS_QUOTER_STOP=true` always follows the cancellation path before
any quoting, even with handover enabled or a simultaneous signal. Use
`PERPS_QUOTER_MODE=live` for a stop invocation that should cancel live orders.
The stop variable is checked before each round; changing a parent shell's
environment does not change an already running process, so signal that process
to stop it.

Cancellation clears every open order of the account, including inactive and
unselected markets, then independently reads the book. The final `quoter stopped`
message reports `ordersLeft`. Successful cancellation requires zero. A failed
read reports `-1`, and unresolved orders or an unreadable book exit nonzero.
Dry mode logs intended cleanup and sends nothing; if live orders already exist,
its cancellation reports their nonzero count and exits nonzero. Keep the node
reachable and the account funded for gas until cancellation finishes.

Only one process may send transactions for an account at a time. Start the next
process after the previous one exits. For a restart that retains quotes, enable
handover on the previous process, signal it and wait for its exit before starting
the next process with the same ladder settings. Handover sends no transactions
after the signal; overlapping senders can still conflict on orders and nonces.

`GET /healthz`, `/healthz/live` and `/healthz/ready` return the mode, last round
time, and per market the actual resting orders, signed position in base units,
last refusal, total and consecutive refusal counts, rest-until time and last
read error. Planned dry orders appear in logs; health shows the actual book.
Health and the `markets` array of the round log include `index`, `mark`,
`markGapBps` (signed, 10000 times mark minus index divided by index),
`bestBid` and `bestAsk` for each market. Best prices are for this account
only. Missing prices are empty strings and an unavailable gap is zero.
`quoter mark apart` warns when the absolute gap exceeds 50 basis points, at
most once per ten minutes per market. `quoter mark recovered` records the
return to 50 or less.

The response also includes `transactionsLastRound`, the number of live transaction
attempts in the last round (zero in dry mode). Readiness returns 503 before the first completed round, when rounds cease, and
after shutdown. Shutdown also reports the verified remaining order count.
