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
