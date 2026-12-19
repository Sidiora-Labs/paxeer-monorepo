<!-- Source: https://docs.paxeer.app/kits/go/ -->

# Platform for Go

Validate an idempotency key before sending a payment request.

[SDKs and tools](https://docs.paxeer.app/kits) / Platform clients and tools

## Install

This platform package has a separate release schedule. Check `sdk/platform/go` for availability before installing.

```
go mod init demo
go get github.com/Sidiora-Labs/LayerX-Network/sdk/platform/go
```

## Quickstart

With Go 1.25, save this as `main.go` and run `go run .`. Expect true.

```
package main
import (
    "fmt"
    sdk "github.com/Sidiora-Labs/LayerX-Network/sdk/platform/go"
)
func main() {
    _, err := sdk.NewIdempotencyKey("checkout-125")
    fmt.Println(err == nil)
}
```

## Main calls

Use `NewHumanHTTPTransport` with an authorization callback and `NewClient` to create a client. Reuse the same key on retries.

## Source and changes

In the [public repository](https://github.com/Sidiora-Labs/paxeer-monorepo), open `sdk/platform/go`. See `CHANGELOG.md` for the changelog and the directory history for individual changes.
