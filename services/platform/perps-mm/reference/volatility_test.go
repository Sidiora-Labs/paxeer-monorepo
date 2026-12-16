package reference

import (
	"math"
	"testing"
)

func near(t *testing.T, a, b float64) {
	t.Helper()
	if !finite(a) || math.Abs(a-b) > 1e-12*max(1, math.Abs(b)) {
		t.Fatalf("got %.16g want %.16g", a, b)
	}
}

func TestVariance(t *testing.T) {
	c, h := Defaults("BTC"), history()
	var s Series
	var e Estimate
	for i := int64(0); i <= 900; i++ {
		p := number(10000)
		if i == 900 {
			p = number(10100)
		}
		s, e = Observe(c, s, start+i*1000, 1, p, number(1), h)
		if e.Ready != (i == 900) {
			t.Fatal(i, e)
		}
	}
	x := math.Log(1.01)
	near(t, e.Short.Variance, x*x/60)
	near(t, e.Long.Variance, x*x/900)
	near(t, e.Fast, e.Long.Variance)
	near(t, e.Slow, e.Long.Variance)
	near(t, e.Floor, 1.0/10100)
	near(t, e.V0, .0001)
	near(t, e.Ratio, x/math.Sqrt(60)/.0001)
	near(t, e.Jump, x/.0001)
	_, repeat := Observe(c, s, start+900000, 1, number(10100), number(1), h)
	if repeat != e {
		t.Fatal("decay on repeat")
	}
	_, irregular := Observe(c, s, start+901500, 1, number(10000), number(1), h)
	near(t, irregular.Short.Coverage, 59.5/60)
	near(t, irregular.Short.Variance, 2*x*x/59.5)
	near(t, irregular.Long.Coverage, 899.5/900)
	for half, got := range map[float64]float64{10: irregular.Fast, 120: irregular.Slow} {
		w := math.Exp2(-1.5 / half)
		near(t, got, w*x*x/900+(1-w)*x*x/1.5)
	}
	near(t, irregular.Jump, x/(.0001*math.Sqrt(1.5)))
	h.Floor = .01
	_, floor := Observe(c, s, start+901000, 1, number(10100), number(1), h)
	near(t, floor.V, .01)
	near(t, floor.V0, .01)
	c.Updates = 61
	_, short := Observe(c, s, start+901000, 1, number(10100), number(1), h)
	if short.Warm {
		t.Fatal("count")
	}
	c = Defaults("BTC")
	c.Coverage = 1
	_, short = Observe(c, s, start+901500, 1, number(10100), number(1), h)
	if short.Warm {
		t.Fatal("coverage")
	}
}

func TestGap(t *testing.T) {
	c, h := Defaults("BTC"), history()
	s, _ := Observe(c, Series{}, start, 1, number(10000), number(1), h)
	_, e := Observe(c, s, start+2500, 1, number(10000), number(1), h)
	if e.Gap {
		t.Fatal("equality")
	}
	h.AggregateMS = 500
	s, e = Observe(c, s, start+1501, 1, number(15000), number(1), h)
	if !e.Gap || e.Jump < 8 || e.Short.Count != 0 || e.Fast != 0 {
		t.Fatal(e)
	}
	near(t, e.Jump, math.Log(1.5)/(.0001*math.Sqrt(1.501)))
	for i := int64(1); i <= 900; i++ {
		s, e = Observe(c, s, start+1501+i*1000, 1, number(15000), number(1), h)
		if e.Ready != (i == 900) || e.Long.Variance != 0 {
			t.Fatal(i, e)
		}
	}
	_, e = Observe(c, s, start+902000, start+902000, number(12000), number(1), h)
	if !e.Opening || !e.Gap || e.Jump == 0 || e.Ready || e.Long.Count != 0 {
		t.Fatal(e)
	}
}

func TestBootstrap(t *testing.T) {
	c := Defaults("BTC")
	utc := start / DayMS * DayMS
	var days []Day
	var state ArchiveState
	for i := -45; i < 0; i++ {
		day := utc + int64(i)*DayMS
		var h *History
		if len(days) >= 7 {
			med, ok := Medians(c, day, days[len(days)-7:])
			if !ok {
				t.Fatal(i)
			}
			h = &med
		}
		var frames []Frame
		for j := 0; j <= 901; j++ {
			frames = append(frames, frame(day+int64(j)*1000))
		}
		var d Day
		state, d = Capture(c, day, state, number(1), h, frames)
		d.Complete = true
		if len(d.AggregateIntervals) != 901 || len(d.Checks["A"]) != 901 {
			t.Fatal(i)
		}
		if h != nil && len(d.Samples) != 2 {
			t.Fatal(i, len(d.Samples))
		}
		days = append(days, d)
	}
	days = days[8:]
	h, ok := Freeze(c, utc, days)
	if !ok || h.AggregateMS != 1000 || h.CadenceMS["A"] != 1000 || h.Baseline != .0001 || h.Floor != 0 {
		t.Fatal(h)
	}
	equal(t, h.SpreadBP["A"], "2")
	_, r := Evaluate(c, Cursor{}, frame(start), h)
	if !r.Valid {
		t.Fatal(r)
	}
	_, r = Evaluate(c, Cursor{}, frame(start+DayMS), h)
	if r.Valid {
		t.Fatal("expired")
	}
	if _, ok = Freeze(c, utc, days[1:]); ok {
		t.Fatal("short history")
	}
	days[0].Complete = false
	if _, ok = Freeze(c, utc, days); ok {
		t.Fatal("missing day")
	}
}

func TestDailyFloor(t *testing.T) {
	c := Defaults("BTC")
	utc := start / DayMS * DayMS
	days := make([]Day, 37)
	for i := range days {
		v := float64(i + 1)
		if i >= 30 {
			v = 1
		}
		days[i] = Day{"BTC", utc - int64(37-i)*DayMS, true, false, []Sample{{v, v}}, []int64{500, 1000}, map[string][]CheckSample{"A": {{500, number(1)}, {1000, number(2)}}}}
	}
	h, ok := Freeze(c, utc, days)
	// Today's 30 values are seven ones, then 8..30. Day 33 uses three ones and 4..30.
	if !ok || h.AggregateMS != 750 || h.CadenceMS["A"] != 750 || h.Floor != 8 || h.Baseline != 8 {
		t.Fatal(h)
	}
	equal(t, h.SpreadBP["A"], "3/2")
}

func TestRawHealth(t *testing.T) {
	frames := []Frame{frame(start), frame(start + 1000), frame(start + 2000), frame(start + 3000)}
	frames[1].Feed.Quorum = false
	_, d := Capture(Defaults("BTC"), start/DayMS*DayMS, ArchiveState{}, number(1), nil, frames)
	if len(d.AggregateIntervals) != 1 || len(d.Checks["A"]) != 1 || d.Complete {
		t.Fatal(d)
	}
}

func TestRollover(t *testing.T) {
	c, h := Defaults("BTC"), history()
	var s Series
	for i := int64(0); i <= 900; i++ {
		s, _ = Observe(c, s, start+i*1000, 1, number(10000), number(1), h)
	}
	h.UTC += DayMS
	_, e := Observe(c, s, start+900000, 1, number(10000), number(1), h)
	if e.Ready || !e.Warm {
		t.Fatal(e)
	}
}

func TestSessionHistory(t *testing.T) {
	c := Defaults("TSLA")
	utc := start / DayMS * DayMS
	days := make([]Day, 37)
	for i := range days {
		d := Day{Symbol: "TSLA", UTC: utc - int64(37-i)*DayMS, Complete: true, Closed: i%7 >= 5}
		if !d.Closed {
			d.Samples = []Sample{{.1, .2}}
			d.AggregateIntervals = []int64{1000}
			d.Checks = map[string][]CheckSample{"A": {{800, number(2)}}}
		}
		days[i] = d
	}
	if _, ok := Freeze(c, utc, days); !ok {
		t.Fatal("verified closures")
	}
	days[5].Samples = []Sample{{1, 1}}
	if _, ok := Freeze(c, utc, days); ok {
		t.Fatal("closed session sample")
	}
}

func TestNoFeedback(t *testing.T) {
	c, h := Defaults("BTC"), history()
	var s State
	for i := int64(0); i <= 900; i++ {
		f := frame(start + i*1000)
		f.Venue.Mark = number(9999 + 2*(i%2))
		var out Output
		s, out = Step(c, s, f, number(1), h, Controls{Reconciled: true, Cleared: true})
		if out.Volatility.Long.Variance != 0 || out.Volatility.Jump != 0 {
			t.Fatal(i, out)
		}
	}
}
