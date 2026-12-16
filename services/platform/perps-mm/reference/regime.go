package reference

import (
	"math"
	"strconv"
)

type Regime uint8

const (
	Calm Regime = iota
	Active
	Stress
	Disorder
)

type Latch struct {
	State           Regime
	SinceMS, LastMS int64
}
type Signal struct {
	MS                              int64
	Ratio, Jump                     float64
	Fresh, Reconciled, Warning, Gap bool
	// External floor includes economic width and other controls.
	Floor Regime
}
type Transition struct {
	From, To, Demand Regime
	Cause            string
}

// Demand is independent of the latch. Entry is inclusive on either metric.
func Demand(c Config, x Signal) (Regime, string) {
	if !c.Valid() || x.Floor > Disorder || !finite(x.Ratio) || !finite(x.Jump) || x.Ratio < 0 || x.Jump < 0 {
		return Disorder, "invalid"
	}
	state, cause := x.Floor, "control"
	if x.Warning && state < Stress {
		state, cause = Stress, "warning"
	}
	for i := 2; i >= 0; i-- {
		level := Regime(i + 1)
		if level <= state {
			break
		}
		if x.Ratio >= c.Ratio[i] {
			return level, "ratio"
		}
		if x.Jump >= c.Jump[i] {
			return level, "jump"
		}
	}
	if state == Calm {
		return Calm, "calm"
	}
	return state, cause
}

// Compare against the configured decimal product near a rounding boundary.
// For example, the binary product of 0.8 and 1.5 is slightly above 1.2.
func belowRelease(x, fraction, threshold float64) bool {
	limit := fraction * threshold
	if x < math.Nextafter(limit, 0) || x > math.Nextafter(limit, math.Inf(1)) {
		return x < limit
	}
	decimal := func(v float64) *Rat {
		r, _ := new(Rat).SetString(strconv.FormatFloat(v, 'g', -1, 64))
		return r
	}
	return decimal(x).Cmp(mul(decimal(fraction), decimal(threshold))) < 0
}

// Advance releases only after both metrics are strictly below this row's
// threshold * release for a continuous interval, starting over on each step.
func Advance(c Config, l Latch, x Signal) (Latch, Transition) {
	d, why := Demand(c, x)
	tr := Transition{l.State, l.State, d, "hold"}
	if x.MS <= 0 || x.MS < l.LastMS || x.MS-l.LastMS > c.AggregateAge.Trip {
		l.SinceMS = 0
	}
	continuous := x.MS >= l.LastMS && x.MS > 0
	l.LastMS = max(l.LastMS, x.MS)
	switch {
	case d > l.State:
		l.State = d
		tr.Cause = why
		l.SinceMS = 0
	case !continuous || !x.Fresh || !x.Reconciled || x.Warning || x.Gap:
		l.SinceMS = 0
		tr.Cause = "interrupted"
	case l.State <= d || l.State > Disorder:
		l.SinceMS = 0
	default:
		i := l.State - 1
		if !belowRelease(x.Ratio, c.Release, c.Ratio[i]) || !belowRelease(x.Jump, c.Release, c.Jump[i]) {
			l.SinceMS = 0
		} else if l.SinceMS == 0 {
			l.SinceMS = x.MS
		} else if x.MS-l.SinceMS >= c.DwellMS[i] {
			l.State--
			l.SinceMS = 0
			tr.Cause = "dwell"
		}
	}
	tr.To = l.State
	return l, tr
}

type State struct {
	Cursor         Cursor
	Series         Series
	Latch          Latch
	HealthySinceMS int64
}
type Controls struct {
	Reconciled, Cleared bool
	Warning, Trip       bool
	Floor               Regime
}
type Output struct {
	Reference                                Result
	Volatility                               Estimate
	Transition                               Transition
	Pull, WithdrawIncreasing, BlockAdditions bool
}

// Step is an offline control reducer. No return value grants order permission.
func Step(c Config, prev State, f Frame, tick *Rat, h History, controls Controls) (State, Output) {
	s := prev
	var out Output
	s.Cursor, out.Reference = Evaluate(c, prev.Cursor, f, h)
	r := out.Reference
	if r.Valid {
		s.Series, out.Volatility = Observe(c, s.Series, f.Feed.MS, f.Session.StartMS, r.F, tick, h)
	} else {
		s.Series = s.Series.Interrupt()
	}
	e := out.Volatility
	warning := r.Warning || controls.Warning
	trip := r.Trip || controls.Trip || f.Session.Pull
	healthy := r.Valid && e.Ready && !trip && !warning && controls.Reconciled && controls.Cleared
	ms := f.Clock.WallMS
	s.Latch, out.Transition = Advance(c, s.Latch, Signal{MS: ms, Ratio: e.Ratio, Jump: e.Jump, Fresh: healthy, Reconciled: controls.Reconciled, Warning: warning, Gap: e.Gap, Floor: controls.Floor})
	out.Pull = trip || !e.Ready || s.Latch.State >= Disorder
	if !r.Valid || warning || trip || e.Gap || !controls.Reconciled || !controls.Cleared || s.Latch.State >= Disorder {
		s.HealthySinceMS = 0
	} else if s.HealthySinceMS == 0 || ms-prev.Cursor.Clock.WallMS > c.AggregateAge.Trip {
		s.HealthySinceMS = ms
	}
	out.WithdrawIncreasing = out.Pull || warning
	out.BlockAdditions = out.WithdrawIncreasing || !healthy || !f.Session.MayAdd() || s.HealthySinceMS == 0 || ms-s.HealthySinceMS < c.ResumeMS
	return s, out
}
