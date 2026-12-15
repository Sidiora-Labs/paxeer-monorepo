package risk

import (
	"slices"
	"strconv"
)

// Estimate consumes aligned healthy minute returns in parts per million,
// oldest first. A missing series or zero variance is unknown.
type Statistics struct {
	Covariance map[int]map[int]Amount // ppm squared times n(n-1), scaled by 1e18
}

func Estimate(c Config, returns map[int][]int64) Statistics {
	s := Statistics{map[int]map[int]Amount{}}
	if !c.Valid() {
		return s
	}
	n := integer(c.HistoryMinutes)
	sums := map[int]Amount{}
	for id, r := range returns {
		if id < 0 || id >= len(c.Tier) || len(r) != int(c.HistoryMinutes) {
			continue
		}
		var sum Amount
		for _, v := range r {
			sum = sum.add(integer(v))
		}
		sums[id] = sum
	}
	for i, a := range sums {
		s.Covariance[i] = map[int]Amount{}
		for j, b := range sums {
			var xy Amount
			for k, v := range returns[i] {
				xy = xy.add(integer(v).mul(integer(returns[j][k])))
			}
			s.Covariance[i][j] = xy.mul(n).sub(a.mul(b)).mul(Units(1))
		}
	}
	return s
}

type Group struct {
	Name                   string
	IDs                    []int
	FactorID               int
	Gross, Factor, Unknown Amount
	Equal, Beta            Interval
	Weights                map[int]Amount
	// Variance of confirmed marked inventory, USD squared at scale 1e18.
	Variance Amount
	Complete bool
}

func groups(c Config, f Frame, p Portfolio) []Group {
	var result []Group
	cov := f.History.Covariance
	add := func(name string, factor int, ids ...int) {
		g := Group{Name: name, FactorID: factor, Weights: map[int]Amount{}, Complete: true}
		var deepest Amount
		for _, id := range ids {
			if _, ok := p.Markets[id]; !ok {
				continue
			}
			g.IDs = append(g.IDs, id)
			m, _ := f.market(id)
			d := lo(m.Depth, m.HistoricalDepth)
			if factor < 0 && d.cmp(deepest) > 0 {
				deepest = d
				g.FactorID = id
			}
		}
		if len(g.IDs) == 0 {
			return
		}
		k := g.FactorID
		var reverse Amount
		for _, i := range g.IDs {
			x := p.Markets[i]
			g.Gross = g.Gross.add(x.Shocked.Gross())
			g.Equal = g.Equal.add(x.Shocked)
			v, ok := cov[i][k]
			if !ok || cov[k][k].sign() <= 0 || cov[i][i].sign() <= 0 {
				g.Unknown = g.Unknown.add(x.Shocked.Gross())
				g.Complete = false
			} else {
				w := v.abs().mul(Units(1)).ceil(cov[k][k])
				if v.sign() < 0 {
					w = w.neg()
				}
				g.Weights[i] = w
				g.Beta = g.Beta.add(x.Shocked.weight(w))
				reverse = reverse.add(x.Shocked.Gross().value(w.abs()))
			}
			for _, j := range g.IDs {
				y := p.Markets[j]
				v, ok := cov[i][j]
				if !ok {
					g.Complete = false
					continue
				}
				if i != j {
					v = v.bp(10000 - c.DiagonalBP)
				}
				g.Variance = g.Variance.add(x.Q.value(x.P).value(y.Q.value(y.P)).value(v))
			}
		}
		g.Variance = hi(zero, g.Variance.ceil(integer(1000000000000).mul(integer(c.HistoryMinutes*(c.HistoryMinutes-1)))))
		g.Factor = hi(g.Equal.Gross(), g.Beta.Gross().add(g.Unknown), reverse.add(g.Unknown))
		result = append(result, g)
	}
	add("crypto", 0, 0, 1, 2, 3, 4, 11, 12, 13, 14, 15, 16, 17)
	add("majors+alts", 0, 0, 1, 2, 3, 4, 13, 14, 17)
	add("tails+network", 0, 11, 12, 15, 16)
	add("equities", 9, 5, 6, 7, 9, 10)
	add("tech", 7, 5, 6, 7, 9, 10)
	add("gold", 8, 8)
	add("sessions", -1, 5, 6, 7, 8, 9, 10)
	var unknown, ids []int
	for i := range c.Tier {
		if _, ok := p.Markets[i]; !ok {
			continue
		}
		ids = append(ids, i)
		missing := cov[i][i].sign() <= 0
		for j := range p.Markets {
			if _, ok := cov[i][j]; !ok {
				missing = true
			}
		}
		if missing {
			unknown = append(unknown, i)
		}
	}
	add("unknown", -1, unknown...)
	seen := map[int]bool{}
	for _, i := range ids {
		if seen[i] {
			continue
		}
		component := []int{i}
		seen[i] = true
		for a := 0; a < len(component); a++ {
			u := component[a]
			for _, j := range ids {
				if seen[j] || cov[u][u].sign() <= 0 || cov[j][j].sign() <= 0 {
					continue
				}
				lhs := cov[u][j].mul(integer(10000))
				if lhs.mul(lhs).cmp(cov[u][u].mul(cov[j][j]).mul(integer(c.CorrelationBP*c.CorrelationBP))) >= 0 {
					component = append(component, j)
					seen[j] = true
				}
			}
		}
		slices.Sort(component)
		if len(component) > 1 {
			add("component-"+strconv.Itoa(i), -1, component...)
		}
	}
	return result
}
