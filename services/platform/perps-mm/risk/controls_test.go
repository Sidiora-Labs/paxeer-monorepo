package risk

import (
	"fmt"
	"testing"
)

func TestLadder(t *testing.T) {
	for _, v := range []struct {
		q    int64
		want Action
	}{{0, Normal}, {2, Widen}, {6, OneSide}, {8, ReduceOnly}, {10, ReduceOnly}} {
		f := frame(0)
		f.Markets[0].FrozenUnits = Units(10)
		f.Markets[0].Position = Units(v.q)
		d := ctrl(t, f)
		if d.Action != v.want || v.q >= 2 && (!d.HalfBuy || !d.NoLean) {
			t.Fatal(v, d)
		}
	}
	for _, v := range []struct {
		name   string
		amount int64
		want   Action
	}{
		{"loss", 100, Pull}, {"loss", 200, Stop}, {"daily", 500, ReduceOnly}, {"daily", 1000, Stop}, {"peak", 1000, ReduceOnly}, {"peak", 2000, Stop}, {"discount", 100, ReduceOnly}, {"discount", 200, Stop},
	} {
		t.Run(fmt.Sprintf("%s%d", v.name, v.amount), func(t *testing.T) {
			f := frame(0)
			switch v.name {
			case "loss":
				f.Markets[0].Loss24 = Units(v.amount)
			case "daily":
				f.Account.Trailing = Units(v.amount)
			case "peak":
				f.Account.Peak = Units(v.amount)
			case "discount":
				f.Account.DiscountBP = v.amount
			}
			if got := ctrl(t, f); got.Action != v.want {
				t.Fatal(got)
			}
		})
	}
}

func TestLimits(t *testing.T) {
	f := frame(0)
	c := Defaults()
	p := must(t, f)
	p.E = Units(100000)
	for _, v := range []struct {
		im, mm, gross, net, distance int64
		want                         Action
	}{
		{25000, 0, 0, 0, 3000, Shrink}, {35000, 0, 0, 0, 3000, ReduceOnly}, {40000, 0, 0, 0, 3000, Stop},
		{0, 35000, 0, 0, 3000, ReduceOnly}, {0, 50000, 0, 0, 3000, Stop}, {0, 0, 22500, 0, 3000, Shrink}, {0, 0, 30000, 0, 3000, ReduceOnly},
		{0, 0, 0, 9000, 3000, OneSide}, {0, 0, 0, 12000, 3000, ReduceOnly}, {0, 0, 0, 0, 2000, ReduceOnly}, {0, 0, 0, 0, 1000, Stop},
	} {
		p.IM = Units(v.im)
		p.MM = Units(v.mm)
		p.Gross = Units(v.gross)
		p.Net.High = Units(v.net)
		p.Stress.DistanceBP = v.distance
		if d := accountRules(c, f, p); d.Action != v.want {
			t.Fatal(v, d)
		}
	}
	p = must(t, f)
	p.Groups[0].Gross = Units(9000)
	if Controls(c, f, p)[0].Action != ReduceOnly {
		t.Fatal("group warning")
	}
	p.Groups[0].Factor = Units(8000)
	if Controls(c, f, p)[0].Action != ReduceOnly {
		t.Fatal("group hard")
	}
	f.Account.Paused = true
	f.Account.Forced = true
	if ctrl(t, f).Action != Stop {
		t.Fatal("precedence")
	}
}

func TestZeroAndExit(t *testing.T) {
	c := Defaults()
	f := frame(0)
	m := &f.Markets[0]
	m.Exit = zero
	m.Position = Units(1)
	p := must(t, f)
	x := p.Markets[0]
	if !x.Trapped || x.Units.sign() != 0 || ctrl(t, f).Action != Pull {
		t.Fatal(x)
	}
	ordinary := Veto(c, f, pair(Units(1)))
	if ordinary.Approved[0].Base.sign() != 0 || !ordinary.Exits[0].ReviewDue {
		t.Fatal(ordinary)
	}
	o := order("exit", false, Units(3))
	o.Reduce = true
	q := Proposal{Place: []Order{o}}
	d := Veto(c, f, q)
	eq(t, d.Approved[0].Base, Units(1))
	prior := order("pending", false, Units(1).bp(4000))
	prior.Reduce = true
	prior.Trigger = true
	f.Orders = []Order{prior}
	d = Veto(c, f, q)
	eq(t, d.Approved[0].Base, Units(1).bp(6000))
	f.Orders[0].Reduce = false
	if d = Veto(c, f, q); d.Approved[0].Base.sign() != 0 || len(d.Cancel) == 0 {
		t.Fatal(d)
	}
	f.Orders = nil
	m.Enforced = false
	if Veto(c, f, q).Approved[0].Base.sign() != 0 {
		t.Fatal("unenforced")
	}
	m.Enforced = true
	m.Position = zero
	if Veto(c, f, q).Approved[0].Base.sign() != 0 {
		t.Fatal("flat")
	}
}
func TestAges(t *testing.T) {
	c := Defaults()
	f := frame(0)
	m := &f.Markets[0]
	m.Position = Units(1)
	plan := func() Exit { return Veto(c, f, Proposal{}).Exits[0] }
	if e := plan(); e.Reason != "natural" {
		t.Fatal(e)
	}
	m.AgeMS = 30000
	if e := plan(); e.IOC || !e.ReduceOnly || e.Base.sign() == 0 {
		t.Fatal(e)
	}
	m.LocalBase = Units(1).bp(5000)
	m.LocalPrice = Units(998).floor(integer(10))
	m.AgeMS = 60000
	if e := plan(); !e.IOC || e.Base.cmp(m.LocalBase) != 0 {
		t.Fatal(e)
	}
	m.LocalPrice = Units(99)
	if plan().IOC {
		t.Fatal("slippage")
	}
	m.Position = Units(1).bp(100)
	if !plan().Dust {
		t.Fatal("dust")
	}
	f.Account.Paused = true
	if plan().Base.sign() != 0 {
		t.Fatal("pause")
	}
}

func TestTrial(t *testing.T) {
	c := Defaults()
	f := frame(0)
	m := &f.Markets[0]
	m.Exit = zero
	m.Hedged = false
	m.Trial = Trial{ID: "one", Attended: true, Plan: true, Proven: true, Reserve: Units(120), RenewalMS: f.NowMS + 20000}
	q := pair(Units(1))
	_, lot := m.grid()
	for i, o := range q.Place {
		q.Place[i].TrialID = "one"
		q.Place[i].Base = m.MinUSD.mul(Units(1)).ceil(o.Limit.mul(lot)).mul(lot)
	}
	if d := Veto(c, f, q); d.Approved[0].Base.sign() == 0 {
		t.Fatal(d)
	}
	m.Trial.Reserve = Units(88)
	if Veto(c, f, q).Approved[0].Base.sign() != 0 {
		t.Fatal("unfunded shock")
	}
	m.Trial.Reserve = Units(120)
	m.Trial.SpentBuy = true
	if Veto(c, f, q).Approved[0].Base.sign() != 0 {
		t.Fatal("renewal")
	}
	f.Orders = q.Place
	m.Trial.Fill = true
	if d := Veto(c, f, q); len(d.Cancel) != 2 || d.Approved[1].Base.sign() != 0 {
		t.Fatal("first fill")
	}
	m.Trial.Fill = false
	m.Trial.RenewalMS = f.NowMS
	if ctrl(t, f).Action != Pull {
		t.Fatal("lead")
	}
}

func TestEpisodes(t *testing.T) {
	c := Defaults()
	f := frame(0)
	x := Exposure{Cap: Units(1200), Units: Units(12)}
	f.Events.Before = map[int]Caps{0: {Units(8), Units(1000)}}
	trip := func() Trip { return EventTrip(c, f, 0, x) }
	for i := 0; i < 5; i++ {
		v := Fill{Match: fmt.Sprint(i), Aggressor: "sweep", MS: f.NowMS - 200, Height: f.Height, Log: int64(i), Buy: true, Base: Units(1).bp(100), USD: Units(1)}
		f.Events.Fills = append(f.Events.Fills, v, v)
	}
	if a := trip(); a.BuyCount != 1 || a.Buy || a.BuyGross.USD.cmp(Units(5)) != 0 {
		t.Fatal(a)
	}
	f.Events.Fills = f.Events.Fills[:1]
	for i := 1; i < 5; i++ {
		v := f.Events.Fills[0]
		v.Aggressor = fmt.Sprint(i)
		v.Match = v.Aggressor
		v.Log = int64(i)
		f.Events.Fills = append(f.Events.Fills, v)
		if i == 2 && (!trip().Buy || trip().Pull || trip().Sell) {
			t.Fatal(trip())
		}
	}
	if !trip().Pull {
		t.Fatal("five")
	}
	f.Events.Fills = f.Events.Fills[:1]
	v := &f.Events.Fills[0]
	v.Base = Units(2)
	if !trip().Buy || trip().Pull {
		t.Fatal(trip())
	}
	v.USD = Units(500)
	if !trip().Pull {
		t.Fatal("USD denominator")
	}
	v.MS = f.NowMS - 2000
	if trip().Buy {
		t.Fatal("open left endpoint")
	}
	v.Before = Units(100)
	v.Height--
	f.Events.Fills = append(f.Events.Fills, Fill{Match: "after", Aggressor: "next", Buy: true, Height: f.Height, MS: f.NowMS, After: Units(99), Base: integer(1), USD: Units(1)})
	if !trip().Buy {
		t.Fatal("adverse")
	}
}

func TestReliability(t *testing.T) {
	c := Defaults()
	f := frame(0)
	a := Attempt{Height: f.Height, SentMS: f.NowMS - 1200, Pending: true}
	f.Events.Attempts = []Attempt{a}
	if r := ReliabilityTrip(c, f); !r.Freeze || r.Stop {
		t.Fatal(r)
	}
	a.SentMS = f.NowMS
	a.Height -= 2
	f.Events.Attempts = []Attempt{a, a}
	if !ReliabilityTrip(c, f).Stop {
		t.Fatal("two failures")
	}
	a.PostOnlyConflict = true
	f.Events.Attempts = []Attempt{a}
	if r := ReliabilityTrip(c, f); r.Freeze || r.Reprices != 1 {
		t.Fatal(r)
	}
	f.Events.Attempts = []Attempt{{Failed: true, Cancel: true}}
	if !ReliabilityTrip(c, f).Stop {
		t.Fatal("cancel")
	}
}

func review() Review {
	return Review{"a", "b", "incident", "proof", "restore", 1800001000000, true, true, true}
}
func TestRecovery(t *testing.T) {
	c := Defaults()
	h := Clearance{NowMS: 1, Continuous: true, Warm: true, Reconciled: true, Cancels: true, Writer: true, Nonce: true, Acks: true, Clocks: true, Sessions: true, Incident: true, CauseClear: true, Review: review(), Metrics: []Metric{{Units(80), Units(100), false}}}
	l := Lock{Rule: Rule{Action: Stop, Reason: "loss"}}
	l = Recover(c, l, h)
	h.NowMS += 600000
	l = Recover(c, l, h)
	if !l.TechnicalReset || l.Rule.Action != Stop {
		t.Fatal(l)
	}
	h.Metrics[0].Value = Units(79)
	l = Recover(c, l, h)
	h.NowMS += 299999
	h.Acks = false
	l = Recover(c, l, h)
	h.NowMS++
	h.Acks = true
	l = Recover(c, l, h)
	if l.Rule.Action != Stop {
		t.Fatal("relapse")
	}
	for l.Rule.Action != Normal {
		old := l.Rule.Action
		l = Recover(c, l, h)
		h.NowMS += 300000
		l = Recover(c, l, h)
		if l.Rule.Action != old-1 {
			t.Fatal(l)
		}
	}
	if l.RestartBP != 2500 {
		t.Fatal("promotion")
	}
	h.Permanent = true
	l.Rule.Action = Stop
	l = Recover(c, l, h)
	if !l.WindDown || l.Retired {
		t.Fatal(l)
	}
	h.Flat = true
	h.Terminal = true
	l = Recover(c, l, h)
	if !l.Retired {
		t.Fatal(l)
	}
	f := frame(0)
	f.Account.Inception = Units(2000)
	f.Markets[0].Position = Units(1)
	o := order("manual", false, Units(1))
	o.Reduce = true
	q := Proposal{Place: []Order{o}}
	if Veto(c, f, q).Approved[0].Base.sign() != 0 {
		t.Fatal("automatic stopped exit")
	}
	f.Supervision = review()
	if d := Veto(c, f, q); d.Controls[0].Action != Stop || d.Approved[0].Base.sign() == 0 {
		t.Fatal(d)
	}
}

func TestCheckpoint(t *testing.T) {
	c := Defaults()
	prev := frame(0)
	prev.Account.DayMinimum = Units(50000)
	prev.Account.Inception = Units(2000)
	prev.Markets[0].FrozenUnits = Units(2)
	p := must(t, prev)
	prev.Locks = Veto(c, prev, Proposal{}).Locks
	next := frame(0)
	next.Account.Economic = Units(100)
	next, err := CarryForward(prev, p, next, false, nil)
	if err != nil {
		t.Fatal(err)
	}
	got := must(t, next)
	eq(t, got.C, Units(50000))
	eq(t, got.Inception, Units(1900))
	eq(t, got.Markets[0].Units, Units(2))
	if ctrl(t, next).Action != Stop {
		t.Fatal("lost latch")
	}
	next.NowMS += 86400000
	next.ExpiresMS = next.NowMS + 1000
	next.Account.DayMinimum = Units(100000)
	next, err = CarryForward(prev, p, next, true, nil)
	if err != nil {
		t.Fatal(err)
	}
	eq(t, must(t, next).C, Units(100000))
	if ctrl(t, next).Action != Stop {
		t.Fatal("midnight reset")
	}
}
