package quote

import (
	"errors"
	"math"
	"math/rand"
	"slices"
	"sort"

	ref "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/reference"
)

const dayMS int64 = 86400000

// A series contains distinct operator aggregates in source order. Segment
// must change on session, integrity or coverage interruptions.
type Point struct {
	MS, AvailableMS, Segment, PlacementMS int64
	F                                     *Rat
	V                                     float64
	Regime                                ref.Regime
}
type Model struct {
	Market                  int
	State                   ref.Regime
	FrozenMS                int64
	Version                 string
	Slope, SE, Lower, Upper float64
	Draws                   int
}
type Forecast struct {
	Model                                      Model
	Series                                     []Point
	TurnoverBP                                 float64
	Evaluation                                 []float64
	NetUSD, OtherPreferredUSD                  *Int
	Started, Approved, StressPass, FundingPass bool
	Gate                                       *Validation
	// Worst possible signed base endpoints after this candidate, including pending.
	Endpoints func([]Order) (long, short *Int)
}
type Validation struct{ FailedVersion string }

func (g *Validation) Reset(version string, incrementalPassed, ownerApproved bool) bool {
	if version == "" || version == g.FailedVersion || !incrementalPassed || !ownerApproved {
		return false
	}
	g.FailedVersion = ""
	return true
}
func gap(c Config, cadence float64) int64 {
	return int64(math.Min(float64(c.Reference.AggregateAge.Trip), cadence*c.Reference.Multiple))
}
func seriesOK(s []Point) bool {
	for i, p := range s {
		if !positive(p.F) || p.MS <= 0 || p.AvailableMS < p.MS || i > 0 && s[i-1].MS >= p.MS {
			return false
		}
	}
	return len(s) > 0
}
func endpoint(s []Point, at, known, maxGap int64) int {
	i := sort.Search(len(s), func(i int) bool { return s[i].MS > at }) - 1
	if i < 0 || at-s[i].MS > maxGap || s[i].AvailableMS > known {
		return -1
	}
	return i
}
func change(s []Point, a, b, known, maxGap int64) (float64, bool) {
	i, j := endpoint(s, a, known, maxGap), endpoint(s, b, known, maxGap)
	if i < 0 || j <= i {
		return 0, false
	}
	for k := i + 1; k <= j; k++ {
		if s[k].Segment != s[i].Segment || s[k].MS-s[k-1].MS > maxGap || s[k].AvailableMS > known {
			return 0, false
		}
	}
	r, _ := div(s[j].F, s[i].F).Float64()
	y := math.Log(r)
	return y, finite(y)
}

// X = clamp(log(Fnow/Flag)/(v sqrt(lag)), +/-3).
func feature(s []Point, i int, known, maxGap int64) (float64, bool) {
	p := s[i]
	r, ok := change(s, p.MS-2000, p.MS, known, maxGap)
	if !ok || p.V <= 0 || !finite(p.V) {
		return 0, false
	}
	return min(3, max(-3, r/(p.V*math.Sqrt2))), true
}

type moments struct{ xy, xx float64 }

// Fit freezes b = sum(XY)/sum(X^2), Y = 10000 log(Fplace+2s/Fplace).
// The 30 training days precede seven held-out days. Resample whole UTC days.
func Fit(c Config, state ref.Regime, s []Point, freeze int64, version string, cadence float64) (Model, error) {
	bad := errors.New("incomplete or unidentified drift fit")
	if c.Validate() != nil || !c.Lean || state > ref.Active || freeze%dayMS != 0 || version == "" || !seriesOK(s) || !finite(cadence) || cadence <= 0 {
		return Model{}, bad
	}
	start := freeze - 37*dayMS
	var train [30]moments
	var eval [7]struct {
		x, y float64
		n    int
	}
	g := gap(c, cadence)
	for i, p := range s {
		if p.MS < start || p.MS >= freeze || p.Regime != state || p.PlacementMS < p.AvailableMS {
			continue
		}
		day := (p.MS - start) / dayMS
		end := start + (day+1)*dayMS
		if p.PlacementMS+2000 >= end {
			continue
		}
		// A stale last observation at the archive edge cannot establish
		// that the label matured within the same uninterrupted segment.
		last := sort.Search(len(s), func(k int) bool { return s[k].MS >= p.PlacementMS+2000 })
		if last == len(s) || s[last].Segment != p.Segment || s[last].AvailableMS >= end {
			continue
		}
		continuous := true
		for k := i + 1; k <= last; k++ {
			if s[k].MS-s[k-1].MS > g || s[k].Segment != p.Segment {
				continuous = false
				break
			}
		}
		if !continuous {
			continue
		}
		x, ok := feature(s, i, p.AvailableMS, g)
		if !ok {
			continue
		}
		y, ok := change(s, p.PlacementMS, p.PlacementMS+2000, end-1, g)
		j := endpoint(s, p.PlacementMS, end-1, g)
		if !ok || j < i || s[j].Segment != p.Segment {
			continue
		}
		y *= 10000
		if day < 30 {
			train[day].xy += x * y
			train[day].xx += x * x
		} else {
			e := &eval[day-30]
			e.x += x
			e.y += y
			e.n++
		}
	}
	var total moments
	for _, a := range train {
		if a.xx <= 0 {
			return Model{}, bad
		}
		total.xy += a.xy
		total.xx += a.xx
	}
	b := total.xy / total.xx
	if !finite(b) {
		return Model{}, bad
	}
	rng := rand.New(rand.NewSource(c.Seed))
	var mean, m2 float64
	for draw := 1; draw <= c.Draws; draw++ {
		var a moments
		for range train {
			r := train[rng.Intn(len(train))]
			a.xy += r.xy
			a.xx += r.xx
		}
		slope := a.xy / a.xx
		if !finite(slope) {
			return Model{}, bad
		}
		delta := slope - mean
		mean += delta / float64(draw)
		m2 += delta * (slope - mean)
	}
	var residuals []float64
	for _, d := range eval {
		if d.n == 0 {
			return Model{}, bad
		}
		residuals = append(residuals, (d.y-b*d.x)/float64(d.n))
	}
	slices.Sort(residuals)
	// Nearest ranks at 2.5% and 97.5% of seven are 1 and 7.
	return Model{c.Market, state, freeze, version, b, math.Sqrt(m2 / float64(c.Draws-1)), residuals[0], residuals[6], c.Draws}, nil
}

func (f *Forecast) validated(c Config) bool {
	m := f.Model
	if f.Gate == nil || f.Gate.FailedVersion != "" || m.Version == "" || len(f.Evaluation) != 7 || f.NetUSD == nil || !finite(m.Lower) || !finite(m.Upper) || m.Lower > m.Upper {
		return false
	}
	var avg float64
	for _, v := range f.Evaluation {
		if !finite(v) {
			return false
		}
		avg += v / 7
	}
	if avg < m.Lower || avg > m.Upper || f.NetUSD.Sign() <= 0 {
		f.Gate.FailedVersion = m.Version
		return false
	}
	return true
}

// mu=bX, e=leanError*sd(mu)+turnover, a=sign(mu)*min(cap*h,gain*max(0,|mu|-e)).
func (x *context) direction() int {
	f := x.Forecast
	if !x.Config.Lean || f == nil || !f.validated(x.Config) || !f.Started || !f.Approved || !f.StressPass || !f.FundingPass || x.Warning || x.Update || x.Funding || x.Reduce || x.HoldOnly || x.Regime > ref.Active || x.filled.Cmp(decimal(x.LeanRisk[0])) >= 0 {
		return 0
	}
	m := f.Model
	if m.Market != x.Market || m.State != x.Regime || m.Draws != x.Draws || m.FrozenMS != x.NowMS/dayMS*dayMS || !finite(m.Slope) || !finite(m.SE) || m.SE < 0 || !finite(f.TurnoverBP) || f.TurnoverBP < 0 || !seriesOK(f.Series) {
		return 0
	}
	s := f.Series
	g := gap(x.Config, x.Evidence.CadenceMS)
	i := endpoint(s, x.NowMS, x.NowMS, g)
	if i < 0 || s[i].F.Cmp(x.fair) != 0 || s[i].V != x.Output.Volatility.V {
		return 0
	}
	feat, ok := feature(s, i, x.NowMS, g)
	mu := m.Slope * feat
	err := x.LeanError*m.SE*math.Abs(feat) + f.TurnoverBP
	if !ok || !finite(mu) || !finite(err) || math.Abs(mu) <= err || mu*float64(x.Inventory.Sign()) < 0 {
		return 0
	}
	a := low(mul(decimal(x.LeanCap[x.Regime]), x.Half), mul(decimal(x.Gain), decimal(math.Abs(mu)-err)))
	if mu < 0 {
		a.Neg(a)
	}
	x.Plan.Lean = a
	return a.Sign()
}

func (x *context) directionSafe(neutral Plan) bool {
	f := x.Forecast
	if x.Plan.Lean.Sign() == 0 || f.Endpoints == nil || f.OtherPreferredUSD == nil || f.OtherPreferredUSD.Sign() < 0 || len(x.Orders) != len(neutral.Orders) {
		return false
	}
	preferred := Bid
	if x.Plan.Lean.Sign() < 0 {
		preferred = Ask
	}
	changed := false
	for i, o := range x.Orders {
		n := neutral.Orders[i]
		if n.Key != o.Key || o.Budget.Cmp(n.Budget) > 0 {
			return false
		}
		if o.Side == preferred && n.Wire.LimitPrice.Cmp(o.Wire.LimitPrice) != 0 {
			changed = true
		}
	}
	if !changed {
		return false
	}
	long, short := f.Endpoints(x.Orders)
	if long == nil || short == nil {
		return false
	}
	for _, q := range []*Int{long, short} {
		if abs(raw(q)).Cmp(mul(raw(x.UnitCap), decimal(x.LeanRisk[1]))) > 0 || mul(abs(raw(q)), x.valuation).Cmp(mul(raw(x.Heff), decimal(x.LeanRisk[1]))) > 0 {
			return false
		}
	}
	q := long
	if preferred == Ask {
		q = short
	}
	return add(raw(f.OtherPreferredUSD), mul(abs(raw(q)), x.valuation)).Cmp(mul(raw(x.Capital), decimal(x.LeanRisk[2]))) <= 0
}
