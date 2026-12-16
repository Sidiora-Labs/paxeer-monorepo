package replay

import (
	"encoding/json"
	"fmt"
	"math/big"
	"slices"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/sim"
)

const quarter int64 = 900000

type Period struct{ Start, End int64 }
type Manifest struct {
	Name, Stage, CapBase, Clock, Confidence                       string
	Warmup, Train, Validation, Test                               Period
	Active, Closed                                                []Period
	Cohorts                                                       []string
	Seed                                                          int64
	BandBP                                                        int
	Targets                                                       [5]string
	PresencePct, BandPct, DepthTimePct, DepthSizePct, MinEpisodes int
	CancelBlocks, CancelMS                                        int64
	Predecessor                                                   string
}
type Frozen struct{ m Manifest }

func (f Frozen) Hash() string                 { return digest(f.m) }
func (f Frozen) MarshalJSON() ([]byte, error) { return json.Marshal(f.m) }
func (f Frozen) check(s sim.Scenario) error {
	if f.m.Name == "" || s.Blocks[0].TimeMS != f.m.Warmup.Start || s.Blocks[len(s.Blocks)-1].TimeMS != f.m.Test.End {
		return fmt.Errorf("period outside frozen plan")
	}
	return nil
}

// FixturePlan uses a short chronological split. It never earns the M9 gate.
func FixturePlan(name string, s sim.Scenario) Manifest {
	a := s.Blocks[0].TimeMS
	end := s.Blocks[len(s.Blocks)-1].TimeMS
	step := (end - a) / 10
	m := Manifest{Name: name, Stage: "destination", CapBase: "10000000000000000", Clock: "committed UTC ms", Confidence: "95% paired UTC day bootstrap, nearest rank", Seed: 125,
		Warmup: Period{a, a + step}, Train: Period{a + step, a + 5*step}, Validation: Period{a + 5*step, a + 7*step}, Test: Period{a + 7*step, end},
		Cohorts: []string{"BTC/buy/calm", "BTC/sell/calm", "BTC/buy/active", "BTC/sell/active"},
		BandBP:  25, PresencePct: 99, BandPct: 90, DepthTimePct: 80, DepthSizePct: 90, MinEpisodes: 200, CancelBlocks: 2, CancelMS: 1200}
	for i := range m.Targets {
		m.Targets[i] = times(big.NewInt(int64(i+1)*100), wad).String()
	}
	return m
}

// Freeze copies all caller-owned slices. Failed gates cannot be relaxed to
// promote a narrower sample or turn an intermediate trial into destination.
func Freeze(m Manifest) (Frozen, error) {
	fail := func() (Frozen, error) { return Frozen{}, fmt.Errorf("invalid manifest") }
	if m.Name == "" || m.Clock == "" || m.Confidence == "" || m.PresencePct < 99 || m.BandPct < 90 || m.DepthTimePct < 80 || m.DepthSizePct < 90 || m.MinEpisodes < 200 || m.CancelBlocks > 2 || m.CancelMS > 1200 || m.CancelMS <= 0 || m.CancelBlocks <= 0 || m.BandBP <= 0 {
		return fail()
	}
	if m.Stage != "destination" && m.Stage != "trial" && m.Stage != "hold" || m.Stage == "destination" && m.BandBP > 25 {
		return fail()
	}
	periods := []Period{m.Warmup, m.Train, m.Validation, m.Test}
	for i, p := range periods {
		if p.Start >= p.End || i > 0 && periods[i-1].End != p.Start {
			return fail()
		}
	}
	for _, p := range append(slices.Clone(m.Active), m.Closed...) {
		if p.Start >= p.End || p.Start < m.Warmup.Start || p.End > m.Test.End {
			return fail()
		}
	}
	for _, s := range []string{"BTC/buy/calm", "BTC/sell/calm", "BTC/buy/active", "BTC/sell/active"} {
		if !slices.Contains(m.Cohorts, s) {
			return fail()
		}
	}
	cap, ok := new(big.Int).SetString(m.CapBase, 10)
	if !ok || cap.Sign() <= 0 {
		return fail()
	}
	last := new(big.Int)
	for _, s := range m.Targets {
		v, ok := new(big.Int).SetString(s, 10)
		if !ok || v.Cmp(last) < 0 {
			return fail()
		}
		last = v
	}
	if last.Sign() == 0 {
		return fail()
	}
	m.Cohorts = slices.Clone(m.Cohorts)
	m.Active = slices.Clone(m.Active)
	m.Closed = slices.Clone(m.Closed)
	return Frozen{m}, nil
}

type Gate struct {
	Name     string
	Pass     bool
	Evidence string
}
type Window struct {
	Start                                                             int64
	Blocks, Both, EligibleMS, InBandMS, CalmMS, ScheduledMS, ServedMS int64
	DepthMS                                                           [5][2]int64
	CancelBlocks, CancelMS                                            []int64
	Gates                                                             []Gate
	Action                                                            string
	Clean                                                             bool
}

func inside(p Point, bp int) bool {
	bid, ask := sides(p)
	if !bid || !ask || n(p.Fair).Sign() <= 0 {
		return false
	}
	for _, s := range []string{p.Bid, p.Ask} {
		d := sub(n(s), n(p.Fair))
		if times(d.Abs(d), big.NewInt(10000)).Cmp(times(n(p.Fair), big.NewInt(int64(bp)))) > 0 {
			return false
		}
	}
	return true
}
func contains(ps []Period, t int64) bool {
	for _, p := range ps {
		if p.Start <= t && t < p.End {
			return true
		}
	}
	return false
}

func (w *Window) add(p Point, dt int64, block, calm bool, m Manifest) {
	bid, ask := sides(p)
	w.ScheduledMS += dt
	if bid && ask {
		w.ServedMS += dt
	}
	if p.Paused {
		return
	}
	if block {
		w.Blocks++
		if bid && ask {
			w.Both++
		}
		for _, d := range p.Cancels {
			w.CancelBlocks = append(w.CancelBlocks, int64(d.Blocks))
			w.CancelMS = append(w.CancelMS, d.MS)
		}
	}
	w.EligibleMS += dt
	if inside(p, m.BandBP) {
		w.InBandMS += dt
	}
	if !calm {
		return
	}
	w.CalmMS += dt
	if !p.Valid {
		return
	}
	for _, v := range p.Depth {
		if v.Reference != "fair" {
			continue
		}
		i := slices.Index([]int{10, 25, 50, 100, 200}, v.BPS)
		if i < 0 {
			continue
		}
		for side, s := range []string{v.HouseBid, v.HouseAsk} {
			if times(n(s), big.NewInt(100)).Cmp(times(n(m.Targets[i]), big.NewInt(int64(m.DepthSizePct)))) >= 0 {
				w.DepthMS[i][side] += dt
			}
		}
	}
}
func (w *Window) evaluate(m Manifest) {
	ratio := func(name string, num, den int64, pct int) {
		w.Gates = append(w.Gates, Gate{name, den > 0 && num*100 >= den*int64(pct), fmt.Sprintf("%d/%d need >=%d%%", num, den, pct)})
	}
	ratio("two sided blocks", w.Both, w.Blocks, m.PresencePct)
	ratio(fmt.Sprintf("both within %d bp ms", m.BandBP), w.InBandMS, w.EligibleMS, m.BandPct)
	for i, bp := range []int{10, 25, 50, 100, 200} {
		if n(m.Targets[i]).Sign() == 0 {
			continue
		}
		for j, side := range []string{"bid", "ask"} {
			ratio(fmt.Sprintf("%s %dbp >=%d%% of %s", side, bp, m.DepthSizePct, m.Targets[i]), w.DepthMS[i][j], w.CalmMS, m.DepthTimePct)
		}
	}
	for i, xs := range [][]int64{w.CancelBlocks, w.CancelMS} {
		g := Gate{Name: "p99 cancel " + []string{"blocks", "ms"}[i], Evidence: "no observed removals"}
		if p := rank(xs, 99); p != nil {
			limit := []int64{m.CancelBlocks, m.CancelMS}[i]
			g.Pass = *p <= limit
			g.Evidence = fmt.Sprintf("%d <= %d required, n=%d", *p, limit, len(xs))
		}
		w.Gates = append(w.Gates, g)
	}
}

// Windows splits intervals at regime, UTC and test boundaries. A missing
// in-session observation is represented by a Point with Valid=false.
func Windows(points []Point, plan Frozen) ([]Window, Window) {
	m := plan.m
	var total Window
	var ws []Window
	var cuts []int64
	for _, p := range append(slices.Clone(m.Active), m.Closed...) {
		cuts = append(cuts, p.Start, p.End)
	}
	slices.Sort(cuts)
	for i, p := range points {
		if i+1 >= len(points) {
			break
		}
		for t := max(p.MS, m.Test.Start); t < min(points[i+1].MS, m.Test.End); {
			start := t / quarter * quarter
			end := min(points[i+1].MS, m.Test.End, start+quarter)
			for _, c := range cuts {
				if t < c {
					end = min(end, c)
					break
				}
			}
			if !contains(m.Closed, t) {
				if len(ws) == 0 || ws[len(ws)-1].Start != start {
					ws = append(ws, Window{Start: start})
				}
				for _, w := range []*Window{&ws[len(ws)-1], &total} {
					w.add(p, end-t, t == p.MS, !contains(m.Active, t), m)
				}
			}
			t = end
		}
	}
	total.evaluate(m)
	streak := 0
	for i := range ws {
		w := &ws[i]
		w.evaluate(m)
		// Absence of samples blocks advancement. Only measured failures
		// count towards rollback. A verified closure suspends the streak.
		w.Clean = true
		fail := false
		for j, g := range w.Gates {
			if g.Pass {
				continue
			}
			w.Clean = false
			switch {
			case j == 0:
				fail = fail || w.Blocks > 0
			case j == 1:
				fail = fail || w.EligibleMS > 0
			case j >= len(w.Gates)-2:
				fail = fail || len(w.CancelBlocks) > 0
			default:
				fail = fail || w.CalmMS > 0
			}
		}
		if w.Start < m.Test.Start || w.Start+quarter > m.Test.End {
			w.Clean = false
			w.Action = "partial"
			continue
		}
		if fail {
			streak++
		} else if w.EligibleMS > 0 {
			streak = 0
		}
		if streak >= 2 {
			w.Action = "pull"
			if m.Predecessor != "" {
				w.Action = "rollback to " + m.Predecessor
			}
		}
	}
	return ws, total
}

// Partition purges labels crossing a period boundary, including holding time.
func (f Frozen) Partition(at, labelEnd int64) string {
	if labelEnd < at {
		return "purged"
	}
	for i, p := range []Period{f.m.Train, f.m.Validation, f.m.Test} {
		if p.Start <= at && labelEnd < p.End {
			return []string{"train", "validation", "test"}[i]
		}
	}
	return "purged"
}

func (o *Report) finish(plan Frozen, base *Report) {
	o.ManifestHash = plan.Hash()
	o.Metrics = Measure(o.Points, o.Fills, plan.m.CapBase)
	var total Window
	o.Windows, total = Windows(o.Points, plan)
	add := func(name string, pass bool, format string, args ...any) {
		o.Gates = append(o.Gates, Gate{name, pass, fmt.Sprintf(format, args...)})
	}
	if base == nil {
		base = o
	}
	add("unchanged journal", base.EqualBytes > 0, "%d canonical bytes, digest %s", base.EqualBytes, base.JournalDigest)
	add("checkpoints", len(o.Differences) == 0 && o.Pending == 0, "%d differences, %d pending", len(o.Differences), o.Pending)
	m := plan.m
	days := func(p Period) int64 { return (p.End - p.Start) / dayMS }
	add("chronology", days(m.Train) >= 30 && days(m.Validation) >= 7 && days(m.Test) >= 14, "%d/%d/%d whole days, need 30/7/14 plus warmup", days(m.Train), days(m.Validation), days(m.Test))
	o.Gates = append(o.Gates, total.Gates...)
	_, inc := Windows(base.Points, plan)
	add("scheduled coverage", total.ScheduledMS > 0 && total.ServedMS >= inc.ServedMS, "%d vs incumbent %d of %d ms", total.ServedMS, inc.ServedMS, total.ScheduledMS)
	clean := 0
	for _, w := range o.Windows {
		if w.Clean {
			clean++
		}
	}
	add("quality windows", clean > 0 && clean == len(o.Windows), "%d/%d complete with all samples and quality gates", clean, len(o.Windows))
	episodes := map[string]int{}
	seen := map[[2]uint64]bool{}
	for _, x := range o.Fills {
		k := [2]uint64{uint64(x.Height), x.Tx}
		if !x.Maker || seen[k] || plan.Partition(x.TimeMS, x.TimeMS) != "test" {
			continue
		}
		seen[k] = true
		side := "sell"
		if x.Buy {
			side = "buy"
		}
		regime := "calm"
		if contains(m.Active, x.TimeMS) {
			regime = "active"
		}
		episodes[side]++
		episodes["BTC/"+side+"/"+regime]++
	}
	for _, s := range []string{"buy", "sell"} {
		add(s+" independent episodes", episodes[s] >= m.MinEpisodes, "%d/%d holdout sweeps", episodes[s], m.MinEpisodes)
	}
	for _, c := range m.Cohorts {
		add(c+" prediction", false, "%d sweeps, no calibrated 95%% fill and 2s prediction intervals", episodes[c])
	}
	add("execution capacity", false, "%d lost cancels, no whole-book drain, sender or decision timing", o.LostCancels)
	add("safety and stresses", false, "risk proof, control injections and 1000 paths per family absent")
	add("economics", false, "%d unpriced calls, no independent days with stressed terminal exit and paired queue bounds", o.PnL.UnpricedCalls)
	add("dry", false, "no real heads or shadow evidence")
	add("minimum observation", false, "no timing, exit, safety or separate owner approval")
	add("scale", false, "stage %s, no approved clean observations", m.Stage)
	add("full approval", false, "requires destination evidence, all independent gates and review")
	add("major and later tiers", false, "no prior approved market or clean joint days")
}
