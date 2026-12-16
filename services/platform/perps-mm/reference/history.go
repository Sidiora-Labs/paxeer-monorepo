package reference

import (
	"math"
	"slices"
)

const DayMS int64 = 86400000

// History is frozen at UTC midnight from days ending strictly before it.
type History struct {
	Symbol                       string
	UTC                          int64
	AggregateMS, Floor, Baseline float64
	CadenceMS                    map[string]float64
	SpreadBP                     map[string]*Rat
	Complete                     bool
}

func (h History) current(c Config, ms int64) bool {
	return h.Complete && h.Symbol == c.Symbol && h.UTC == ms/DayMS*DayMS &&
		h.AggregateMS > 0 && finite(h.AggregateMS) && h.Floor >= 0 && finite(h.Floor) && h.Baseline > 0 && finite(h.Baseline)
}

type Sample struct {
	ShortSigma, RawV float64
}
type CheckSample struct {
	IntervalMS int64
	SpreadBP   *Rat
}

// Day records complete archival coverage (including explicit outages).
// Closed is a verified full-day closure. Samples are derived before quoting.
type Day struct {
	Symbol             string
	UTC                int64
	Complete, Closed   bool
	Samples            []Sample
	AggregateIntervals []int64
	Checks             map[string][]CheckSample
}

// SampleOf records sqrt(short Vw) and v excluding the historical floor.
// max(raw v, daily floor) reconstructs v without recursive fitting.
func SampleOf(e Estimate, tick, p *Rat) Sample {
	floor := realValue(div(tick, p))
	return Sample{math.Sqrt(e.Short.Variance), math.Sqrt(max(floor*floor, e.Short.Variance, e.Long.Variance, e.Fast, e.Slow))}
}

func middle(data []float64) float64 {
	slices.Sort(data)
	return (data[(len(data)-1)/2] + data[len(data)/2]) / 2
}

// Medians uses raw healthy deltas and full spreads from the prior seven days.
// It can run before the first long window. No future cadence fills a gap.
func Medians(c Config, utc int64, days []Day) (History, bool) {
	h := History{Symbol: c.Symbol, UTC: utc, CadenceMS: map[string]float64{}, SpreadBP: map[string]*Rat{}}
	if !c.Valid() || utc%DayMS != 0 || len(days) != c.BaselineDays {
		return History{}, false
	}
	var agg []float64
	intervals := map[string][]float64{}
	spreads := map[string][]*Rat{}
	for i, d := range days {
		if !d.Complete || d.Symbol != c.Symbol || d.UTC != utc-int64(len(days)-i)*DayMS {
			return History{}, false
		}
		if d.Closed {
			if !sessionSymbol(c.Symbol) || len(d.Samples)+len(d.AggregateIntervals)+len(d.Checks) != 0 {
				return History{}, false
			}
			continue
		}
		if len(d.AggregateIntervals) == 0 || len(d.Checks) < c.MinChecks {
			return History{}, false
		}
		for _, v := range d.AggregateIntervals {
			if v <= 0 || v > c.AggregateAge.Trip {
				return History{}, false
			}
			agg = append(agg, float64(v))
		}
		for id, items := range d.Checks {
			if id == "" || len(items) == 0 {
				return History{}, false
			}
			for _, item := range items {
				if item.IntervalMS <= 0 || item.IntervalMS > c.CheckAge.Trip || item.SpreadBP == nil || item.SpreadBP.Sign() < 0 {
					return History{}, false
				}
				intervals[id] = append(intervals[id], float64(item.IntervalMS))
				spreads[id] = append(spreads[id], item.SpreadBP)
			}
		}
	}
	if len(agg) == 0 {
		return History{}, false
	}
	h.AggregateMS = middle(agg)
	for id, v := range intervals {
		h.CadenceMS[id] = middle(v)
		h.SpreadBP[id] = median(spreads[id])
		if !positive(h.SpreadBP[id]) {
			return History{}, false
		}
	}
	return h, true
}

// Freeze requires 30 prior days for each of seven baseline days. Each
// baseline observation uses that day's own nearest-rank floor, never today's.
func Freeze(c Config, utc int64, days []Day) (History, bool) {
	n := c.FloorDays + c.BaselineDays
	if !c.Valid() || len(days) != n {
		return History{}, false
	}
	h, ok := Medians(c, utc, days[c.FloorDays:])
	if !ok {
		return History{}, false
	}
	for i, d := range days {
		if !d.Complete || d.Symbol != c.Symbol || d.UTC != utc-int64(n-i)*DayMS {
			return History{}, false
		}
		if d.Closed {
			if !sessionSymbol(c.Symbol) || len(d.Samples) != 0 {
				return History{}, false
			}
		} else if len(d.Samples) == 0 {
			return History{}, false
		}
		for _, p := range d.Samples {
			if !finite(p.ShortSigma) || p.ShortSigma < 0 || !finite(p.RawV) || p.RawV <= 0 || p.RawV < p.ShortSigma {
				return History{}, false
			}
		}
	}
	var baseline []float64
	for i := c.FloorDays; i <= n; i++ {
		var short []float64
		for _, d := range days[i-c.FloorDays : i] {
			for _, p := range d.Samples {
				short = append(short, p.ShortSigma)
			}
		}
		if len(short) == 0 {
			return History{}, false
		}
		slices.Sort(short)
		h.Floor = short[(len(short)*c.Percentile-1)/100]
		if i < n {
			for _, p := range days[i].Samples {
				baseline = append(baseline, max(h.Floor, p.RawV))
			}
		}
	}
	if len(baseline) == 0 {
		return History{}, false
	}
	h.Baseline = middle(baseline)
	h.Complete = true
	return h, true
}

// ArchiveState crosses UTC boundaries, but never carries deltas through a bad frame.
type ArchiveState struct {
	Cursor     Cursor
	Series     Series
	continuous bool
}

// Capture consumes a complete UTC day of observations in decision order.
// Supply nil cadence during the seven-day raw prefix. Day.Complete is left
// false until the recorder attests capture completeness independently.
func Capture(c Config, utc int64, s ArchiveState, tick *Rat, cadence *History, frames []Frame) (ArchiveState, Day) {
	d := Day{UTC: utc, Symbol: c.Symbol, Checks: map[string][]CheckSample{}}
	for _, f := range frames {
		prev := s.Cursor
		next, r := Classify(c, prev, f)
		s.Cursor = next
		if !r.Valid || r.Warning || f.Clock.WallMS/DayMS*DayMS != utc || !positive(tick) {
			s.Series = s.Series.Interrupt()
			s.continuous = false
			continue
		}
		if s.continuous && prev.Feed.MS >= f.Session.StartMS {
			dt := f.Feed.MS - prev.Feed.MS
			if dt > 0 && dt <= c.AggregateAge.Trip {
				d.AggregateIntervals = append(d.AggregateIntervals, dt)
			}
			for _, pair := range r.Checks {
				b := pair.Latest
				last := prev.Latest[b.Upstream]
				delta := b.MS - last.MS
				if last.MS >= f.Session.StartMS && delta > 0 && delta <= c.CheckAge.Trip {
					d.Checks[b.Upstream] = append(d.Checks[b.Upstream], CheckSample{delta, b.SpreadBP})
				}
			}
		}
		s.continuous = true
		if cadence == nil || cadence.UTC != utc || cadence.Symbol != c.Symbol || !r.New {
			continue
		}
		var e Estimate
		s.Series, e = Observe(c, s.Series, f.Feed.MS, f.Session.StartMS, r.F, tick, *cadence)
		if e.Warm {
			d.Samples = append(d.Samples, SampleOf(e, tick, r.F))
		}
	}
	return s, d
}
