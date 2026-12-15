package replay

import (
	"fmt"
	"math/big"
	"slices"
	"sort"
)

type Markout struct {
	Missing, CrossDay          bool
	AgeMS                      int64
	GrossBP, DriftBP, NetFeeBP string
}
type Durations struct {
	ScheduledMS, EligibleMS, BothMS, EligibleBothMS, BidMS, AskMS, LongestGapMS, UnknownMS int64
	EligibleBlocks, BothBlocks                                                             int
}
type Distribution struct {
	Mean, P10, P50, P95 string
	KnownMS             int64
}
type Metrics struct {
	Durations
	WidthBP, PublicWidthBP    Distribution
	DepthUSD                  map[string]Distribution
	BuyEpisodes, SellEpisodes int
	FilledBase, FilledUSD     string
	HalfLifeMS                []int64
	Censored                  int
	MedianMS, P90MS           *int64
}
type sample struct {
	value  *big.Rat
	weight int64
}
type series []sample

func (s *series) add(x *big.Rat, w int64) {
	if w > 0 {
		*s = append(*s, sample{x, w})
	}
}
func (s series) summarize() Distribution {
	if len(s) == 0 {
		return Distribution{}
	}
	slices.SortFunc(s, func(a, b sample) int { return a.value.Cmp(b.value) })
	var total int64
	sum := new(big.Rat)
	for _, v := range s {
		total += v.weight
		sum.Add(sum, new(big.Rat).Mul(v.value, new(big.Rat).SetInt64(v.weight)))
	}
	rank := func(p int64) string {
		var w int64
		for _, v := range s {
			w += v.weight
			if w*100 >= p*total {
				return v.value.RatString()
			}
		}
		return ""
	}
	return Distribution{sum.Quo(sum, new(big.Rat).SetInt64(total)).RatString(), rank(10), rank(50), rank(95), total}
}

// Width is full spread in bp of the actual midpoint, retaining half ticks.
func width(bid, ask string) *big.Rat {
	a, b := n(ask), n(bid)
	return new(big.Rat).SetFrac(times(big.NewInt(20000), sub(a, b)), new(big.Int).Add(a, b))
}

const dayMS = 86400000

// No interpolation. A time horizon beyond the last observation is censored.
// Prices are post-EndBlock, so ordinary fills use the prior frame for F0.
func selection(x Fill, points []Point) map[string]Markout {
	out := map[string]Markout{}
	lookup := func(key string, i int, target int64) {
		if i >= len(points) || target > points[len(points)-1].MS {
			out[key] = Markout{Missing: true}
			return
		}
		for i >= 0 && !points[i].Valid {
			i--
		}
		if i < 0 {
			out[key] = Markout{Missing: true}
			return
		}
		p := points[i]
		delta := func(start string) *big.Int {
			d := sub(n(p.Fair), n(start))
			if !x.Buy {
				d.Neg(d)
			}
			return d
		}
		bp := func(z, den *big.Int) string {
			return new(big.Rat).SetFrac(times(z, big.NewInt(10000)), den).RatString()
		}
		gross := delta(x.Price)
		net := sub(times(gross, n(x.Base)), times(n(x.Fee), wad))
		out[key] = Markout{AgeMS: target - p.MS, CrossDay: target/dayMS != x.TimeMS/dayMS, GrossBP: bp(gross, n(x.Fair)), DriftBP: bp(delta(x.Fair), n(x.Fair)), NetFeeBP: bp(net, times(n(x.Base), n(x.Fair)))}
	}
	for _, h := range []int64{1, 5, 30} {
		i := sort.Search(len(points), func(i int) bool { return points[i].Height >= x.Height+h })
		var t int64
		if i < len(points) {
			t = points[i].MS
		}
		lookup(fmt.Sprintf("%db", h), i, t)
	}
	for _, h := range []int64{400, 1200, 2000, 5000, 30000, 60000, 300000} {
		target := x.TimeMS + h
		i := sort.Search(len(points), func(i int) bool { return points[i].MS > target }) - 1
		lookup(fmt.Sprintf("%dms", h), i, target)
	}
	return out
}
func rank(v []int64, p int) *int64 {
	if len(v) == 0 {
		return nil
	}
	xs := slices.Clone(v)
	slices.Sort(xs)
	x := xs[(len(xs)*p-1)/100]
	return &x
}

func sides(p Point) (bool, bool) {
	open := p.Valid && !p.Paused
	return open && p.Bid != "", open && p.Ask != ""
}

// Measure weights committed state on [t_i,t_{i+1}). A terminal snapshot
// counts as a block, never as invented seconds. Unknown state earns zero.
func Measure(points []Point, fills []Fill, capBase string) Metrics {
	var m Metrics
	var widths, public series
	depths := map[string]series{}
	var gap, start int64
	var excursion *big.Int
	above := false
	for i, p := range points {
		var dt int64
		if i+1 < len(points) {
			dt = points[i+1].MS - p.MS
		}
		m.ScheduledMS += dt
		if !p.Valid {
			m.UnknownMS += dt
		}
		bid, ask := sides(p)
		if bid {
			m.BidMS += dt
		}
		if ask {
			m.AskMS += dt
		}
		if !p.Paused {
			m.EligibleMS += dt
			m.EligibleBlocks++
			if bid && ask {
				m.EligibleBothMS += dt
				m.BothBlocks++
			}
		}
		if bid && ask {
			m.BothMS += dt
			gap = 0
			widths.add(width(p.Bid, p.Ask), dt)
		} else {
			gap += dt
			m.LongestGapMS = max(m.LongestGapMS, gap)
		}
		if p.Valid && !p.Paused && p.PublicBid != "" && p.PublicAsk != "" {
			public.add(width(p.PublicBid, p.PublicAsk), dt)
		}
		for _, v := range p.Depth {
			for j, pair := range [][2]string{{v.HouseBid, v.HouseAsk}, {v.OtherBid, v.OtherAsk}, {v.Bid, v.Ask}} {
				a, b := n(pair[0]), n(pair[1])
				if !p.Valid || p.Paused {
					a, b = new(big.Int), new(big.Int)
				}
				weak := a
				if b.Cmp(a) < 0 {
					weak = b
				}
				for k, z := range []*big.Int{a, b, weak} {
					key := fmt.Sprintf("%s/%s/%d/%s", v.Reference, []string{"house", "other", "all"}[j], v.BPS, []string{"bid", "ask", "weaker"}[k])
					s := depths[key]
					s.add(new(big.Rat).SetInt(z), dt)
					depths[key] = s
				}
			}
		}
		// Start on a strict up-crossing of 25% cap. Stop on half or a sign change.
		q := n(p.Position)
		abs := new(big.Int).Abs(q)
		now := times(abs, big.NewInt(4)).Cmp(n(capBase)) > 0
		crossed := excursion != nil && q.Sign() != excursion.Sign()
		if excursion != nil && (crossed || times(abs, big.NewInt(2)).Cmp(new(big.Int).Abs(excursion)) <= 0) {
			m.HalfLifeMS = append(m.HalfLifeMS, p.MS-start)
			excursion = nil
		}
		if excursion == nil && now && (!above || crossed) {
			excursion = q
			start = p.MS
		}
		above = now
	}
	if excursion != nil {
		m.Censored++
	}
	m.MedianMS = rank(m.HalfLifeMS, 50)
	m.P90MS = rank(m.HalfLifeMS, 90)
	m.WidthBP = widths.summarize()
	m.PublicWidthBP = public.summarize()
	m.DepthUSD = map[string]Distribution{}
	for key, s := range depths {
		m.DepthUSD[key] = s.summarize()
	}
	var base, dollars big.Int
	seen := map[[2]uint64]bool{}
	for i, x := range fills {
		fills[i].Markouts = selection(x, points)
		base.Add(&base, n(x.Base))
		dollars.Add(&dollars, usd(n(x.Base), n(x.Price)))
		k := [2]uint64{uint64(x.Height), x.Tx}
		if !seen[k] && x.Maker {
			seen[k] = true
			if x.Buy {
				m.BuyEpisodes++
			} else {
				m.SellEpisodes++
			}
		}
	}
	m.FilledBase = base.String()
	m.FilledUSD = dollars.String()
	return m
}
