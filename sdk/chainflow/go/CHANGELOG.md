# Changelog

## 0.2.0

Breaking change. `MarketRecord` accepts null for `price`, `change_24h`, `perp_mark_price`, `perp_index_price` and `perp_basis_bps`. Optional `price_status` preserves unknown values.
A 503 with an empty or non-JSON body now retains its HTTP status.

- Check `Price` and `Change24h` for `nil` before dereferencing. The three perpetual fields now use `*float64` too.
- Use `row.JSON.Price.IsMissing()` to distinguish omission from explicit null. Check `PriceStatus` for `nil` before reading it.

## 0.1.0

- Read feed prices, TradingView data, market summaries and explorer activity on Paxeer v7.2.0.
- Check gateway liveness without credentials. Use separate credentials for REST reads, token issuance and WebSocket upgrades.
