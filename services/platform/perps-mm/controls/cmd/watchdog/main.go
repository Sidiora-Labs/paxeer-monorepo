// Command watchdog tails a local recorder file. Its only actionable
// outputs are durable pulls and stops. It has no execution adapter.
package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/controls"
)

func main() {
	config := flag.String("config", "", "public controls configuration")
	source := flag.String("source", "", "recorder MMJ file")
	audit := flag.String("audit", "", "private watchdog MMJ file")
	flag.Parse()
	data, err := os.ReadFile(*config)
	var c controls.Config
	if err != nil || json.Unmarshal(data, &c) != nil || !c.Valid() || *source == "" || *source == *audit {
		fmt.Fprintln(os.Stderr, "invalid watchdog inputs")
		os.Exit(2)
	}
	if run(c, *source, *audit) != nil {
		fmt.Fprintln(os.Stderr, "watchdog fenced")
		os.Exit(1)
	}
}

func run(c controls.Config, source, audit string) error {
	d, err := controls.Open(audit, "", c, time.Now().UnixMilli())
	if err != nil {
		return err
	}
	signals := make(chan os.Signal, 1)
	signal.Notify(signals, syscall.SIGINT, syscall.SIGTERM)
	defer signal.Stop(signals)
	ticker := time.NewTicker(time.Duration(c.DecisionMS) * time.Millisecond)
	defer ticker.Stop()
	type sample = map[int]controls.Evidence
	reads := make(chan sample)
	done := make(chan struct{})
	defer close(done)
	// A slow or stalled file reader cannot suspend the expiry clock.
	go func() {
		var last os.FileInfo
		for {
			info, err := os.Stat(source)
			if err != nil || last == nil || !os.SameFile(info, last) || info.Size() != last.Size() || info.ModTime() != last.ModTime() {
				x, err := controls.Read(source)
				if err != nil {
					x = nil
					info = nil
				}
				select {
				case reads <- x:
				case <-done:
					return
				}
				last = info
			}
			select {
			case <-done:
				return
			case <-time.After(time.Duration(c.DecisionMS) * time.Millisecond):
			}
		}
	}()
	var latest sample
	for {
		select {
		case <-signals:
			return d.Close()
		case latest = <-reads:
		case <-ticker.C:
		}
		if _, err := d.Tick(time.Now().UnixMilli(), latest); err != nil {
			d.Close()
			return err
		}
	}
}
