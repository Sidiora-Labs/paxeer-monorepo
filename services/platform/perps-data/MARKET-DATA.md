# Price freshness

The following fields appear on every row in `GET /api/tickers`, `GET /api/ticker/{symbol}` and their `/api/markets` aliases, in `GET /api/markets` and `GET /api/markets/{symbol}`, on `markets@all` and `<SYMBOL>@market` snapshots and updates, and on the GraphQL `Market` type.

| Field | Meaning |
| --- | --- |
| `price_time` | The price feed's own timestamp in Unix milliseconds is null when the price is unknown. |
| `price_stale` | The chain reports a stale price as true and a fresh price as false, with null when its verdict is unknown. |
| `price_max_age_ms` | The chain's maximum price age in milliseconds is null when the limit is unknown. |

The feed is sampled every two seconds and its age limit every minute.
After 15 seconds without a valid price reading, all three fields are null.
A listed market without an aggregate has a null price time and a stale verdict.
The chain also checks market enablement and clock skew, so use its verdict
directly. The existing block times and prices come from the indexer and can
differ from the feed's latest reading.

# Prices 24 hours ago

Use the last observation at or before the 24-hour cutoff for each price.

| Response | Field | Meaning |
| --- | --- | --- |
| `GET /api/markets`, `GET /api/markets/{symbol}`, `markets@all` and `<SYMBOL>@market` | `price_24h` | The index price 24 hours ago pairs with `price`. |
| Same market responses, snapshots and updates | `mark_price_24h` | The mark price 24 hours ago pairs with `perp_mark_price`. |
| `GET /api/tickers`, `GET /api/ticker/{symbol}` and their `/api/markets` aliases | `price_24h` | The historical ticker price is the mark price 24 hours ago. |
| Same ticker responses | `mark_price_24h` | The mark price 24 hours ago pairs with `mark_price`. |

`mark_price_24h` is a number or null. It is null for a market listed less
than 24 hours ago or when there is no positive mark at the cutoff.
The index price never substitutes for a missing mark.

For a percentage change, use `100 * (current_mark / mark_price_24h - 1)`
when both marks are available. The market field `change_24h` remains the
fractional change from the first fill to the last fill in the window.
The ticker list's `24h_open` is the first fill price in that window.
