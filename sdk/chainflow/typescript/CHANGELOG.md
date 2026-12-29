# Changelog

## 0.2.0

Breaking change. `MarketRecord` accepts null for `price`, `change_24h`, `perp_mark_price`, `perp_index_price` and `perp_basis_bps`. Optional `price_status` preserves unknown values.

- Narrow `price` and `change_24h` with `!= null` before arithmetic. Use `??` for display so zero stays visible.
- Use `Object.hasOwn(row, "price")` to check presence. Accept missing and unfamiliar `price_status` values.

## 0.1.0

- Read feed prices, TradingView data, market summaries and explorer activity on Paxeer v7.2.0.
- Check gateway liveness without credentials. Use separate credentials for REST reads, token issuance and WebSocket upgrades.
