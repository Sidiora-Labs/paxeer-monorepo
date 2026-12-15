package main

import (
	"encoding/json"
	"fmt"
	"io"
	"os"
	"strconv"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/sim"
)

func main() {
	if err := run(os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
func run(args []string) error {
	if !(len(args) == 2 && args[0] == "run" || (len(args) == 3 || len(args) == 4) && args[0] == "replay") {
		return fmt.Errorf("usage: sim run scenario.json | sim replay scenario.json account [observation-lag]")
	}
	f, err := os.Open(args[1])
	if err != nil {
		return err
	}
	defer f.Close()
	var s sim.Scenario
	d := json.NewDecoder(f)
	d.DisallowUnknownFields()
	if err = d.Decode(&s); err != nil {
		return err
	}
	if d.Decode(new(any)) != io.EOF {
		return fmt.Errorf("trailing input")
	}
	var result sim.Result
	if args[0] == "run" {
		result, err = sim.Run(s)
	} else {
		lag := 0
		if len(args) == 4 {
			lag, err = strconv.Atoi(args[3])
			if err != nil {
				return err
			}
		}
		result, err = sim.Replay(s, args[2], lag, sim.Symmetric)
	}
	if err != nil {
		return err
	}
	enc := json.NewEncoder(os.Stdout)
	enc.SetIndent("", "  ")
	return enc.Encode(result)
}
