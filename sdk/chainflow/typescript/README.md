# Chainflow Data Gateway for TypeScript and JavaScript

Use this client to read prices, TradingView history, market summaries and
explorer activity on Paxeer v7.2.0 (chain ID 125). The default gateway
is `https://data.feed.chainflowtrading.com`, defined in
[`sdk/chainflow/typescript/src/client.ts`](https://github.com/Sidiora-Labs/paxeer-monorepo/tree/main/sdk/chainflow/typescript/src/client.ts).
Configure node JSON-RPC separately.

## Installation

```sh
npm install @sidioralabs/chainflow-data-gateway
```

<br />

## Quickstart

Save this as `quickstart.mjs` and run `node quickstart.mjs` after installation.
The public `GET /health` returns `ok` without a key. It checks the gateway
only. It cannot confirm data freshness or upstream availability.
With `REST_API_KEY` set, the example also lists market prices. A withheld
price leaves the row in the list. A change of zero is a real value.

```js
import ChainflowDataGateway from '@sidioralabs/chainflow-data-gateway';

const client = new ChainflowDataGateway();
console.log((await client.gateway.listHealth()).trim());
if (process.env.REST_API_KEY) {
  for (const row of (await client.markets.list()).markets) {
    console.log(row.symbol, row.price ?? 'price unavailable');
  }
}
```

## Guarded market prices

The list and single summary share `MarketRecord`. The optional `price_status`
can be `ok`, `held` (last guarded price), `unavailable` or a future string.
Check each of `price`, `change_24h`, `perp_mark_price`, `perp_index_price` and
`perp_basis_bps` for null before doing arithmetic. The ticker list omits a
withheld market. A single ticker request returns HTTP 503 in that case.

Narrow `price` and `change_24h` with `!= null` before arithmetic. Use `??` for display so zero stays visible.
Use `Object.hasOwn(row, "price")` to check presence. Accept missing and unfamiliar `price_status` values.

## Main calls

| Operation | Client method |
| --- | --- |
| Gateway liveness | `gateway.listHealth` |
| Current price | `priceFeeds.list` |
| Market summaries | `markets.list` |
| Recent blocks | `explorer.listBlocks` |
| Mint a scoped token | `gateway.createWebSocketToken` |
| Open a markets stream | `webSockets.connectMarkets` |

See the [API reference](https://github.com/Sidiora-Labs/paxeer-monorepo/tree/main/sdk/chainflow/typescript/api.md) for parameters and response types.
Keep `REST_API_KEY` and `WS_MINT_KEY` on the server. Only the scoped
`WS_TOKEN` belongs in a WebSocket handshake. Never log the upgrade URL.

## WebSockets

Use this server-side Node.js example with the quickstart client and a separate `WS_MINT_KEY`. The request header overrides the REST key
for token minting. Minting does not install the returned token automatically.

```ts
const mintKey = process.env['WS_MINT_KEY'];
if (!mintKey) throw new Error('WS_MINT_KEY is required');

const credential = await client.gateway.createWebSocketToken(
  { symbol: 'btc' },
  { headers: { 'X-API-Key': mintKey } },
);
const streamClient = client.withOptions({
  wsMintKey: null,
  wsToken: credential.token,
});
const connection = streamClient.webSockets.connectPriceFeed('btc');

try {
  for await (const event of connection) {
    if (event.type === 'error') throw new Error('WebSocket connection failed');
    if (event.type === 'message') console.log(event.message);
  }
} finally {
  connection.close();
}
```

The feed uses `/ws/btc` and the token must have scope `btc`. Use scope `markets`
with `connectMarkets()` or `explorer` with `connectExplorer()` or
`connectExplorerAlias()`. Tokens last 300 seconds for a handshake; expiry alone
does not close an established connection. Mint a new token before a later
handshake after expiry. Automatic reconnection is opt-in through `reconnect`
options and a synchronous `onReconnecting` callback; arrange fresh credentials
before another upgrade.

The Node.js wrapper uses `ws`. The upgrade sends only the scoped token.
HTTP credential providers can be asynchronous. WebSocket token providers
must resolve synchronously.

## Authentication

Health needs no credential. REST reads select `restAPIKey` and minting selects
`wsMintKey`. The constructor reads the corresponding environment variables.

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `restAPIKey` | `string \| AuthTokenProvider` | - | REST key; not the WS minting key. Defaults to REST_API_KEY. |
| `wsMintKey` | `string \| AuthTokenProvider \| null` | - | WS minting key; used only for token issuance. Defaults to WS_MINT_KEY. |
| `wsToken` | `string \| AuthTokenProvider \| null` | - | Opaque 300-second, scope-bound token from POST /auth/ws-token. Checked at handshake, not forcibly expired mid-session. Defaults to WS_TOKEN. |

Declared schemes:

- `RestApiKey` API key in header `X-API-Key`
- `WsMintKey` API key in header `X-API-Key`
- `WsToken` API key in query `token`

<br />

## Errors

Non-success HTTP responses throw `APIError` instances with `status`, `headers`
and the decoded JSON payload in `error`. Non-JSON response text contributes
to the error message. Transport errors may have no HTTP status or headers.

```ts
import { APIError } from '@sidioralabs/chainflow-data-gateway';

try {
  const response = await client.gateway.listHealth();
} catch (err) {
  if (err instanceof APIError) {
    console.log(err.status, err.name);
  }
  throw new Error('Gateway request failed');
}
```

Transport failures use `APIConnectionError` or `APIConnectionTimeoutError`.
Review error fields before logging; raw bodies, URLs and headers may contain
credentials. HTTP 200 feed and UDF responses can contain application errors.

Documented error statuses: `400`, `401`, `403`, `404`, `405`, `413`, `415`, `426`, `429`, `500`, `502`, `503`, `504`.

<br />

## Client Options

Configure the generated client by setting any of these options when you create it.

```ts
import ChainflowDataGateway from '@sidioralabs/chainflow-data-gateway';

const client = new ChainflowDataGateway({
  restAPIKey: process.env['REST_API_KEY'],
  wsMintKey: null,
  wsToken: null,
  timeout: 60000,
  maxRetries: 2,
  logLevel: 'warn',
});
```

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `restAPIKey` | `string \| AuthTokenProvider` | `process.env["REST_API_KEY"]` | REST key; not the WS minting key. |
| `wsMintKey` | `string \| AuthTokenProvider \| null` | `process.env["WS_MINT_KEY"]` | WS minting key; used only for token issuance. |
| `wsToken` | `string \| AuthTokenProvider \| null` | `process.env["WS_TOKEN"]` | Opaque 300-second, scope-bound token from POST /auth/ws-token. Checked at handshake, not forcibly expired mid-session. |
| `baseURL` | `string \| null` | `process.env["SIDIORALABS_BASE_URL"]`, otherwise the data gateway | Override the base URL. `null` selects the default data gateway. |
| `timeout` | `number` | `60000` | Time in milliseconds for each fetch attempt through response headers. |
| `maxRetries` | `number` | `2` | Number of retries for temporary failures. |
| `defaultHeaders` | `HeadersLike` | - | Headers sent with every request. |
| `defaultQuery` | `Record<string, string \| undefined>` | - | Query parameters sent with every request. |
| `fetchOptions` | `RequestInit` | - | Additional fetch options sent with every request. |
| `fetch` | `Fetch` | - | Custom fetch implementation. |
| `logLevel` | `"off" \| "error" \| "warn" \| "info" \| "debug"` | `process.env["SIDIORALABS_LOG"]`, otherwise `"warn"` | Controls request and retry debug logging. |
| `logger` | `Logger` | `console` | Custom logger implementation. |

<br />

## Request Options

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `headers` | `HeadersLike` | - | Per-request headers. |
| `query` | `Record<string, unknown>` | - | Per-request query parameters. |
| `body` | `unknown` | - | Override the generated request body. |
| `timeout` | `number` | - | Per-request timeout in milliseconds. |
| `maxRetries` | `number` | - | Per-request retry count. |
| `signal` | `AbortSignal` | - | Abort an in-flight request. |
| `fetchOptions` | `RequestInit` | - | Per-request fetch options. |
| `idempotencyKey` | `string` | - | Request metadata; this client does not configure an idempotency header. Set a required header explicitly in `headers`. |

<br />

## Retries and Timeouts

HTTP requests retry network errors and responses with status 408, 409, 429 or
5xx. The `x-should-retry` response header overrides status-based retry decisions
when its value is `true` or `false`. Positive delays of at most 60 seconds from
`retry-after-ms` or `Retry-After` are used; other values use exponential backoff
with jitter. Tune `maxRetries` and `timeout` per client or request.

The timeout covers each fetch attempt through response headers. Body parsing
follows that phase, and retries add attempts and backoff to the total call
duration. WebSocket reconnection uses separate connection options.

<br />

## Helpers

- Use `.withResponse()` on any request to inspect both parsed data and the raw `Response` object.
- Every HTTP operation returns an `APIPromise`, so you can `await` it directly or chain `.withResponse()`.

<br />

## Logging

- Set `logLevel: "debug"` to log request URLs, options, response status, response headers, and retry attempts.
- Pass a custom `logger` to route logs into your own observability pipeline.
- Set `logLevel: "off"` to disable logging regardless of `SIDIORALABS_LOG`.
- The built-in HTTP logger redacts credential headers, URL userinfo and the
  `token` query value. Request bodies and custom loggers still need review;
  never log mint responses or WebSocket connection URLs.

<br />

## Requirements

- The default entry point uses Node.js and its `ws` transport. HTTP calls need
  global `fetch` or a custom `fetch` option, plus Fetch API types such as
  `Headers`, `Request` and `Response`.
- Browser WebSockets require a browser transport and backend-issued tokens.

## License

Apache-2.0. See [LICENSE](https://github.com/Sidiora-Labs/paxeer-monorepo/tree/main/sdk/chainflow/typescript/LICENSE) and [NOTICE](https://github.com/Sidiora-Labs/paxeer-monorepo/tree/main/sdk/chainflow/typescript/NOTICE).
[Source](https://github.com/Sidiora-Labs/paxeer-monorepo/tree/main/sdk/chainflow/typescript) · [Report an issue](https://github.com/Sidiora-Labs/paxeer-monorepo/issues/new?title=%5Bsdk%2Fchainflow%2Ftypescript%5D%20)
