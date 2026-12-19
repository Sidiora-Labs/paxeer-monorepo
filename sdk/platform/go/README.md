# Paxeer Go SDK

Use this Go 1.25 module for Agent and Human API requests, native programs, receipt verification and chain registry reads. Targets Paxeer v7.2.0, EVM chain ID 125.

## Install

Once the module is tagged, run `go get github.com/Sidiora-Labs/LayerX-Network/sdk/platform/go@v0.1.0` inside a Go module. The declared module path is historical. Until it is available, use a local checkout of the SDK and run `go run ./examples/quickstart` from this directory.

## Quickstart

The public endpoint comes from [tools/platform/cli/README.md](https://github.com/Sidiora-Labs/paxeer-monorepo/blob/main/tools/platform/cli/README.md). This read needs no wallet.

```go
package main

import (
	"context"
	"fmt"
	"log"
	"net/http"
	"time"

	layerx "github.com/Sidiora-Labs/LayerX-Network/sdk/platform/go"
)

func main() {
	client, err := layerx.NewChainsClient("https://api1.mainnet-beta.paxeer.network/", &http.Client{Timeout: 15 * time.Second})
	if err != nil {
		log.Fatal(err)
	}
	count, err := client.ChainCount(context.Background())
	if err != nil {
		log.Fatal(err)
	}
	fmt.Println("Registered chains:", count)
}
```



## API guide

| Call | Purpose |
| --- | --- |
| `NewChainsClient` | Create a registry reader with a custom HTTP client. |
| `ChainCount` | Read the number of registered chains. |
| `GetChain` | Look up a record by ID. |
| `ParseUint128` | Parse a decimal protocol amount. |

Check the returned error before using each result. Cancel reads through the context.

[Source](https://github.com/Sidiora-Labs/paxeer-monorepo/tree/main/sdk/platform/go) | [Issues](https://github.com/Sidiora-Labs/paxeer-monorepo/issues) | [Apache-2.0](LICENSE) | [Notices](NOTICE)
