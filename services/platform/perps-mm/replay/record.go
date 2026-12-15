// Package replay runs offline, unsigned BTC experiments from a simulator seed.
package replay

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strconv"

	r "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/recorder"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/sim"
)

func digest(x any) string {
	b, err := json.Marshal(x)
	if err != nil {
		panic(err)
	} // internal JSON-only types
	return fmt.Sprintf("%x", sha256.Sum256(b))
}

func opening() r.State {
	s := r.State{Head: r.Head{Hash: r.Synthetic("simulation", 0).Hex()}, Orders: map[string]r.Order{}}
	s.Digest = digest(s)
	return s
}

func validate(s sim.Scenario) error {
	if s.Accounts["house"] == "" || len(s.Blocks) < 2 || s.Depth != 0 {
		return fmt.Errorf("need seeded house, full depth and two or more blocks")
	}
	for i, b := range s.Blocks {
		if b.Height != int64(i+1) || b.TimeMS <= 0 || i > 0 && b.TimeMS <= s.Blocks[i-1].TimeMS {
			return fmt.Errorf("gap or clock at %d", i+1)
		}
		for _, c := range b.Calls {
			if c.Market != 0 || i == 0 && c.Account == "house" {
				return fmt.Errorf("only BTC and no decision before seed")
			}
		}
	}
	return nil
}

// Record creates an MMJ/1 journal and its unsigned request sidecar. No
// historical rows or derived fills are required to seed the empty simulator.
func Record(dir string, s sim.Scenario) error {
	if err := validate(s); err != nil {
		return err
	}
	if err := os.Mkdir(dir, 0700); err != nil {
		return err
	}
	raw, err := json.Marshal(s)
	if err != nil {
		return err
	}
	if err = os.WriteFile(filepath.Join(dir, "scenario.json"), raw, 0600); err != nil {
		return err
	}
	d, err := sim.NewCaptureDriver(s)
	if err != nil {
		return err
	}
	j, err := r.Open(filepath.Join(dir, "journal"))
	if err != nil {
		return err
	}
	defer j.Close()
	state := opening()
	if _, err = j.Append(r.Batch{Checkpoint: &state}); err != nil {
		return err
	}
	for _, b := range s.Blocks {
		_, cap, err := d.Step(b)
		if err != nil {
			return fmt.Errorf("step %d: %w", b.Height, err)
		}
		batch, err := r.Reduce(state, cap)
		if err != nil {
			return fmt.Errorf("height %d: %w", b.Height, err)
		}
		if _, err = j.Append(batch); err != nil {
			return err
		}
		state = *batch.Checkpoint
	}
	return nil
}

// Day is exactly 24 hours from the first to the last observation.
// One resting rival joins at equal price in the same block as the ladder.
// The alternating market takers become aggressive buyers across the jump.
func Day(jump bool) sim.Scenario {
	s := sim.Scenario{Accounts: map[string]string{"house": "1000000", "peer": "1000000", "buyer": "1000000", "seller": "1000000"}}
	const start = 1800057600000
	var old []sim.Call
	for h := 1; h <= 6001; h++ {
		p := 60000
		if jump && h >= 3061 {
			p = 66000
		}
		b := sim.Block{Height: int64(h), TimeMS: start + int64(h-1)*14400, Prices: []sim.Price{{Index: strconv.Itoa(p)}}}
		if (h-2)%180 == 0 {
			b.Calls = old
			old = nil
			for i, off := range []int{-10, 10, -20, 20, -10, 10} {
				who := "house"
				if i >= 4 {
					who = "peer"
				}
				label := fmt.Sprintf("q%d-%d", h, i)
				quote := sim.Call{Account: who, Op: "place", Label: label, Cloid: label, TIF: 3, Limit: strconv.Itoa(p * (10000 + off) / 10000), Buy: off < 0, USD: "600"}
				if i >= 4 {
					quote.USD = "35"
				}
				if i == 3 && h%360 == 2 {
					quote.Delay = 1
				}
				b.Calls = append(b.Calls, quote)
				old = append(old, sim.Call{Account: who, Op: "cancel", Label: label})
			}
		}
		if h%18 == 0 || jump && h >= 3063 && h <= 3072 {
			buy := h%36 == 0
			usd := "60"
			if jump && h >= 3063 && h <= 3072 {
				buy = true
				usd = "160"
			}
			who := "seller"
			if buy {
				who = "buyer"
			}
			b.Calls = append(b.Calls, sim.Call{Account: who, Op: "place", Type: 4, TIF: 1, USD: usd, Buy: buy})
		}
		s.Blocks = append(s.Blocks, b)
	}
	return s
}
