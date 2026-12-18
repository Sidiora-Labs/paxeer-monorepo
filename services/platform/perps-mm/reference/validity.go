package reference

import (
	"maps"
	"math"
	"reflect"
	"slices"
)

type Clock struct {
	WallMS, ChainMS, UncertaintyMS int64
	Height                         uint64
	Hash                           string
}
type Aggregate struct {
	MS                 int64
	Sequence           uint64
	FeedSymbol, Reader string
	Sources            []string
	Index, Mark        *Rat
	Units              Conversion
	Fresh, Quorum      bool
	Required           int
	Hash               string
}
type Venue struct {
	Hash, Reader, Symbol string
	Enabled, Fresh       bool
	Index, Mark          *Rat
}
type Frame struct {
	Clock   Clock
	Feed    Aggregate
	Venue   Venue
	Session Session
	// Ordered snapshots, including enough history for as-of alignment per upstream.
	Checks []Book
}
type Cursor struct {
	Clock   Clock
	Feed    Aggregate
	Latest  map[string]Book
	Aligned map[string]Book
}
type Check struct {
	Aligned, Latest           Curve
	AlignedAgeMS, LatestAgeMS int64
	Shared                    bool
}
type Result struct {
	F, FeedMark, VenueMark, K, LatestK, DivergenceBP, SpreadRatio *Rat
	AggregateAgeMS, HeadAgeMS                                     int64
	Checks                                                        []Check
	New, Valid, Warning, Trip                                     bool
	Reason                                                        string
	Events                                                        []string
}

func (r *Result) event(code string, trip bool) {
	if !slices.Contains(r.Events, code) {
		r.Events = append(r.Events, code)
	}
	if r.Reason == "" || trip && !r.Trip {
		r.Reason = code
	}
	r.Trip = r.Trip || trip
	r.Warning = r.Warning || !trip
}
func (r *Result) guard(x *Rat, b Band, code string) {
	if x.Cmp(number(b.Trip)) >= 0 {
		r.event(code+"_trip", true)
	} else if x.Cmp(number(b.Warn)) >= 0 {
		r.event(code+"_warning", false)
	}
}

// Age = max(wall - source, chain - source) + uncertainty, saturating on overflow.
func age(c Clock, ms int64) int64 {
	delta := max(c.WallMS, c.ChainMS) - ms
	if delta > math.MaxInt64-c.UncertaintyMS {
		return math.MaxInt64
	}
	return delta + c.UncertaintyMS
}

// Evaluate never obtains a price, time or baseline from outside the arguments.
func Evaluate(c Config, prev Cursor, f Frame, h History) (Cursor, Result) {
	next, r := Classify(c, prev, f)
	if !h.current(c, f.Clock.WallMS) {
		r.event("history", true)
	} else {
		for _, pair := range r.Checks {
			for _, k := range []Curve{pair.Aligned, pair.Latest} {
				base := h.SpreadBP[k.Upstream]
				if !positive(base) || !(h.CadenceMS[k.Upstream] > 0 && finite(h.CadenceMS[k.Upstream])) {
					r.event("check_history", true)
					continue
				}
				ratio := div(k.SpreadBP, base)
				if r.SpreadRatio == nil || ratio.Cmp(r.SpreadRatio) > 0 {
					r.SpreadRatio = ratio
				}
			}
		}
		if r.SpreadRatio != nil {
			r.guard(r.SpreadRatio, c.Spread, "spread")
		}
	}
	r.Valid = !r.Trip
	return next, r
}

// Classify is the pre-quote data health pass. No fitted regime, spreads or
// quote status can be prerequisites for collecting the first history.
func Classify(c Config, prev Cursor, f Frame) (Cursor, Result) {
	r := Result{}
	fail := func(reason string) (Cursor, Result) { r.event(reason, true); return prev, r }
	if !c.Valid() {
		return fail("config")
	}
	t, a, v, s := f.Clock, f.Feed, f.Venue, f.Session
	p := prev.Clock
	if t.WallMS <= 0 || t.ChainMS <= 0 || t.Height == 0 || t.Hash == "" || t.UncertaintyMS < 0 || t.UncertaintyMS > c.ClockMS {
		return fail("clock")
	}
	if t.WallMS < p.WallMS || t.ChainMS < p.ChainMS || t.Height < p.Height || t.Height == p.Height && (t.Hash != p.Hash || t.ChainMS != p.ChainMS) {
		return fail("clock_regress")
	}
	if a.Hash != t.Hash || v.Hash != t.Hash {
		return fail("height")
	}
	if s.Symbol != c.Symbol || !s.Active() || s.StartMS <= 0 || s.StartMS > t.WallMS || s.EndMS <= t.WallMS || a.MS < s.StartMS || a.MS >= s.EndMS {
		return fail("session")
	}
	if a.FeedSymbol != "PERP_"+c.Symbol+"_USDC" || v.Symbol != c.Symbol || a.Reader == "" || v.Reader == "" {
		return fail("provenance")
	}
	if a.MS <= 0 || a.Sequence == 0 {
		return fail("timestamp")
	}
	if a.MS > t.WallMS || a.MS > t.ChainMS {
		return fail("future")
	}
	old := prev.Feed
	if a.MS < old.MS || a.Sequence < old.Sequence {
		return fail("regress")
	}
	old.Hash = a.Hash // a later read height does not refresh a source
	r.New = a.MS > old.MS
	if !r.New && !reflect.DeepEqual(a, old) || r.New && a.Sequence == old.Sequence {
		return fail("replay")
	}
	r.AggregateAgeMS = age(t, a.MS)
	r.HeadAgeMS = age(t, t.ChainMS)
	r.guard(number(r.AggregateAgeMS), c.AggregateAge, "aggregate_age")
	if !v.Enabled || !a.Fresh || !v.Fresh {
		r.event("disabled_or_stale", true)
	}
	sources := map[string]bool{}
	for _, id := range a.Sources {
		if id == "" {
			return fail("provenance")
		}
		sources[id] = true
	}
	if !a.Quorum || a.Required < 1 || len(sources) < max(c.MinSources, a.Required) {
		r.event("quorum", true)
	}
	factor := a.Units.factor()
	if factor == nil {
		return fail("conversion")
	}
	if !positive(a.Index) || !positive(a.Mark) || !positive(v.Mark) || !positive(v.Index) || a.Index.Cmp(v.Index) != 0 {
		return fail("price")
	}
	r.F = mul(a.Index, factor)
	r.VenueMark = mul(v.Mark, factor)
	r.FeedMark = mul(a.Mark, factor)
	r.DivergenceBP = number(0)
	test := func(price *Rat) {
		x := deviation(price, r.F)
		if x.Cmp(r.DivergenceBP) > 0 {
			r.DivergenceBP = x
		}
	}
	test(r.VenueMark)
	test(r.FeedMark)
	latest := map[string]Book{}
	aligned := map[string]Curve{}
	asof := map[string]Book{}
	curves := map[string]Curve{}
	for _, b := range f.Checks {
		if b.Symbol != c.Symbol || b.Reader == "" || b.Upstream == "" || b.Reader == a.Reader || b.Reader == v.Reader {
			return fail("provenance")
		}
		if b.MS <= 0 || b.MS > t.WallMS {
			return fail("check_time")
		}
		id := b.Upstream
		// A historical row can be older than the latest, but cannot
		// rewrite a snapshot already used at that source instant.
		for _, known := range []Book{prev.Latest[id], prev.Aligned[id]} {
			if known.MS == b.MS && !sameSnapshot(known, b) {
				return fail("check_replay")
			}
		}
		last, seen := latest[id]
		if seen && b.MS < last.MS {
			return fail("check_regress")
		}
		if seen && b.MS == last.MS {
			if !sameSnapshot(last, b) {
				return fail("duplicate_conflict")
			}
			continue
		}
		latest[id] = b
		curve, err := ReadBook(b)
		if err != "" {
			if err == "conversion" || err == "provenance" {
				return fail(err)
			}
			delete(curves, id)
			continue
		}
		curves[id] = curve
		if b.MS <= a.MS {
			aligned[id] = curve
			asof[id] = b
		}
	}
	next := Cursor{Clock: t, Feed: a, Latest: maps.Clone(prev.Latest), Aligned: maps.Clone(prev.Aligned)}
	if next.Latest == nil {
		next.Latest = map[string]Book{}
	}
	if next.Aligned == nil {
		next.Aligned = map[string]Book{}
	}
	var mids, now []*Rat
	for _, id := range slices.Sorted(maps.Keys(latest)) {
		b := latest[id]
		prior := prev.Latest[id]
		if b.MS < prior.MS {
			return fail("check_replay")
		}
		next.Latest[id] = b
		x, y := aligned[id], curves[id]
		if y.Mid == nil {
			return fail("invalid_book")
		}
		if x.Mid == nil || x.MS < s.StartMS || a.MS-x.MS > c.AlignMS {
			return fail("alignment")
		}
		if x.MS < prev.Aligned[id].MS || prior.MS <= a.MS && x.MS < prior.MS {
			return fail("check_replay")
		}
		next.Aligned[id] = asof[id]
		pair := Check{x, y, age(t, x.MS), age(t, y.MS), sources[id]}
		r.Checks = append(r.Checks, pair)
		r.guard(number(max(pair.AlignedAgeMS, pair.LatestAgeMS)), c.CheckAge, "check_age")
		test(x.Mid)
		test(y.Mid)
		mids = append(mids, x.Mid)
		now = append(now, y.Mid)
	}
	if len(mids) < c.MinChecks {
		return fail("check_quorum")
	}
	r.K = median(mids)
	r.LatestK = median(now)
	test(r.K)
	test(r.LatestK)
	r.guard(r.DivergenceBP, c.Basis, "basis")
	r.Valid = !r.Trip
	return next, r
}

func sameSnapshot(a, b Book) bool {
	a.Reader = b.Reader
	return reflect.DeepEqual(a, b)
}

// PilotAge accounts for whole-second block clocks and millisecond feeds.
// It is only a freshness gate for the single venue crypto pilot.
func PilotAge(clock Clock, stamp, bound int64) bool {
	return clock.ChainMS > 0 && stamp > 0 && clock.ChainMS <= clock.WallMS && stamp <= clock.WallMS && stamp-clock.ChainMS < 1000 && age(clock, stamp) <= bound && age(clock, clock.ChainMS) <= min(bound, 5000)
}
