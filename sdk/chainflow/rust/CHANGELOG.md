# Changelog

Model compatibility notes for `sidioralabs-chainflow-data-gateway`.

## 0.2.0

Breaking change. `MarketRecord` accepts null for `price`, `change_24h`, `perp_mark_price`, `perp_index_price` and `perp_basis_bps`. Optional `price_status` preserves unknown values.

- Match `price` and `change24h` on `Some(value)` and `None` before doing arithmetic.
- Missing and null prices both decode to `None` and serialize as `null`. Use `price_status.as_deref()` to check for `Some("held")`.

## 0.1.0

- Response-only models are marked `#[non_exhaustive]`, so new response
  fields can be added in future versions without a breaking release;
  request models stay literally constructible.

- Read feed prices, TradingView data, market summaries and explorer activity on Paxeer v7.2.0.
- Check gateway liveness without credentials. Use separate credentials for REST reads, token issuance and WebSocket upgrades.
