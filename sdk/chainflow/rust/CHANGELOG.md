# Changelog

Model compatibility notes for `sidioralabs-chainflow-data-gateway`.

## 0.1.0

- Response-only models are marked `#[non_exhaustive]`, so new response
  fields can be added in future versions without a breaking release;
  request models stay literally constructible.

- Read feed prices, TradingView data, market summaries and explorer activity on Paxeer v7.2.0.
- Check gateway liveness without credentials. Use separate credentials for REST reads, token issuance and WebSocket upgrades.
