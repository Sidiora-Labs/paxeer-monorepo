package main

import (
	"context"
	"fmt"
	"log"
	"strings"

	sdk "github.com/Sidiora-Labs/paxeer-monorepo/sdk/chainflow/go"
)

func main() {
	client := sdk.NewClient()
	health, err := client.Gateway.ListHealth(context.Background())
	if err != nil {
		log.Fatal(err)
	}
	fmt.Println(strings.TrimSpace(*health))
}
