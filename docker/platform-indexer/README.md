# Names-only serving

Run the image with `serve`, `LAYERX_INDEXER_NAMES_ONLY=1`, `LAYERX_INDEXER_EVM_URL`,
`LAYERX_INDEXER_START_BLOCK` and `LAYERX_INDEXER_NAMES_ADDRESS` (or the five
role addresses). For HTTPS RPC set `LAYERX_INDEXER_EVM_CA_DER`. Mount the
store at `/data` or set `LAYERX_INDEXER_DB` to a file in a dedicated directory.

Terminate TLS at the edge and set `PORT` to its HTTP target port. Leave the
indexer's TLS settings unset. `LAYERX_INDEXER_LISTEN` defaults to
`127.0.0.1:8095` and must use a different loopback port from `PORT`.
The public IPv4 and IPv6 listener serves `/api/v1/` (GET, HEAD, POST and
OPTIONS without credentials) and `/healthz` (the status and body of
`/readyz/names`). Without `PORT` the indexer runs alone.

`LAYERX_INDEXER_NAMES_READY_LAG` sets the maximum number of blocks the
index may trail the observed head for names readiness. It defaults to 100
and accepts nonnegative whole numbers. Set it to 0 to require an exact
match. The source must be healthy and fresh, and the names cursor must
match the indexed cursor. The response includes `lag` in blocks. If either
height is unknown or the peer reports a head below the indexed cursor,
`lag` is null and the probe returns 503.
