package main

import (
	"context"
	"fmt"
	"log"
	"os"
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
	if os.Getenv("REST_API_KEY") == "" {
		return
	}
	market, err := client.Markets.List(context.Background())
	if err != nil {
		log.Fatal(err)
	}
	for _, row := range market.Markets {
		if row.Price == nil {
			fmt.Println(row.Symbol, "price unavailable")
		} else {
			fmt.Println(row.Symbol, *row.Price)
		}
	}
}
