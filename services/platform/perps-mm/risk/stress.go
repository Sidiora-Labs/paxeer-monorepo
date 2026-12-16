package risk

import "slices"

type Wave struct {
	Notional, RawLoss, Loss, IM, StressedGross Amount
}

func (w Wave) Cents() Amount { return w.Loss.ceil(integer(10000000000000000)) }

// CapitalWave is the flat, one-sided sizing example. It deliberately excludes
// measured execution costs. Admission uses the actual order book instead.
func CapitalWave(c Config, capital Amount, overlap bool) Wave {
	var w Wave
	if !c.Valid() || capital.sign() <= 0 {
		return w
	}
	for _, tier := range c.Tier {
		b := c.Budget[tier]
		var n, largest int64
		for _, clip := range b.Clips {
			n += clip
			largest = max(largest, clip)
		}
		w.IM = w.IM.add(c.scaled(2*n, capital))
		if overlap {
			n += largest * int64(b.Overlap)
			w.IM = w.IM.add(c.scaled(largest*int64(b.Overlap), capital))
		}
		v := c.scaled(n, capital)
		w.Notional = w.Notional.add(v)
		w.RawLoss = w.RawLoss.add(v.bp(b.GapBP))
	}
	enlarged := w.Notional.add(w.RawLoss)
	w.StressedGross = enlarged.bp(10000 + c.Delay)
	w.Loss = w.RawLoss.add(enlarged.bp(c.Funding)).add(enlarged.add(w.Notional).bp(c.Friction)).bp(10000 + c.Delay)
	return w
}

type Shock struct {
	Loss, Equity, MM, IM, Remaining, Close, Carry Amount
	Names                                         map[int]Amount
	Solvent, Within                               bool
}
type Stress struct {
	Scenarios               map[string]Shock
	Worst, Severe, Ceilings Amount
	DistanceBP              int64
	Violations              []string
	Insolvent               bool
}

// Independent adverse signs dominate either common direction. Keep the
// enlarged notional even for longs, and charge turnover on BOTH sides.
func (c Config) shock(f Frame, p Portfolio, rates map[int]Amount, severe, ceilings bool) Shock {
	a := f.Account
	s := Shock{Names: map[int]Amount{}, Remaining: p.OrderIM, Within: true}
	for _, m := range f.Markets {
		x := p.Markets[m.ID]
		n := x.Shocked.Gross()
		if ceilings && n.sign() > 0 {
			n = hi(n, x.Cap)
		}
		if n.sign() == 0 {
			continue
		}
		gap := n.value(rates[m.ID])
		enlarged := n.add(gap)
		periods := int64(1)
		if severe || x.Trapped || x.Hold {
			periods = c.Hours
		}
		carry := enlarged.bp(c.Funding * periods).debit()
		closeCost := hi(enlarged.bp(c.Friction), fee(enlarged, m.ExitPPM)).add(enlarged.bp(m.BasisBP + m.LostRouteBP)).add(m.Gas).debit()
		entry := hi(x.Fees, x.Turnover.bp(c.Friction)).add(x.Slip)
		if severe {
			entry = entry.add(entry)
			gap = gap.add(gap)
		}
		loss := gap.add(carry).add(entry).add(closeCost)
		s.Names[m.ID] = loss
		s.Loss = s.Loss.add(loss)
		s.Close = s.Close.add(closeCost)
		s.Carry = s.Carry.add(carry)
		s.MM = s.MM.add(m.mm(enlarged))
		// Keep all reservations while testing the maximum surviving position.
		s.IM = s.IM.add(enlarged)
		if loss.add(m.loss()).cmp(p.C0.limit(c.Limits.MarketLoss.Hard)) > 0 || x.Hold && loss.cmp(m.Trial.Reserve) > 0 {
			s.Within = false
		}
	}
	for _, g := range p.Groups {
		var loss Amount
		for _, id := range g.IDs {
			m, _ := f.market(id)
			loss = loss.add(s.Names[id]).add(m.loss())
		}
		if loss.cmp(p.C0.limit(c.Limits.GroupLoss)) > 0 {
			s.Within = false
		}
	}
	if s.Loss.add(p.Daily).cmp(p.C0.limit(c.Limits.Daily.Hard)) > 0 {
		s.Within = false
	}
	s.Equity = p.E.sub(s.Loss).add(lo(a.ExitReserve, s.Close))
	if severe {
		s.Equity = s.Equity.sub(hi(zero, a.Collateral.bp(c.Impairment).sub(p.Haircut)))
	}
	free := s.Equity.sub(s.Remaining).sub(a.RecoveryIM)
	s.Solvent = free.cmp(s.MM.add(s.MM)) > 0 && free.cmp(s.IM) >= 0
	return s
}

func stress(c Config, f Frame, p Portfolio) Stress {
	r := Stress{Scenarios: map[string]Shock{}}
	test := func(name string, rates map[int]Amount, severe, ceilings bool) {
		s := c.shock(f, p, rates, severe, ceilings)
		r.Scenarios[name] = s
		if ceilings {
			r.Ceilings = s.Loss
			return
		}
		if severe {
			r.Severe = s.Loss
		} else {
			r.Worst = hi(r.Worst, s.Loss)
			if !s.Within {
				r.Violations = append(r.Violations, name)
			}
		}
		if !s.Solvent {
			r.Insolvent = true
		}
	}
	common, independent, tier, history, severe := map[int]Amount{}, map[int]Amount{}, map[int]Amount{}, map[int]Amount{}, map[int]Amount{}
	for _, m := range f.Markets {
		id := m.ID
		b := c.Budget[c.Tier[id]]
		common[id] = Units(1).bp(c.Common)
		independent[id] = Units(1).bp(c.Independent)
		history[id] = Units(1).bp(m.HistoryBP)
		tier[id] = Units(1).bp(b.GapBP)
		severe[id] = hi(tier[id], Units(1).bp(c.SevereMajor), history[id])
		if p.Markets[id].Hold || p.Markets[id].Trapped {
			tier[id] = Units(1).bp(c.Budget[Tail].GapBP)
			severe[id] = hi(severe[id], tier[id])
		}
		test("single/"+m.Wire.Symbol, map[int]Amount{id: Units(1).bp(c.Single)}, false, false)
	}
	for _, g := range p.Groups {
		factor := map[int]Amount{}
		for _, i := range g.IDs {
			factor[i] = hi(Units(1), g.Weights[i].abs()).bp(c.Factor).add(Units(1).bp(c.Residual))
			severe[i] = hi(severe[i], factor[i])
		}
		test("factor/"+g.Name, factor, false, false)
	}
	test("common", common, false, false)
	test("independent", independent, false, false)
	test("history", history, false, false)
	test("tier", tier, false, false)
	test("severe", severe, true, false)
	test("hard endpoints", tier, false, true)
	r.DistanceBP = distance(f, p)
	return r
}

// Compute a lower bound on liquidation distance. Independent adverse P&L
// and the larger MM at each node dominate either signed direction. Include
// every tier break before bisecting the first unsafe segment to one bp.
func distance(f Frame, p Portfolio) int64 {
	var breaks []int64
	multipliers := map[int]Amount{}
	for _, g := range p.Groups {
		for id, beta := range g.Weights {
			multipliers[id] = hi(multipliers[id], beta.abs())
		}
	}
	for _, m := range f.Markets {
		multipliers[m.ID] = hi(Units(1), multipliers[m.ID])
		n := p.Markets[m.ID].Shocked.Gross()
		if n.sign() == 0 {
			continue
		}
		for _, t := range m.Tiers {
			if t.Lower.cmp(n) <= 0 {
				continue
			}
			b := t.Lower.sub(n).mul(integer(10000)).mul(Units(1)).ceil(n.mul(multipliers[m.ID])).Raw()
			if b.IsInt64() {
				breaks = append(breaks, b.Int64())
			}
		}
	}
	unsafe := func(bp int64) bool {
		var need, closeCost Amount
		for _, m := range f.Markets {
			n := p.Markets[m.ID].Shocked.Gross()
			if n.sign() == 0 {
				continue
			}
			loss := n.value(multipliers[m.ID]).bp(bp)
			v := n.add(loss)
			need = need.add(loss).add(m.mm(v))
			closeCost = closeCost.add(fee(v, m.ExitPPM)).add(v.bp(m.BasisBP + m.LostRouteBP)).add(m.Gas)
		}
		return p.E.sub(p.Fees).sub(p.Slip).sub(hi(zero, closeCost.sub(f.Account.ExitReserve))).cmp(need) <= 0
	}
	if unsafe(0) {
		return 0
	}
	const far = int64(1 << 60)
	if p.Gross.sign() == 0 {
		return far
	}
	breaks = append(breaks, far)
	slices.Sort(breaks)
	var low int64
	for _, high := range breaks {
		if !unsafe(high) {
			low = high
			continue
		}
		for high-low > 1 {
			mid := low + (high-low)/2
			if unsafe(mid) {
				high = mid
			} else {
				low = mid
			}
		}
		return low
	}
	return far
}
