// Command pilot runs a single journalled round on a dedicated BTC account.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"time"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/sender"
)

func run() error {
	if len(os.Args) != 2 {
		return errors.New("usage: pilot enroll|quote|resume|pull|reset (set PILOT_CONFIG)")
	}
	cfg := sender.PilotDefaults()
	f, err := os.Open(os.Getenv("PILOT_CONFIG"))
	if err != nil {
		return err
	}
	defer f.Close()
	decoder := json.NewDecoder(f)
	decoder.DisallowUnknownFields()
	if err = decoder.Decode(&cfg); err != nil {
		return err
	}
	if decoder.Decode(new(any)) != io.EOF {
		return errors.New("trailing config data")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	report, err := sender.RunPilot(ctx, cfg, os.Args[1])
	if e := json.NewEncoder(os.Stdout).Encode(report); e != nil {
		return e
	}
	return err
}
func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
