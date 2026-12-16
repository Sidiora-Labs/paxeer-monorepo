package runner

import (
	"errors"
	"os"
	"path/filepath"
	"testing"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/controls"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/sender"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/sim"
)

const start int64 = 1800057600000

func must(t *testing.T, e error) {
	t.Helper()
	if e != nil {
		t.Fatal(e)
	}
}

type rig struct {
	*loop
	sim       *sender.Simulator
	transport *loss
	h         int64
}
type loss struct {
	*sender.Simulator
	lose bool
}

func (t *loss) Broadcast(h string, e sender.Envelope, b []byte) (bool, error) {
	ok, err := t.Simulator.Broadcast(h, e, b)
	return ok && !t.lose, err
}
func block(i int64) sim.Block {
	return sim.Block{Height: i, TimeMS: start + 400*(i-1), Prices: []sim.Price{{Index: "60000"}}}
}
func fixture(t *testing.T, c Config) *rig {
	t.Helper()
	s, e := sender.NewSimulator(sim.Scenario{Accounts: map[string]string{"house": "1000000", "flow": "1000000"}, Blocks: []sim.Block{block(1)}}, "house")
	must(t, e)
	must(t, s.Step(block(1)))
	must(t, s.Delay(c.InclusionExtra))
	v, e := s.Snapshot()
	must(t, e)
	p := &loss{Simulator: s}
	l, e := open(t.TempDir(), c, p, v.Blocks[0])
	must(t, e)
	a := &rig{l, s, p, 1}
	t.Cleanup(func() { a.close() })
	return a
}
func (a *rig) run(t *testing.T) {
	t.Helper()
	v, e := a.sim.Snapshot()
	must(t, e)
	must(t, a.reduce(v.Blocks[len(v.Blocks)-1]))
}
func (a *rig) step(t *testing.T, calls ...sim.Call) {
	t.Helper()
	a.h++
	b := block(a.h)
	b.Calls = calls
	must(t, a.sim.Step(b))
	a.run(t)
}
func (a *rig) count(t *testing.T, n int) {
	t.Helper()
	v, e := a.sim.Snapshot()
	must(t, e)
	p, e := controls.Verify(a.watch, a.now, v)
	must(t, e)
	if p.Count != n || n == 0 && (!p.Clear || a.stop == "") {
		t.Fatalf("want %d got %+v stop=%q plan=%s %v ref=%v ctrl=%+v veto=%v", n, p, a.stop, a.last.Plan.Reason, a.last.Plan.Omissions, a.last.Output.Reference.Events, a.last.Veto.Controls, a.last.Veto.Approved)
	}
}
func TestOpen(t *testing.T) {
	for _, ask := range []bool{false, true} {
		a := fixture(t, Defaults())
		a.askFirst = ask
		a.run(t)
		a.step(t)
		a.count(t, 1)
		a.step(t)
		a.count(t, 2)
		s := a.m.State()
		if s.Transactions[0].Request.Buy == ask || s.Transactions[1].Request.Buy != ask || a.stop != "" {
			t.Fatal(a.stop)
		}
	}
}
func TestEpoch(t *testing.T) {
	a := fixture(t, Defaults())
	v, _ := a.sim.Snapshot()
	if other, err := open(a.dir, a.cfg, a.transport, v.Blocks[0]); err == nil {
		other.close()
		t.Fatal("second writer")
	}
	a.run(t)
	a.step(t)
	a.count(t, 1)
}
func TestLostReceipt(t *testing.T) {
	a := fixture(t, Defaults())
	a.transport.lose = true
	a.run(t)
	if a.m.State().Transactions[0].Phase != sender.Submitted {
		t.Fatal("not ambiguous")
	}
	a.step(t)
	a.step(t)
	a.count(t, 2)
	if a.m.State().Committed != 2 {
		t.Fatal("duplicate")
	}
}
func TestHeld(t *testing.T) {
	c := Defaults()
	c.InclusionExtra = 2
	a := fixture(t, c)
	a.run(t)
	a.step(t)
	a.step(t)
	if a.stop == "" || a.m.State().Committed != 0 || len(a.m.State().Transactions) != 1 {
		t.Fatal("gap", a.stop)
	}
	must(t, a.sim.Delay(0))
	a.step(t)
	a.step(t)
	a.count(t, 0)
}
func TestClock(t *testing.T) {
	a := fixture(t, Defaults())
	a.run(t)
	a.step(t)
	must(t, a.wake(a.now-1))
	a.step(t)
	a.step(t)
	a.step(t)
	a.count(t, 0)
}
func TestStale(t *testing.T) {
	a := fixture(t, Defaults())
	a.run(t)
	a.step(t)
	a.step(t)
	must(t, a.wake(a.now+a.cfg.Quote.Reference.AggregateAge.Trip))
	if a.stop == "" {
		t.Fatal("stale")
	}
	for range 7 {
		a.step(t)
	}
	a.count(t, 0)
}
func TestWrite(t *testing.T) {
	a := fixture(t, Defaults())
	a.run(t)
	a.step(t)
	must(t, a.journal.Close())
	must(t, a.sim.Step(block(3)))
	v, _ := a.sim.Snapshot()
	if a.reduce(v.Blocks[2]) == nil || a.stop == "" {
		t.Fatal("write")
	}
	for i := int64(4); i <= 6; i++ {
		must(t, a.sim.Step(block(i)))
		a.now = block(i).TimeMS
		must(t, quiet(a.m.Sync()))
	}
	a.count(t, 0)
}
func TestRewind(t *testing.T) {
	a := fixture(t, Defaults())
	a.run(t)
	a.step(t)
	a.step(t)
	a.step(t)
	must(t, a.sim.Rewind(1))
	a.h--
	a.run(t)
	for range 3 {
		a.step(t)
	}
	a.count(t, 0)
}
func TestRestart(t *testing.T) {
	for _, stage := range []string{"frame", "reference", "quote input", "proposal", "veto", "journal", "watch", "dispatch", "sent"} {
		t.Run(stage, func(t *testing.T) {
			a := fixture(t, Defaults())
			a.run(t)
			a.hit = func(s string) {
				if s == stage {
					panic(s)
				}
			}
			func() {
				defer func() {
					if recover() != stage {
						t.Fatal("missed crash")
					}
				}()
				a.step(t)
			}()
			must(t, a.close())
			v, _ := a.sim.Snapshot()
			var err error
			a.loop, err = open(a.dir, a.cfg, a.transport, v.Blocks[0])
			must(t, err)
			if a.m.State().Epoch != 2 {
				t.Fatal("epoch")
			}
			a.run(t)
			for range 4 {
				a.step(t)
			}
			a.count(t, 0)
		})
	}
}
func TestWatch(t *testing.T) {
	a := fixture(t, Defaults())
	a.run(t)
	a.step(t)
	a.step(t)
	for len(a.m.State().Transactions) == 2 && a.h < 60 {
		a.step(t)
	}
	if len(a.m.State().Transactions) != 3 || a.m.State().Transactions[2].Request.Method != sender.Place {
		t.Fatal("no overlap", a.stop)
	}
	must(t, os.WriteFile(filepath.Join(a.dir, "presence"), nil, 0400))
	must(t, a.desk.Execute(a.now, controls.Command{ID: "1", Person: "operator", Kind: "pull", Reason: "drill"}))
	must(t, a.wake(a.now))
	for range 5 {
		a.step(t)
	}
	a.count(t, 0)
	for _, tx := range a.m.State().Transactions[3:] {
		if tx.Request.Priority != sender.Emergency {
			t.Fatal("ordinary work")
		}
	}
}
func TestBound(t *testing.T) {
	a := fixture(t, Defaults())
	a.run(t)
	x := a.m.State().Transactions[0]
	x.Request.Base = "1"
	if a.approve(a.m.State(), x.Envelope) {
		t.Fatal("unbound")
	}
	if !errors.Is(a.m.Dispatch(nil), sender.ErrInvalid) {
		t.Fatal("empty dispatch")
	}
}

func (a *rig) switchPolicy(t *testing.T, back bool) {
	t.Helper()
	v, _ := a.sim.Snapshot()
	s := a.m.State()
	must(t, a.transfer(v, handoff{true, true, true, true, true, true, true, s.Head, s.Committed}, back))
	for i, n := range []int{2, 3, 2, 3, 2} {
		a.step(t)
		a.count(t, n)
		if a.stop != "" {
			t.Fatalf("step %d %s", i, a.stop)
		}
	}
}
func TestReturn(t *testing.T) {
	a := fixture(t, Defaults())
	a.policy = "legacy"
	a.run(t)
	a.step(t)
	a.step(t)
	a.count(t, 2)
	v, _ := a.sim.Snapshot()
	if a.transfer(v, handoff{}, false) == nil || a.stop != "" {
		t.Fatal("unarmed")
	}
	a.switchPolicy(t, false)
	a.switchPolicy(t, true)
	s := a.m.State()
	for _, o := range s.Orders {
		if o.Live() && a.known[o.Client].Policy != "legacy" {
			t.Fatal("mixed ids")
		}
	}
}
func TestUnprovenReturn(t *testing.T) {
	a := fixture(t, Defaults())
	a.run(t)
	a.step(t)
	a.step(t)
	v, _ := a.sim.Snapshot()
	if a.transfer(v, handoff{}, true) == nil {
		t.Fatal("no predecessor")
	}
	for range 3 {
		a.step(t)
	}
	a.count(t, 0)
}

func TestTiming(t *testing.T) {
	for _, test := range []struct {
		name   string
		change func(*Config)
	}{
		{"observation", func(c *Config) { c.ObservationMS = c.Sender.Decision.Milliseconds() + 1 }},
		{"decision", func(c *Config) { c.ComputeMS = c.Sender.Decision.Milliseconds() + 1 }},
		{"gas", func(c *Config) { c.GasReserveWei = 1 }},
		{"capacity", func(c *Config) { c.Sender.Account.Mixed = 0 }},
	} {
		t.Run(test.name, func(t *testing.T) {
			c := Defaults()
			test.change(&c)
			a := fixture(t, c)
			v, _ := a.sim.Snapshot()
			err := a.reduce(v.Blocks[0])
			if err != nil && !errors.Is(err, sender.ErrCapacity) && !errors.Is(err, sender.ErrBudget) {
				t.Fatal(err)
			}
			if len(a.m.State().Transactions) != 0 {
				t.Fatal("opened without budget")
			}
		})
	}
	c := Defaults()
	c.Quote.Lean = true
	a := fixture(t, Defaults())
	v, _ := a.sim.Snapshot()
	if _, err := open(t.TempDir(), c, a.transport, v.Blocks[0]); !errors.Is(err, sender.ErrInvalid) {
		t.Fatal("lean")
	}
}

func TestTransferFailure(t *testing.T) {
	for _, reason := range []string{"partial", "disabled", "missing", "pending", "flags"} {
		t.Run(reason, func(t *testing.T) {
			a := fixture(t, Defaults())
			a.policy = "legacy"
			a.run(t)
			a.step(t)
			a.step(t)
			v, _ := a.sim.Snapshot()
			s := a.m.State()
			h := handoff{true, true, true, true, true, true, true, s.Head, s.Committed}
			switch reason {
			case "pending":
				v.Pending[2] = "unknown"
			case "flags":
				// Do not mutate the sequencer's committed snapshot during the pull.
				v.Blocks[2].Frame.Orders = append(v.Blocks[2].Frame.Orders[:0:0], v.Blocks[2].Frame.Orders...)
				v.Blocks[2].Frame.Orders[0].ReduceOnly = true
			case "missing":
				h.Fenced = false
			}
			err := a.transfer(v, h, false)
			if reason == "partial" || reason == "disabled" {
				must(t, err)
				a.step(t)
				if reason == "partial" {
					a.step(t, sim.Call{Op: "place", Account: "flow", Type: 4, TIF: 1, USD: "12"})
					if a.last.Risk.Markets[0].Position.Raw().Sign() == 0 {
						t.Fatal("no partial")
					}
				} else {
					a.step(t, sim.Call{Op: "disable"})
				}
			} else if err == nil {
				t.Fatal("accepted unproven transfer")
			}
			for range 5 {
				a.step(t)
			}
			a.count(t, 0)
		})
	}
}
