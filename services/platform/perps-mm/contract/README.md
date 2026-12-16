# Paxeer contract inventory v1

Chain 125. [WIRE.md](WIRE.md) gives the selector or full topic zero, ordered ABI layout, indexed fields, returns and units for **every** entry. The frozen JSON files back the codec. Run `go generate` here only when deliberately updating the version and reviewing the diff. `go test ./...` compares the frozen layouts with both repository files and exercises typed packing and unpacking. It needs precompiles/{perps,pricefeed}/abi and modules/perps/keeper in the checkout. Builds need neither.

Use `Venue.EncodeCall(GetAccountSummaryForArgs{Account: house, Token: collateral})` for the two-address overload. Pass the same Args type and raw output to DecodeResult. EncodeResult is for fixtures. DecodeCall returns the signature and a generated Args value. DecodeEvent takes all topics including zero and the raw data, and returns a concrete event value. Use PriceFeed for 0x1020. The full decoding surface accommodates other participants. This library signs and submits nothing. Feed administration is outside maker scope.

## Maker scope and gaps

* Pin every read at one verified hash. Read getActiveMarketIds plus markets with exposure, getMarketConfig, getMarginTiers, getOpenInterest, getMarkPriceDetails, quoteMarket, getFundingDetails and getFundingState. Check the feed mapping via marketIdOf and getMarket against oracleSymbol, then getPrices in input order (64 maximum), or getPrice. Verify freshness, sources and timestamps separately. Feed mark differs from venue mark. Feed aggregation after transactions supplies no pre-transaction knowledge.
* Read getFeeTier, getAccount (cross equity and initial/maintenance margins), getAccountSummary(address,address) (idle, locked, position count), getProtocolAccounts, getUserOrderIds and getUserPositionIds. Hydrate getPositionDetails and getOrderDetails. Pin native balance, nonce, header, transactions, receipts, logs and gas separately through the chain reader. Unavailable or mixed snapshots are unknown.
* The only proposed maker writes are placeOrder, cancelOrder and cancelByCloid with a verified unique live mapping. LIMIT=0, STOP_LIMIT=1, TP=2, SL=3, MARKET=4, STOP_MARKET=5. TIF GTC=0, IOC=1, FOK=2, POST_ONLY=3. Status waiting=0, resting=1, filled=2, cancelled=3, expired=4 (modules/perps/types/state.go:35). Limit sizing uses limit, other non-limit sizing uses mark. Passive entry uses type 0, TIF 3, leverage 1e18, no collateral leg, nonzero finite Unix-second deadline. Zero means no expiry. Legacy bytes16 is big-endian market (8), b0 buy or b1 sell, level (1), generation (6). See TestLegacyBTC for a zero-deadline inherited example.
* Join OrderPlaced and OrderOptions on ID. Neither gives priority, exact size/filled base, leverage or protection history. Use getOrderDetails (views.go:404) and verified keeper transitions for intrablock changes, trigger resequencing and silent reduce-only shrink. Use original request and position/keeper history for TP/SL. OrderExecuted alone cannot close an order. OrderCancelled lacks reason and market, recover from order and request or keeper cause. Never credit waiting orders to executable depth.
* Fill has USD and signed maker fee, no exact base. Use both filled-base changes from transitions or unambiguous paired detail deltas. No USD division estimate. TradeSettled and FeeCollected add accounting evidence, never another trade. Position, distress, ADL and funding events lack complete base, basis and account state. Reconcile with position reads and keeper state, including deficits, liquidation slice basis, residue and funding index. Insurance and collateral token amounts use USDL6. A maker rebate is negative.
* Prices, base, dollars, funding ratios, leverage and rank are scaled by 10^18. Max leverage is integral. One bp is 1/10000 and ppm is 1/1000000. USDL uses 10^6. Round bid down, ask up, lots down. Below a lot, Base returns zero for omission. Check the minimum on stored floor notional. RequestUSD rounds up. Collateral credits floor, debits ceil. Seed is discovery only. Both OI views and OpenInterestChanged report **already marked** USD18 per side. Check against independent base via VerifyOI. Do not mark the view a second time. Class E effective cap requires listing age and the parameter table.

## Operator export v1

Produce an immutable UTF-8 JSON object per verified post-block state from the running keeper, on startup and every change, with a pinned confirmation of unchanged state for intervening heads. Required members are schema ("perps-params/1"), chain (125), height (decimal string), hash and parent (0x-prefixed 32 bytes), build (full Git revision), blockUnixSeconds (decimal string), params (complete GetParams value using modules/perps/types/params.go:51 JSON names, all integers decimal strings, booleans native, addresses hex), paramsSHA256 (lowercase hex SHA-256 of sorted-key compact params JSON). Preserve array order. Require the following even at defaults.

|No complete ABI getter|Export fields|
|---|---|
|Minimum, count, pause|min_order_value_usd (USD18), max_open_orders_per_account (count), paused (explicit boolean)|
|Admission and matching|market_order_max_values, limit_order_value_multiple, default_slippage_ppm, max_fills_per_order|
|Risk and economics|class_e_oi_caps, collateral_token, withdraw_floor_ppm, fee_tiers, rebate_tiers, insurance_share_ppm, funding parameters, premium interval, mark EMA, liquidation thresholds, slices, cooldown and backstop ratio|
|EndBlock budgets|sweep, scan, liquidation, slice, ADL, trigger and expiry counts per block|

Alongside this export take a same-hash keeper checkpoint of all orders, priority queues, hidden bases and ledger state. Reject missing fields, unknown build, unverified hash or parameter continuity, digest drift and ABI disagreement. Market enabled and fresh flags cannot establish pause state. No operator state was read here.

## Revision comparison

`git diff --exit-code 3b5682023b8c 46cc7701ed2f -- modules/perps src/modules/perps precompiles/perps precompiles/pricefeed modules/pricefeed services/platform/perps-data docs/perps` returned 0 with empty output. Each row covers all items in its group, including every corresponding WIRE entry.

|Item|Running source vs checkout|
|---|---|
|0x1015 functions, overloads, tuples and errors|identical|
|0x1015 event topics, indexing, emissions and omissions|identical|
|0x1020 calls, tuples, events and batch bound|identical|
|18 seed IDs, symbols, decimal steps, notional and collateral rounding|identical|
|OI, keeper limits, pause, sequence, matching and triggers|identical|
|Legacy client ID, rounding, synthetic receipt conventions|identical|

Source parity gives no assurance about deployed parameters or state.
