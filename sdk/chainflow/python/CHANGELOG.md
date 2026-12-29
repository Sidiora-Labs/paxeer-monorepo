# Changelog

## 0.2.0

Breaking change. `MarketRecord` accepts null for `price`, `change_24h`, `perp_mark_price`, `perp_index_price` and `perp_basis_bps`. Optional `price_status` preserves unknown values.

- Guard `price` and `change_24h` with `is not None` so a real zero stays visible.
- Use `"price" in row.model_fields_set` to check presence. Accept missing and unfamiliar `price_status` values.

## 0.1.0

- Read feed prices, TradingView data, market summaries and explorer activity on Paxeer v7.2.0.
- Check gateway liveness without credentials. Use separate credentials for REST reads, token issuance and WebSocket upgrades.
