package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"os"

	r "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/recorder"
)

func check(err error) {
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
func state(path string) r.State {
	var s r.State
	data, err := os.ReadFile(path)
	check(err)
	check(json.Unmarshal(data, &s))
	return s
}
func main() {
	dir := flag.String("blocks", "", "capture directory")
	early := flag.String("early", "", "first checkpoint JSON")
	late := flag.String("late", "", "second checkpoint JSON")
	to := flag.Uint64("to", 0, "last height inclusive")
	flag.Parse()
	a, b := state(*early), state(*late)
	sum, err := r.Compare(context.Background(), r.Files(*dir), a, b, *to)
	check(err)
	fmt.Printf("equal from %d and %d through %d %s\n", a.Head.Height, b.Head.Height, *to, sum)
}
