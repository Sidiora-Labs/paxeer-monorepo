package main

import (
	"encoding/json"
	"fmt"
	"os"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/sim"
)

func main() {
	if len(os.Args) != 2 {
		fmt.Fprintln(os.Stderr, "usage: proof NEW_DIRECTORY")
		os.Exit(2)
	}
	p, err := sim.RecordProof(os.Args[1])
	if err == nil {
		err = json.NewEncoder(os.Stdout).Encode(p)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
