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
