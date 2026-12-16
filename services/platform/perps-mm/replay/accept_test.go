package replay

import (
	r "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/recorder"
	"testing"
)

func TestFreeze(t *testing.T) {
	m := FixturePlan("example", tiny())
	f, err := Freeze(m)
	if err != nil {
		t.Fatal(err)
	}
	hash := f.Hash()
	m.Cohorts[0] = "other"
	if f.Hash() != hash {
		t.Fatal("not frozen")
	}
	if _, err = Freeze(m); err == nil {
		t.Fatal("side missing")
	}
	x := m.Validation.Start
	if f.Partition(x-1, x) != "purged" || f.Partition(x, x) != "validation" || f.Partition(m.Test.Start, m.Test.End-1) != "test" {
		t.Fatal("leak")
	}
	m = FixturePlan("test", tiny())
	m.Validation.Start--
	if _, err = Freeze(m); err == nil {
		t.Fatal("overlap")
	}
	m = FixturePlan("test", tiny())
	m.PresencePct = 98
	if _, err = Freeze(m); err == nil {
		t.Fatal("relaxed")
	}
}

func TestWindows(t *testing.T) {
	m := FixturePlan("trial", tiny())
	m.Stage = "trial"
	m.BandBP = 50
	m.Test = Period{4 * quarter, 8 * quarter}
	m.Warmup = Period{0, quarter}
	m.Train = Period{quarter, 2 * quarter}
	m.Validation = Period{2 * quarter, 4 * quarter}
	m.Closed = []Period{{6 * quarter, 7 * quarter}}
	m.Targets = [5]string{"0", "0", "0", units(100), units(100)}
	good := Point{MS: 4 * quarter, Valid: true, Fair: units(1000), Bid: units(995), Ask: units(1005)}
	for _, v := range []int{100, 200} {
		good.Depth = append(good.Depth, r.Band{Reference: "fair", BPS: v, HouseBid: units(90), HouseAsk: units(91)})
	}
	good.Cancels = make([]Delay, 100)
	good.Cancels[98] = Delay{Blocks: 2, MS: 1200}
	good.Cancels[99] = Delay{Blocks: 10, MS: 9999}
	ps := []Point{good, {MS: 5 * quarter}, {MS: 6 * quarter}, {MS: 7 * quarter}, {MS: 8 * quarter}}
	plan, err := Freeze(m)
	if err != nil {
		t.Fatal(err)
	}
	ws, total := Windows(ps, plan)
	if len(ws) != 3 || !ws[0].Clean || ws[1].Action != "" || ws[2].Action != "pull" || total.EligibleMS != 3*quarter || total.Both != 1 {
		t.Fatal(ws, total)
	}
	m.Predecessor = "pilot"
	plan, _ = Freeze(m)
	ws, _ = Windows(ps, plan)
	if ws[2].Action != "rollback to pilot" {
		t.Fatal(ws)
	}
	ps[0].Cancels = nil
	ws, _ = Windows(ps, plan)
	if ws[0].Clean || ws[1].Action != "" {
		t.Fatal("empty cancels earned a gate or a failure")
	}
}

func TestReview(t *testing.T) {
	m := FixturePlan("trial", tiny())
	m.Stage = "hold"
	m.BandBP = 50
	plan, err := Freeze(m)
	if err != nil {
		t.Fatal(err)
	}
	start := m.Test.Start
	o := Report{ManifestHash: plan.Hash(), Fills: []Fill{{TimeMS: start + 100}}}
	if a := plan.Review(o, true, nil); a.AtMS != start+100 || a.Decision != "pull" {
		t.Fatal(a)
	}
	if a := plan.Review(o, false, nil); a.AtMS != start || a.Decision != "pull" {
		t.Fatal(a)
	}
	if a := plan.Review(o, true, []Incident{{AtMS: start + 50, SafetyTrip: true}}); a.AtMS != start+50 || a.Decision != "pull" {
		t.Fatal(a)
	}
}
