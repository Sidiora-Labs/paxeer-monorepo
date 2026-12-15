package quote

import (
	"math/big"
	"testing"
)

func resting(c Config, f Frame) Frame {
	p := Neutral{}.Plan(c, f)
	for i, o := range p.Orders {
		f.Live = append(f.Live, Live{Order: o, Remaining: o.Base, PlacedFair: f.Output.Reference.F, ID: big.NewInt(int64(i + 1)).String()})
	}
	f.Schedule.Generation++
	f.Schedule.Height++
	return f
}
func TestRenewal(t *testing.T) {
	c, f := fixture(0, 60000)
	f = resting(c, f)
	for j := range f.Live {
		f.Live[j].Wire.Deadline = uint64(f.NowMS/1000 + 10)
	}
	f.Live[3].Wire.Deadline--
	p := Neutral{}.Plan(c, f)
	if p.Changes[0].ID != "4" || p.Changes[0].Action != Replace {
		t.Fatal(p.Changes)
	}
	for _, a := range p.Changes[1:] {
		if a.Action != Keep {
			t.Fatal(a)
		}
	}
	o := *p.Changes[0].Target
	f.Live = append(f.Live, Live{Order: o, ID: "new", Remaining: o.Base, Replaces: "4", Pending: true})
	f.Schedule.Generation++
	p = Neutral{}.Plan(c, f)
	for _, a := range p.Changes {
		if a.Action != Keep {
			t.Fatal(a)
		}
	}
	f.Live[10].Pending = false
	p = Neutral{}.Plan(c, f)
	if p.Changes[0].Action != Cancel || p.Changes[0].ID != "4" {
		t.Fatal(p.Changes)
	}
	f.Live[10].Unsafe = true
	p = Neutral{}.Plan(c, f)
	if p.Changes[0].Action != Keep || p.Changes[10].Action != Cancel {
		t.Fatal(p.Changes)
	}
}
func TestQueue(t *testing.T) {
	c, f := fixture(0, 60000)
	f = resting(c, f)
	f.Live[0].Remaining = new(Int).Quo(f.Live[0].Base, big.NewInt(2))
	p := Neutral{}.Plan(c, f)
	if p.Changes[0].Action != Keep {
		t.Fatal("no evidence")
	}
	pair := Pair{Keep: Expectation{integer(1), integer(50), integer(1)}, Replace: Expectation{decimal(.8), integer(100), integer(3)}, PlaceUSD: decimal(.001), CancelUSD: decimal(.001), OverlapUSD: decimal(.001)}
	f.Queue = func(l Live, o Order, horizon int64) []Pair {
		if horizon != 20 || l.ID != "1" {
			t.Fatal("unrelated review")
		}
		return []Pair{pair, pair}
	}
	p = Neutral{}.Plan(c, f)
	if p.Changes[0].Action != Replace {
		t.Fatal(p.Changes)
	}
	pair.OverlapUSD = decimal(.017)
	if (Neutral{}).Plan(c, f).Changes[0].Action != Keep {
		t.Fatal("zero improvement")
	}
	f.Live[0].Wire.ReduceOnly = true
	if (Neutral{}).Plan(c, f).Changes[0].Action != Cancel {
		t.Fatal("unsafe flags")
	}
}
func TestMove(t *testing.T) {
	c, f := fixture(0, 60000)
	f = resting(c, f)
	l := f.Live[0]
	x := context{Config: c, Frame: f, Plan: Plan{Half: integer(9)}, tick: decimal(.1), fair: integer(60000)}
	target := l.Order
	target.Wire.LimitPrice = scaled(decimal(59927.2))
	if x.review(l, target) {
		t.Fatal("early")
	}
	target.Wire.LimitPrice = scaled(decimal(59927.1))
	if !x.review(l, target) {
		t.Fatal("3.15 threshold")
	}
	l.Changed = true
	if x.review(l, l.Order) {
		t.Fatal("unchanged")
	}
}
func TestTiming(t *testing.T) {
	c, f := fixture(0, 60000)
	f = resting(c, f)
	f.Live[0].Wire.Deadline = uint64(f.NowMS/1000 + 10)
	for name, edit := range map[string]func(*Schedule){
		"busy":       func(s *Schedule) { s.OverlapBusy = true },
		"lastHeight": func(s *Schedule) { s.LastRoutine = s.Height },
		"drain":      func(s *Schedule) { s.EmergencyMS = 6001 },
		"mixed":      func(s *Schedule) { s.MarketUsed = 4 },
		"queue":      func(s *Schedule) { s.FinishMS = f.NowMS + 10000 },
		"inclusion":  func(s *Schedule) { s.InclusionMS = f.NowMS + 20000; s.FinishMS = s.InclusionMS },
	} {
		t.Run(name, func(t *testing.T) {
			g := f
			edit(&g.Schedule)
			p := Neutral{}.Plan(c, g)
			for _, a := range p.Changes {
				if a.Action != Keep {
					t.Fatal(a)
				}
			}
		})
	}
	c.Reference.ReduceMS = 130000
	f.Live = nil
	f.Session.EndMS = f.BlockMS + 141000
	p := Neutral{}.Plan(c, f)
	if p.Orders[0].Wire.Deadline != uint64(f.NowMS/1000+20) {
		t.Fatal("shortening")
	}
	f.Session.EndMS = f.BlockMS + 132000
	p = Neutral{}.Plan(c, f)
	if !p.Suppress || len(p.Changes) > 0 {
		t.Fatal("lead")
	}
}
func TestHold(t *testing.T) {
	c, f := fixture(0, 60000)
	c.Pilot = true
	c.HoldOnly = true
	c.StageWidth = 50
	c.Prefix = 1
	f = resting(c, f)
	f.HoldStarted = true
	if (Neutral{}).Plan(c, f).EndHold {
		t.Fatal("early")
	}
	f.Live[0].Wire.Deadline = uint64(f.NowMS/1000 + 10)
	p := Neutral{}.Plan(c, f)
	if !p.EndHold || len(p.Changes) != 2 || p.Changes[1].Action != Cancel {
		t.Fatal(p)
	}
	f.Live = nil
	if !(Neutral{}).Plan(c, f).EndHold {
		t.Fatal("replenishment")
	}
}
