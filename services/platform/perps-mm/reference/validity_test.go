package reference

import (
	"math/big"
	"testing"
)

const start int64 = 20000*DayMS + 3600000

func units() Conversion { return Conversion{true, number(1), number(1)} }
func book(id string, ms, mid int64) Book {
	return Book{"BTC", "check", id, ms, units(), []Level{{number(mid - 1), number(1), false}}, []Level{{number(mid + 1), number(1), false}}, true}
}
func frame(ms int64) Frame {
	return Frame{
		Clock:   Clock{ms, ms, 0, uint64(ms), "head"},
		Feed:    Aggregate{ms, uint64(ms), "PERP_BTC_USDC", "feed", []string{"A"}, number(10000), number(10000), units(), true, true, 1, "head"},
		Venue:   Venue{"head", "venue", "BTC", true, true, number(10000), number(10000)},
		Session: Session{"BTC", Open, 1, 1 << 62, false},
		Checks:  []Book{book("A", ms, 10000)},
	}
}
func history() History {
	return History{"BTC", start / DayMS * DayMS, 1000, .00001, .0001, map[string]float64{"A": 500, "B": 500, "C": 500}, map[string]*Rat{"A": number(2), "B": number(2), "C": number(2)}, true}
}
func eval(f Frame) Result { _, r := Evaluate(Defaults("BTC"), Cursor{}, f, history()); return r }
func equal(t *testing.T, v *Rat, want string) {
	t.Helper()
	if v == nil || v.RatString() != want {
		t.Fatalf("got %v want %s", v, want)
	}
}

func TestValidity(t *testing.T) {
	for _, tc := range []struct {
		name, reason string
		edit         func(*Frame)
	}{
		{"ok", "", func(f *Frame) {}},
		{"disabled", "disabled_or_stale", func(f *Frame) { f.Venue.Enabled = false }},
		{"feed", "disabled_or_stale", func(f *Frame) { f.Feed.Fresh = false }},
		{"venue", "disabled_or_stale", func(f *Frame) { f.Venue.Fresh = false }},
		{"future", "future", func(f *Frame) { f.Feed.MS++ }},
		{"check_future", "check_time", func(f *Frame) { f.Checks[0].MS++ }},
		{"wall", "clock", func(f *Frame) { f.Clock.WallMS = 0 }},
		{"chain", "clock", func(f *Frame) { f.Clock.ChainMS = 0 }},
		{"uncertainty", "clock", func(f *Frame) { f.Clock.UncertaintyMS = 101 }},
		{"quorum", "quorum", func(f *Frame) { f.Feed.Quorum = false }},
		{"sources", "quorum", func(f *Frame) { f.Feed.Sources = []string{"A", "A"}; f.Feed.Required = 2 }},
		{"missing", "check_quorum", func(f *Frame) { f.Checks = nil }},
		{"not_separate", "provenance", func(f *Frame) { f.Checks[0].Reader = "feed" }},
		{"anonymous", "provenance", func(f *Frame) { f.Checks[0].Upstream = "" }},
		{"symbol", "provenance", func(f *Frame) { f.Feed.FeedSymbol = "PERP_BTC_USDL" }},
		{"hash", "height", func(f *Frame) { f.Feed.Hash = "another" }},
		{"index", "price", func(f *Frame) { f.Venue.Index = number(10001) }},
		{"zero", "price", func(f *Frame) { f.Feed.Index = number(0) }},
		{"zero_mark", "price", func(f *Frame) { f.Feed.Mark = number(0) }},
		{"zero_venue", "price", func(f *Frame) { f.Venue.Mark = nil }},
		{"fx", "conversion", func(f *Frame) { f.Feed.Units.Verified = false }},
		{"check_fx", "conversion", func(f *Frame) { f.Checks[0].Units.USDLPerQuote = nil }},
		{"closed", "session", func(f *Frame) { f.Session.Status = Unknown }},
		{"cross", "invalid_book", func(f *Frame) { f.Checks[0].Bids[0].Price = number(10002) }},
		{"house", "invalid_book", func(f *Frame) { f.Checks[0].Asks[0].House = true }},
		{"alignment", "alignment", func(f *Frame) { f.Checks[0].MS -= 1001 }},
		{"no_asof", "alignment", func(f *Frame) { f.Feed.MS-- }},
		{"feed_mark_trip", "basis_trip", func(f *Frame) { f.Feed.Mark = number(9980) }},
		{"venue_mark_trip", "basis_trip", func(f *Frame) { f.Venue.Mark = number(10020) }},
		{"spread_trip", "spread_trip", func(f *Frame) { f.Checks[0].Bids[0].Price = number(9995); f.Checks[0].Asks[0].Price = number(10005) }},
		{"check_trip", "check_age_trip", func(f *Frame) { f.Clock.WallMS += 1600 }},
		{"feed_trip", "aggregate_age_trip", func(f *Frame) { f.Clock.ChainMS += 2500 }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := frame(start)
			tc.edit(&f)
			r := eval(f)
			if r.Reason != tc.reason || r.Trip != (tc.reason != "") || r.Trip == r.Valid {
				t.Fatal(r)
			}
		})
	}
}

func TestWarnings(t *testing.T) {
	for _, tc := range []struct {
		reason string
		edit   func(*Frame)
	}{
		{"check_age_warning", func(f *Frame) { f.Clock.UncertaintyMS = 100; f.Clock.WallMS += 700 }},
		{"aggregate_age_warning", func(f *Frame) { f.Clock.ChainMS += 1500 }},
		{"spread_warning", func(f *Frame) { f.Checks[0].Bids[0].Price = number(9997); f.Checks[0].Asks[0].Price = number(10003) }},
		{"basis_warning", func(f *Frame) { f.Venue.Mark = number(9990) }},
	} {
		t.Run(tc.reason, func(t *testing.T) {
			f := frame(start)
			tc.edit(&f)
			_, out := Step(Defaults("BTC"), State{}, f, number(1), history(), Controls{})
			r := out.Reference
			if !r.Valid || !r.Warning || r.Reason != tc.reason || out.Transition.To != Stress || !out.BlockAdditions || !out.WithdrawIncreasing {
				t.Fatal(out)
			}
		})
	}
}

func TestClocks(t *testing.T) {
	c := Defaults("BTC")
	prev, r := Classify(c, Cursor{}, frame(start))
	if !r.New {
		t.Fatal(r)
	}
	f := frame(start)
	f.Clock.WallMS += 800
	_, r = Classify(c, prev, f)
	if !r.Warning || r.New || r.AggregateAgeMS != 800 || r.HeadAgeMS != 800 {
		t.Fatal(r)
	}
	f = frame(start + 1)
	_, r = Classify(c, prev, f)
	if !r.New || !r.Valid {
		t.Fatal(r)
	}
	for _, tc := range []struct {
		code string
		edit func(*Frame)
	}{
		{"clock_regress", func(f *Frame) { f.Clock.WallMS = start - 1 }},
		{"clock_regress", func(f *Frame) { f.Clock.ChainMS = start - 1 }},
		{"clock_regress", func(f *Frame) { f.Clock.Height-- }},
		{"regress", func(f *Frame) { f.Feed.MS-- }},
		{"replay", func(f *Frame) { f.Feed.Sequence++ }},
		{"check_replay", func(f *Frame) { f.Checks[0].MS-- }},
		{"check_regress", func(f *Frame) { f.Checks = append(f.Checks, book("A", start-1, 10000)) }},
	} {
		f = frame(start)
		tc.edit(&f)
		_, r = Classify(c, prev, f)
		if !r.Trip || r.Reason != tc.code {
			t.Fatal(tc.code, r)
		}
	}
}

func TestMedian(t *testing.T) {
	f := frame(start)
	f.Clock.WallMS += 100
	f.Checks = append(f.Checks, f.Checks[0], book("B", start, 10001), book("A", start+50, 10002))
	r := eval(f)
	if !r.Valid || len(r.Checks) != 2 || !r.Checks[0].Shared {
		t.Fatal(r)
	}
	equal(t, r.K, "20001/2")
	equal(t, r.LatestK, "20003/2")
	equal(t, r.DivergenceBP, "2")
	f.Checks = append(f.Checks, book("C", start, 10000), book("C", start+100, 10020))
	r = eval(f)
	equal(t, r.K, "10000")
	equal(t, r.LatestK, "10002")
	if r.Reason != "basis_trip" {
		t.Fatal(r)
	}
	equal(t, r.F, "10000")
	f.Checks = []Book{book("A", start, 10020), book("A", start+1, 10000)}
	if eval(f).Reason != "basis_trip" {
		t.Fatal("aligned spike ignored")
	}
}

func TestDepth(t *testing.T) {
	b := book("A", start, 10000)
	b.Units.Multiplier = number(2)
	b.Units.USDLPerQuote = big.NewRat(1, 2)
	b.Bids = append(b.Bids, Level{number(10000), number(500), true}, Level{number(9800), number(500), false})
	a, err := ReadBook(b)
	if err != "" {
		t.Fatal(err)
	}
	equal(t, a.Bids[0].Size, "1/2")
	other, _ := ReadBook(book("B", start, 10000))
	equal(t, Depth([]Curve{a, a, other}, number(10000)), "9999/2")
	other.Accessible = false
	equal(t, Depth([]Curve{a, a, other}, number(10000)), "0")
	minutes := make([]*Rat, 11)
	for i := 1; i < len(minutes); i++ {
		minutes[i] = number(int64(i))
	}
	equal(t, D(number(3), minutes), "1")
	minutes[1] = nil
	equal(t, D(number(3), minutes), "0")
}

func TestSplit(t *testing.T) {
	c := Defaults("BTC")
	a := frame(start)
	b := frame(start + 1000)
	b.Feed.Index = number(5000)
	b.Feed.Mark = number(5000)
	b.Venue.Index = number(5000)
	b.Venue.Mark = number(5000)
	b.Feed.Units.Multiplier = number(2)
	s, _ := Step(c, State{}, a, number(1), history(), Controls{})
	_, out := Step(c, s, b, number(1), history(), Controls{})
	if !out.Reference.Valid || out.Volatility.Return != 0 || out.Volatility.Short.Count != 1 {
		t.Fatal(out)
	}
	equal(t, out.Reference.F, "10000")
}

func TestAlignedReplay(t *testing.T) {
	c := Defaults("BTC")
	f := frame(start)
	f.Clock.WallMS += 100
	f.Checks = append(f.Checks, book("A", start+100, 10001))
	prev, r := Classify(c, Cursor{}, f)
	if !r.Valid {
		t.Fatal(r)
	}
	f.Checks[0] = book("A", start, 10002)
	_, r = Classify(c, prev, f)
	if r.Reason != "check_replay" {
		t.Fatal(r)
	}
	f = frame(start + 200)
	f.Checks = []Book{book("A", start, 10000), book("A", start+201, 10001)}
	f.Clock.WallMS++
	_, r = Classify(c, prev, f)
	if r.Reason != "check_replay" {
		t.Fatal(r)
	}
}

func TestLimitsAndDuplicates(t *testing.T) {
	f := frame(start)
	f.Checks[0].MS -= 1000
	if r := eval(f); !r.Valid || !r.Warning {
		t.Fatal(r)
	}
	f = frame(start)
	f.Checks = append(f.Checks, book("A", start, 10000))
	f.Checks[1].Reader = "mirror"
	c := Defaults("BTC")
	c.MinChecks = 2
	_, r := Classify(c, Cursor{}, f)
	if r.Reason != "check_quorum" {
		t.Fatal(r)
	}
	f.Checks[1].Bids[0].Size = number(20)
	if eval(f).Reason != "duplicate_conflict" {
		t.Fatal("conflicting mirrors")
	}
	f = frame(start)
	f.Checks[0].Reader = ""
	if eval(f).Valid {
		t.Fatal("missing reader")
	}
	h := history()
	delete(h.SpreadBP, "A")
	_, r = Evaluate(Defaults("BTC"), Cursor{}, frame(start), h)
	if r.Reason != "check_history" {
		t.Fatal(r)
	}
}

func TestPrecision(t *testing.T) {
	f := frame(start)
	scale := new(Rat).SetInt(new(big.Int).Exp(big.NewInt(10), big.NewInt(18), nil))
	f.Feed.Index = mul(number(10000), scale)
	f.Venue.Index = f.Feed.Index
	f.Feed.Mark = f.Feed.Index
	f.Venue.Mark = sub(mul(number(10020), scale), number(1))
	f.Feed.Units.USDLPerQuote = div(number(1), scale)
	r := eval(f)
	if !r.Valid || !r.Warning {
		t.Fatal(r)
	}
	equal(t, r.DivergenceBP, "19999999999999999999/1000000000000000000")
}
