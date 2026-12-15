package reference

import (
	"os"
	"testing"
	"time"
)

func utcMS(s string) int64 {
	x, err := time.Parse(time.RFC3339, s+"Z")
	if err != nil {
		panic(err)
	}
	return x.UnixMilli()
}
func example(t *testing.T, s string) Calendar {
	t.Helper()
	b, err := os.ReadFile("calendars/" + s + ".example.json")
	if err != nil {
		t.Fatal(err)
	}
	cal, err := ParseCalendar(b)
	if err != nil {
		t.Fatal(err)
	}
	if cal.Symbol != s || !cal.Example || cal.Verified {
		t.Fatal("unsafe example")
	}
	return cal
}
func TestExamples(t *testing.T) {
	for _, s := range []string{"TSLA", "NVDA", "GOOGL", "NAS100", "SPX500", "XAU"} {
		t.Run(s, func(t *testing.T) {
			cal := example(t, s)
			c := Defaults(s)
			ms := utcMS("2026-03-09T16:00:00")
			window := SessionAt(c, ms, cal, cal, cal, []Halt{})
			if !window.Pull || window.Active() || window.Status != Unknown || window.MayAdd() {
				t.Fatal(window)
			}
			cal.Example = false
			cal.Verified = true
			window = SessionAt(c, ms, cal, cal, cal, []Halt{})
			if window.Active() == (s == "XAU") {
				t.Fatal(window)
			}
		})
	}
}
func TestSession(t *testing.T) {
	cal := example(t, "TSLA")
	cal.Example = false
	cal.Verified = true
	c := Defaults("TSLA")
	for _, tc := range []struct {
		date   string
		status Status
		pull   bool
	}{
		{"2026-03-06T14:29:59", Closed, true},
		{"2026-03-06T14:30:00", Open, false},
		{"2026-03-07T14:30:00", Closed, true},
		{"2026-03-09T13:30:00", Open, false},
		{"2026-03-09T19:45:00", Closing, false},
		{"2026-03-09T19:58:00", Closing, true},
		{"2026-03-09T20:00:00", Closed, true},
		{"2026-11-27T17:45:00", Closing, false},
		{"2026-11-27T18:00:00", Closed, true},
		{"2026-12-25T16:00:00", Closed, true},
		{"2027-01-05T16:00:00", Unknown, true},
	} {
		t.Run(tc.date, func(t *testing.T) {
			w := SessionAt(c, utcMS(tc.date), cal, cal, cal, []Halt{})
			if w.Status != tc.status || w.Pull != tc.pull || w.MayAdd() != (tc.status == Open) {
				t.Fatal(w)
			}
		})
	}
	ms := utcMS("2026-03-09T15:00:00")
	exit := cal
	exit.Breaks = []Hours{{"11:10", "11:20"}}
	if w := SessionAt(c, ms, cal, cal, exit, []Halt{}); w.Status != Closing || w.EndMS != ms+600000 {
		t.Fatal(w)
	}
	if SessionAt(c, ms, cal, Calendar{}, exit, []Halt{}).Status != Unknown || SessionAt(c, ms, cal, cal, exit, nil).Active() {
		t.Fatal("unknown")
	}
	if _, err := ParseCalendar([]byte(`{"Symbol":"TSLA","unknown":true}`)); err == nil {
		t.Fatal("schema")
	}
}

func TestHaltReopen(t *testing.T) {
	cal := example(t, "NVDA")
	cal.Example = false
	cal.Verified = true
	c := Defaults("NVDA")
	ms := utcMS("2026-03-09T15:00:00")
	events := []Halt{{ms, ms + 10000}}
	fresh := func(at int64) Frame {
		f := frame(at)
		f.Session = SessionAt(c, at, cal, cal, cal, events)
		f.Feed.FeedSymbol = "PERP_NVDA_USDC"
		f.Venue.Symbol = "NVDA"
		f.Checks[0].Symbol = "NVDA"
		return f
	}
	h := history()
	h.Symbol = "NVDA"
	h.UTC = ms / DayMS * DayMS
	controls := Controls{Reconciled: true, Cleared: true}
	s, _ := Step(c, State{}, fresh(ms-1000), number(1), h, controls)
	s, out := Step(c, s, fresh(ms), number(1), h, controls)
	if !out.Pull || out.Reference.Reason != "session" {
		t.Fatal(out)
	}
	stale := fresh(ms + 10000)
	stale.Feed.MS = ms - 1000
	_, out = Step(c, s, stale, number(1), h, controls)
	if !out.Pull {
		t.Fatal(out)
	}
	for i := int64(0); i <= 900; i++ {
		s, out = Step(c, s, fresh(ms+10000+i*1000), number(1), h, controls)
		if i == 0 && !out.Volatility.Opening || out.BlockAdditions != (i < 900) {
			t.Fatal(i, out)
		}
	}
	controls.Warning = true
	s, out = Step(c, s, fresh(ms+911000), number(1), h, controls)
	if out.Pull || !out.BlockAdditions || !out.WithdrawIncreasing || out.Transition.To != Stress {
		t.Fatal(out)
	}
	controls.Warning = false
	for i := int64(0); i <= 300; i++ {
		s, out = Step(c, s, fresh(ms+912000+i*1000), number(1), h, controls)
		if out.BlockAdditions != (i < 300) {
			t.Fatal(i, out)
		}
	}
}
