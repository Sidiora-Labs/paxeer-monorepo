// Command packet has no endpoint or signer arguments. Run in runner/.
package main

import (
	"fmt"
	"os"
	"path/filepath"
	"time"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/runner"
)

func main() {
	if len(os.Args) != 3 {
		fmt.Fprintln(os.Stderr, "usage: packet run|seal|check WORK")
		os.Exit(2)
	}
	if err := execute(os.Args[1], os.Args[2]); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
func execute(mode, work string) error {
	switch mode {
	case "run":
		for _, name := range []string{"burst", "calm", "jump"} {
			dir := filepath.Join(work, "evidence", name)
			if err := os.MkdirAll(dir, 0700); err != nil {
				return err
			}
			now := time.Now()
			data, page, err := runner.ReplayDay(work, name, dir, runner.Defaults())
			if err != nil {
				return fmt.Errorf("%s: %w", name, err)
			}
			if err = runner.WriteDay(dir, data, page); err != nil {
				return err
			}
			fmt.Printf("%s %d ms frames=%d joins=%d fills=%d residue=%s stop=%q\n", name, time.Since(now).Milliseconds(), data.Decisions, len(data.Orders), len(data.FillOrders), data.Bridge.Residue, data.Stop)
		}
		return nil
	case "seal":
		return runner.Seal(work, "packet")
	case "check":
		return runner.Check("packet")
	}
	return fmt.Errorf("unknown mode")
}
