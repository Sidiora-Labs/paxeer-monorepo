package replay

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"testing"

	r "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/recorder"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/sim"
)

func tiny() sim.Scenario {
	s := sim.Scenario{Accounts: map[string]string{"house": "100000", "peer": "100000", "take": "100000"}}
	for i := int64(1); i <= 6; i++ {
		s.Blocks = append(s.Blocks, sim.Block{Height: i, TimeMS: 1800000000000 + i*400, Prices: []sim.Price{{Index: "60000"}}})
	}
	s.Blocks[1].Calls = []sim.Call{
		{Account: "peer", Op: "place", Buy: true, Label: "peer", USD: "120", Limit: "60000"},
		{Account: "house", Op: "place", Buy: true, Label: "h", USD: "120", Limit: "60000"},
	}
	s.Blocks[2].Calls = []sim.Call{{Account: "take", Op: "place", TIF: 1, Type: 4, USD: "60"}, {Account: "house", Op: "cancel", Label: "h", Delay: 1}}
	s.Blocks[4].Calls = []sim.Call{{Account: "peer", Op: "cancel", Label: "peer"}}
	return s
}
func prepare(t *testing.T, s sim.Scenario) (string, Frozen) {
	t.Helper()
	plan, err := Freeze(FixturePlan("test", s))
	if err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(t.TempDir(), "tape")
	if err = Record(dir, s); err != nil {
		t.Fatal(err)
	}
	return dir, plan
}
func TestParityAndQueue(t *testing.T) {
	s := tiny()
	dir, plan := prepare(t, s)
	tape, out, err := Verify(dir, plan)
	if err != nil {
		t.Fatal(err, out.Differences)
	}
	info, err := os.Stat(filepath.Join(dir, "journal"))
	if err != nil || int64(out.EqualBytes) != info.Size() || len(out.Orders) != 2 || len(out.Delays) != 2 || out.Delays[1].MS != 400 || out.Delays[1].Blocks != 1 {
		t.Fatal(err, out.EqualBytes, out.Orders, out.Delays)
	}
	if len(tape.delays) != 1 {
		t.Fatal("future leakage", tape.delays)
	}
	strategy := func(account string, f sim.Frame) ([]sim.Call, error) {
		if account != "house" {
			t.Fatal(account)
		}
		if f.Height != 1 {
			return nil, nil
		}
		if len(f.Receipts) != 0 || len(f.Orders) != 0 {
			t.Fatal("future observation")
		}
		return []sim.Call{{Account: "peer", Op: "place", Buy: true, USD: "120", Limit: "60000"}}, nil
	}
	model := Model{Seed: 125, Queue: "ahead"}
	a, err := tape.Run(plan, Hooks{Strategy: strategy}, model)
	if err != nil || len(a.Fills) != 1 || a.Fills[0].Base != "1000000000000000" || len(a.Differences) > 0 {
		t.Fatal(err, a.Fills, a.Differences)
	}
	if a.Points[4].Bid == "" {
		t.Fatal("peer cancellation hit the replacement")
	}
	model.Queue = "behind"
	b, err := tape.Run(plan, Hooks{Strategy: strategy}, model)
	if err != nil || len(b.Fills) != 0 {
		t.Fatal(err, b.Fills)
	}
	model.Queue = "ahead"
	model.Extra = 3
	delayed, err := tape.Run(plan, Hooks{Strategy: strategy}, model)
	if err != nil || len(delayed.Fills) != 0 || delayed.Points[1].Bid != "" || delayed.Points[4].Bid == "" {
		t.Fatal(err)
	}
	model.Extra = 0
	hooks := Hooks{Strategy: strategy, Veto: func(f sim.Frame, c []sim.Call) (string, error) {
		if c[0].Account != "house" {
			t.Fatal("unbound")
		}
		return "test veto", nil
	}}
	v, err := tape.Run(plan, hooks, model)
	if err != nil || len(v.Vetoes) != 1 || len(v.Orders) != 0 {
		t.Fatal(err, v.Vetoes)
	}
	hooks.Veto = nil
	hooks.Transport = func(_ sim.Frame, _ sim.Call, delay int) (int, *uint64, error) {
		nonce := uint64(1)
		return delay, &nonce, nil
	}
	v, err = tape.Run(plan, hooks, model)
	if err != nil || v.Pending != 1 || len(v.Orders) > 0 {
		t.Fatal(err, v.Pending)
	}
}
func TestGap(t *testing.T) {
	dir, plan := prepare(t, tiny())
	path := filepath.Join(dir, "journal")
	f, err := os.OpenFile(path, os.O_APPEND|os.O_WRONLY, 0)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = f.WriteString("torn"); err != nil {
		t.Fatal(err)
	}
	if err = f.Close(); err != nil {
		t.Fatal(err)
	}
	if tape, _, err := Verify(dir, plan); !errors.Is(err, r.ErrTorn) || tape != nil {
		t.Fatal(err)
	}
}
func TestMismatch(t *testing.T) {
	s := tiny()
	dir, plan := prepare(t, s)
	s.Blocks[1].Calls[1].USD = "121"
	raw, err := json.Marshal(s)
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(filepath.Join(dir, "scenario.json"), raw, 0600); err != nil {
		t.Fatal(err)
	}
	if tape, out, err := Verify(dir, plan); err == nil || tape != nil || len(out.Differences) != 1 {
		t.Fatal(err, out.Differences)
	}
}
func TestMissingDelay(t *testing.T) {
	s := tiny()
	s.Blocks[1].Calls = s.Blocks[1].Calls[:1]
	s.Blocks[2].Calls = s.Blocks[2].Calls[:1]
	dir, plan := prepare(t, s)
	tape, _, err := Verify(dir, plan)
	if err != nil {
		t.Fatal(err)
	}
	model := Model{Seed: 125, Queue: "behind", Fallback: 2}
	v, err := tape.Run(plan, Hooks{Strategy: Ladder(10)}, model)
	if err != nil || len(v.Orders) != 4 || v.Orders[0].At.Height != 4 {
		t.Fatal(err, v.Orders)
	}
}

func TestLiteralRebinding(t *testing.T) {
	s := tiny()
	s.Blocks[1].Calls[0].Label = ""
	s.Blocks[4].Calls[0].Label = ""
	s.Blocks[4].Calls[0].ID = "1"
	dir, f := prepare(t, s)
	tape, _, err := Verify(dir, f)
	if err != nil {
		t.Fatal(err)
	}
	v, err := tape.Run(f, Hooks{Strategy: Ladder(10)}, Model{Seed: 125, Queue: "ahead"})
	if err != nil {
		t.Fatal(err)
	}
	if len(v.Orders) != 4 || v.Points[4].PublicBid != v.Points[4].Bid {
		t.Fatal("wrong cancel", v.Orders)
	}
}

func TestHourlyJournal(t *testing.T) {
	s := sim.Scenario{Accounts: map[string]string{"house": "1000000", "taker": "1000000"}}
	for i, ms := range []int64{3590900, 3595900, 3599999, 3600000} {
		s.Blocks = append(s.Blocks, sim.Block{Height: int64(i + 1), TimeMS: 1800000000000 + ms, Prices: []sim.Price{{Index: "100000"}}})
	}
	s.Blocks[1].Calls = []sim.Call{
		{Account: "house", Op: "place", Buy: true, Limit: "100000", USD: "100000"},
		{Account: "taker", Op: "place", Type: 4, TIF: 1, USD: "100000"},
	}
	dir, plan := prepare(t, s)
	_, out, err := Verify(dir, plan)
	if err != nil {
		t.Fatal(err, out.Differences)
	}
	if out.PnL.PostedFunding != "-1250000000000000000" || out.PnL.AccruedFunding != "0" ||
		out.PnL.Fees != units(15) || out.PnL.Net != "-16250000000000000000" ||
		out.Points[3].Collateral != "999983750000" {
		t.Fatal(out.PnL, out.Points[3])
	}
}
