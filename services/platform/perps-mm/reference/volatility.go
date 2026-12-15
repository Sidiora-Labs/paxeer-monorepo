package reference

import (
	"math"
	"slices"
)

type interval struct {
	start, end int64
	square     float64
}
type Window struct {
	Count              int
	Coverage, Variance float64
}
type Estimate struct {
	Short, Long               Window
	Fast, Slow                float64
	Floor, V, V0, Ratio, Jump float64
	Gap, Opening, Warm, Ready bool
	Return, Seconds           float64
}
type Series struct {
	lastMS, startMS, session int64
	last                     *Rat
	broken, seeded           bool
	returns                  []interval
	fast, slow               float64
	lastEstimate             Estimate
}

// Vw = sum(x^2)/sum(t), coverage = sum(t)/width. Never prorate a return.
func window(in []interval, now, width int64) Window {
	var w Window
	var elapsed int64
	for i := len(in) - 1; i >= 0 && in[i].start >= now-width; i-- {
		r := in[i]
		elapsed += r.end - r.start
		w.Variance += r.square
		w.Count++
	}
	if elapsed > 0 {
		w.Variance /= float64(elapsed) / 1000
	}
	w.Coverage = float64(elapsed) / float64(width)
	return w
}

// lambda = 2^(-t/half), Vnew = lambda Vold + (1-lambda) x^2/t.
func ew(old, x, t float64, halfMS int64) float64 {
	weight := math.Exp2(-1000 * t / float64(halfMS))
	return weight*old + (1-weight)*x*x/t
}

// GapMS = min(age trip, multiple * prior healthy median cadence).
func GapMS(c Config, cadence float64) float64 {
	return min(float64(c.AggregateAge.Trip), c.Multiple*cadence)
}

// logReturn = ln(Fnew/Fold). Subtract exactly before rounding small moves.
func logReturn(p, old *Rat) float64 {
	change := realValue(div(sub(p, old), old))
	if change <= -1 {
		return math.Log(realValue(div(p, old)))
	}
	return math.Log1p(change)
}

func (s Series) Interrupt() Series {
	s.broken = true
	s.returns = nil
	s.seeded = false
	s.fast, s.slow = 0, 0
	s.lastEstimate = Estimate{}
	return s
}

// Observe uses normalized prices and tick in identical units. session is the
// start of the current contiguous open interval. Repeated reads never decay.
func Observe(c Config, s Series, ms, session int64, p, tick *Rat, h History) (Series, Estimate) {
	if !c.Valid() || ms <= 0 || session <= 0 || session > ms || !positive(p) || !positive(tick) || ms < s.lastMS ||
		!finite(h.AggregateMS) || h.AggregateMS <= 0 {
		return s.Interrupt(), Estimate{Gap: true}
	}
	if ms == s.lastMS {
		if p.Cmp(s.last) != 0 || s.broken || s.session != session {
			return s.Interrupt(), Estimate{Gap: true}
		}
		e := s.lastEstimate
		e.scale(c, ms, p, tick, h)
		return s, e
	}
	e := Estimate{}
	if s.last != nil {
		dt := ms - s.lastMS
		e.Seconds = float64(dt) / 1000
		e.Return = logReturn(p, s.last)
		if !finite(e.Return) {
			return s.Interrupt(), Estimate{Gap: true}
		}
		e.Opening = session != s.session
		e.Gap = e.Opening || s.broken || float64(dt) > GapMS(c, h.AggregateMS)
		if e.Gap {
			s = s.Interrupt()
		} else {
			// Copy before append so independent branches can replay the same checkpoint.
			i := 0
			for i < len(s.returns) && s.returns[i].start < ms-c.LongMS {
				i++
			}
			s.returns = append(slices.Clip(s.returns[i:]), interval{s.lastMS, ms, e.Return * e.Return})
		}
	}
	if s.last == nil || e.Gap {
		s.startMS = ms
	}
	s.lastMS, s.last, s.session, s.broken = ms, p, session, false
	e.Short = window(s.returns, ms, c.ShortMS)
	e.Long = window(s.returns, ms, c.LongMS)
	covered := func(w Window) bool { return w.Count >= c.Updates && w.Coverage >= c.Coverage }
	e.Warm = ms-s.startMS >= c.LongMS && covered(e.Short) && covered(e.Long)
	if s.seeded {
		s.fast = ew(s.fast, e.Return, e.Seconds, c.FastMS)
		s.slow = ew(s.slow, e.Return, e.Seconds, c.SlowMS)
	} else if e.Warm {
		s.fast, s.slow, s.seeded = e.Long.Variance, e.Long.Variance, true
	}
	e.Fast, e.Slow = s.fast, s.slow
	e.scale(c, ms, p, tick, h)
	s.lastEstimate = e
	return s, e
}

func (e *Estimate) scale(c Config, ms int64, p, tick *Rat, h History) {
	e.Jump, e.Ratio, e.Ready = 0, 0, false
	// vf=max(tick/F,p25), v=sqrt(max(vf^2,Vshort,Vlong,Vfast,Vslow)).
	// v0=max(vf,median(v)), Rv=v/v0, J=abs(x)/(v0 sqrt(t)).
	e.Floor = max(realValue(div(tick, p)), h.Floor)
	e.V = math.Sqrt(max(e.Floor*e.Floor, e.Short.Variance, e.Long.Variance, e.Fast, e.Slow))
	e.V0 = max(e.Floor, h.Baseline)
	if h.current(c, ms) && finite(e.V) && e.V0 > 0 {
		if e.Seconds > 0 {
			e.Jump = math.Abs(e.Return) / (e.V0 * math.Sqrt(e.Seconds))
		}
		e.Ready = e.Warm
		if e.Ready {
			e.Ratio = e.V / e.V0
		}
	}
}
