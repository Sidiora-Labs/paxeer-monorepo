// Command lab creates synthetic recordings and runs predeclared offline comparisons.
package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"time"

	lab "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/replay"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/sim"
)

func main() {
	if err := run(os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
func write(path string, v any) error {
	b, err := json.Marshal(v)
	if err != nil {
		return err
	}
	f, err := os.OpenFile(path, os.O_CREATE|os.O_WRONLY|os.O_EXCL, 0600)
	if err != nil {
		return err
	}
	if _, err = f.Write(b); err != nil {
		f.Close()
		return err
	}
	return f.Close()
}
func run(args []string) error {
	if len(args) != 3 {
		return fmt.Errorf("usage: lab record proof|calm|jump DIR | lab plan DIR MANIFEST | lab run DIR NEW-REPORT-DIR (reads DIR/manifest.json)")
	}
	cmd, dir, out := args[0], args[1], args[2]
	switch cmd {
	case "record":
		switch dir {
		case "proof":
			_, err := sim.RecordProof(out)
			return err
		case "calm", "jump":
			return lab.Record(out, lab.Day(dir == "jump"))
		default:
			return fmt.Errorf("unknown fixture")
		}
	case "plan":
		raw, err := os.ReadFile(filepath.Join(dir, "scenario.json"))
		if err != nil {
			return err
		}
		var s sim.Scenario
		if err = json.Unmarshal(raw, &s); err != nil {
			return err
		}
		if len(s.Blocks) < 2 {
			return fmt.Errorf("no period")
		}
		m := lab.FixturePlan(filepath.Base(dir), s)
		if m.Name == "jump" && len(s.Blocks) == 6001 {
			m.Active = []lab.Period{{Start: s.Blocks[3060].TimeMS, End: s.Blocks[3080].TimeMS}}
		}
		f, err := lab.Freeze(m)
		if err != nil {
			return err
		}
		return write(out, f)
	case "run", "sensitivity":
	default:
		return fmt.Errorf("unknown command")
	}
	raw, err := os.ReadFile(filepath.Join(dir, "manifest.json"))
	if err != nil {
		return err
	}
	var m lab.Manifest
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	if !json.Valid(raw) {
		return fmt.Errorf("invalid manifest JSON")
	}
	if err = dec.Decode(&m); err != nil {
		return err
	}
	plan, err := lab.Freeze(m)
	if err != nil {
		return err
	}
	if err = os.Mkdir(out, 0700); err != nil {
		return err
	}
	if err = write(filepath.Join(out, "manifest.json"), plan); err != nil {
		return err
	}
	fmt.Println("frozen", plan.Hash())
	start := time.Now()
	save := func(name string, r lab.Report, err error) error {
		fmt.Printf("%s %d ms blocks=%d equalBytes=%d differences=%d fills=%d external=%d pending=%d bothMS=%d net=%s hash=%s\n", name, time.Since(start).Milliseconds(), r.Blocks, r.EqualBytes, len(r.Differences), len(r.Fills), r.ExternalTrades, r.Pending, r.Metrics.BothMS, r.PnL.Net, r.FinalHash)
		start = time.Now()
		if e := write(filepath.Join(out, name+".json"), r); e != nil {
			return e
		}
		if err != nil {
			return err
		}
		if len(r.Differences) > 0 {
			return fmt.Errorf("%s", r.Differences[0])
		}
		return nil
	}
	t, base, err := lab.Verify(dir, plan)
	if err = save("incumbent", base, err); err != nil {
		return err
	}
	every := int64(180)
	if base.Blocks <= 320 {
		every = 10
	}
	model := lab.Model{Seed: m.Seed, Queue: "behind", Fallback: 1}
	if cmd == "sensitivity" {
		for _, q := range []string{"ahead", "behind"} {
			for _, delay := range []int{0, 1, 3, 10} {
				model.Queue, model.Extra = q, delay
				r, err := t.Run(plan, lab.Hooks{Strategy: lab.Ladder(every)}, model)
				if err = save(fmt.Sprintf("%s-%d", q, delay), r, err); err != nil {
					return err
				}
			}
		}
		return nil
	}
	r, err := t.Run(plan, lab.Hooks{Strategy: lab.Ladder(every)}, model)
	if err = save("symmetric", r, err); err != nil {
		return err
	}
	r, err = t.Run(plan, lab.Hooks{Strategy: lab.Idle}, model)
	return save("idle", r, err)
}
