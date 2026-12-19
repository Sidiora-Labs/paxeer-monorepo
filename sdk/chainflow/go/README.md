# Chainflow Data Gateway for Go

Use this client to read prices, TradingView history, market summaries and
explorer activity on Paxeer v7.2.0 (chain ID 125). The default gateway
is `https://data.feed.chainflowtrading.com`, defined in
[`sdk/chainflow/go/option/requestoption.go`](https://github.com/Sidiora-Labs/paxeer-monorepo/tree/main/sdk/chainflow/go/option/requestoption.go).
Configure node JSON-RPC separately.

## Installation

The checked-in [go.mod](./go.mod) declares `module chainflow-data-gateway`.
That hostname-free name is the import path, not a downloadable public module
address. Consume this checkout with a local `replace`; do not invent a published
GitHub module path.

From a directory outside the monorepo, create a consumer module (use your own
module name and the absolute path to your checkout):

```sh
CHAINFLOW_SDK=/absolute/path/to/paxeer-monorepo/sdk/chainflow/go
mkdir chainflow-example
cd chainflow-example
go mod init example.com/chainflow-example
go mod edit -replace="chainflow-data-gateway=$CHAINFLOW_SDK"
go get chainflow-data-gateway@v0.0.0
```

The replacement supplies the SDK locally; Go downloads its declared dependencies.
Keep `sdk "chainflow-data-gateway"` and `"chainflow-data-gateway/option"` in
imports. The local `v0.0.0` requirement does not claim a published SDK release.
Save the usage example as `main.go` in the consumer module. A local replacement
must also be available to other developers or CI using that consumer. After saving
`main.go`, resolve dependencies and compile the new consumer:

```sh
go mod tidy
go build ./...
```

## Quickstart

Save this as `main.go` and run `go run .` after installation.
The public `GET /health` returns `ok` without a key. It checks the gateway
only. It cannot confirm data freshness or upstream availability.

```go
package main

import (
	"context"
	"fmt"
	"log"
	"strings"

	sdk "chainflow-data-gateway"
)

func main() {
	client := sdk.NewClient()
	health, err := client.Gateway.ListHealth(context.Background())
	if err != nil {
		log.Fatal(err)
	}
	fmt.Println(strings.TrimSpace(*health))
}
```

## Main calls

| Operation | Client method |
| --- | --- |
| Gateway liveness | `Gateway.ListHealth` |
| Current price | `PriceFeeds.List` |
| Market summaries | `Markets.List` |
| Recent blocks | `Explorer.ListBlocks` |
| Mint a scoped token | `Gateway.CreateWebSocketToken` |
| Open a markets stream | `WebSockets.ConnectMarkets` |

See the [API reference](https://github.com/Sidiora-Labs/paxeer-monorepo/tree/main/sdk/chainflow/go/api.md) for parameters and response types.
Keep `REST_API_KEY` and `WS_MINT_KEY` on the server. Only the scoped
`WS_TOKEN` belongs in a WebSocket handshake. Never log the upgrade URL.

## Authentication

The constructor reads `REST_API_KEY`, `WS_MINT_KEY` and `WS_TOKEN` when set;
explicit options are applied afterward. Keep long-lived REST and minting keys
on the server. `/health` is a liveness check of Nginx only. It does not prove
that upstream services or the database are healthy.

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `option.WithRestAPIKey` | `func(string) option.RequestOption` | - | REST key; not the WS minting key. Defaults to REST_API_KEY. |
| `option.WithWsMintKey` | `func(string) option.RequestOption` | - | WS minting key; used only for token issuance. Defaults to WS_MINT_KEY. |
| `option.WithWsToken` | `func(string) option.RequestOption` | - | Opaque 300-second, scope-bound token from POST /auth/ws-token. Checked at handshake, not forcibly expired mid-session. Defaults to WS_TOKEN. |

Each operation selects its own credential. `Gateway.NewWebSocketToken`
also remains available as an alias for `Gateway.CreateWebSocketToken`.
Use `WebSockets.ConnectPriceFeed`, `ConnectMarkets`, `ConnectExplorer`
or `ConnectExplorerAlias` with a scoped token. Close the returned connection
when finished.

Declared schemes:

- `RestApiKey` API key in header `X-API-Key`
- `WsMintKey` API key in header `X-API-Key`
- `WsToken` API key in query `token`

<br />

## Errors

Non-success responses return generated API errors. Error objects expose status, headers, response body, and request metadata where the target runtime supports it.

```go
_, err := client.Gateway.ListHealth(context.Background())
if err != nil {
	var apiErr *sdk.Error
	if errors.As(err, &apiErr) {
		fmt.Println(apiErr.StatusCode)
	}
	return
}

// imports: "context", "errors", "fmt", sdk "chainflow-data-gateway"
```

Handle transport errors separately from `*sdk.Error`. Avoid logging whole errors,
request dumps or raw responses: they can contain credentials or token-bearing URLs.
An HTTP 200 response may still contain a feed or UDF application error; consult
the operation caveats in [api.md](./api.md).

Documented error statuses: `400`, `401`, `403`, `404`, `405`, `413`, `415`, `429`, `500`, `502`, `503`, `504`.

<br />

## Client Options

Configure the generated client by setting any of these options when you create it.

```go
client := sdk.NewClient(
	option.WithBaseURL("https://data.feed.chainflowtrading.com/"),
	option.WithMaxRetries(2),
	option.WithRequestTimeout(60*time.Second),
)

// imports: sdk "chainflow-data-gateway", "chainflow-data-gateway/option", "time"
```

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `option.WithRestAPIKey` | `func(string) option.RequestOption` | `os.Getenv("REST_API_KEY")` | REST key; not the WS minting key. |
| `option.WithWsMintKey` | `func(string) option.RequestOption` | `os.Getenv("WS_MINT_KEY")` | WS minting key; used only for token issuance. |
| `option.WithWsToken` | `func(string) option.RequestOption` | `os.Getenv("WS_TOKEN")` | Opaque 300-second, scope-bound token from POST /auth/ws-token. Checked at handshake, not forcibly expired mid-session. |
| `option.WithEnvironmentProductionHttpsGatewayUseWssForWebSocketUpgrades` | `func() option.RequestOption` | - | Select the production_https_gateway_use_wss_for_web_socket_upgrades API environment. |
| `option.WithBaseURL` | `func(string) option.RequestOption` | `SIDIORALABS_BASE_URL`, otherwise the production data gateway | Override with a trusted gateway URL. |
| `option.WithRequestTimeout` | `func(time.Duration) option.RequestOption` | - | Maximum time to wait for each request attempt. |
| `option.WithMaxRetries` | `func(int) option.RequestOption` | `2` | Number of retries for temporary failures. |
| `option.WithHTTPClient` | `func(option.HTTPClient) option.RequestOption` | - | Custom HTTP client or transport implementation. |

<br />

## Request Options

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `option.WithHeader` | `func(string, string) option.RequestOption` | - | Set a per-request header. |
| `option.WithQuery` | `func(string, string) option.RequestOption` | - | Set a per-request query parameter. |
| `option.WithRequestBody` | `func(string, any) option.RequestOption` | - | Override the serialized request body and content type. |
| `option.WithResponseInto` | `func(**http.Response) option.RequestOption` | - | Capture the raw HTTP response. |
| `option.WithResponseBodyInto` | `func(any) option.RequestOption` | - | Override the response deserialization target. |

<br />

## Retries and Timeouts

The client defaults to two retries and retries temporary failures such as network errors, 408, 409, 429, and 5xx responses. Retry delays honor `Retry-After` headers when present. Tune the retry and timeout options above, or override them per request.
`WithRequestTimeout` bounds each attempt; use a context deadline to bound the
entire operation including retries. With the standard HTTP transport, the
default client sets a ten-minute response-header timeout, not an overall
response-body deadline.

<br />

## Helpers

- Pass `option.WithResponseInto(&raw)` to capture the underlying `*http.Response` for a request.
- Use the generated `F`, `Null`, `Raw`, `Int`, `String`, `Float`, `Bool`, and `FileParam` helpers when setting optional params.

<br />

## Logging

- Use `option.WithMiddleware(...)` for tracing. Redact `X-API-Key`, the `token`
  query parameter and token response bodies before logging. Never print a `WsToken`.
- `SIDIORALABS_CUSTOM_HEADERS` supplies newline-separated `Header: value` entries;
  avoid overriding authentication headers unintentionally.

<br />

## Requirements

- Go 1.25 or newer

## License

Apache-2.0. See [LICENSE](https://github.com/Sidiora-Labs/paxeer-monorepo/tree/main/sdk/chainflow/go/LICENSE) and [NOTICE](https://github.com/Sidiora-Labs/paxeer-monorepo/tree/main/sdk/chainflow/go/NOTICE).
[Source](https://github.com/Sidiora-Labs/paxeer-monorepo/tree/main/sdk/chainflow/go) · [Report an issue](https://github.com/Sidiora-Labs/paxeer-monorepo/issues/new?title=%5Bsdk%2Fchainflow%2Fgo%5D%20)
