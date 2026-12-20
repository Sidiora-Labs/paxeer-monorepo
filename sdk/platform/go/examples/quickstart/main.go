package main

import (
	"context"
	"fmt"
	"log"
	"net/http"
	"time"

	layerx "github.com/Sidiora-Labs/paxeer-monorepo/sdk/platform/go"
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
