package risk

import "slices"

type Action uint8

const (
	Normal Action = iota
	Widen
	Shrink
	OneSide
	ReduceOnly
	Pull
	Stop
)

type Rule struct {
	Reason              string
	Action              Action
	BlockBuy, BlockSell bool
}
type Control struct {
	Action                                                                           Action
	BlockBuy, BlockSell, HalfBuy, HalfSell, Widen, NoLean, StressWidth, Freeze, Page bool
	Rules                                                                            []Rule
}

func (d *Control) impose(r Rule) {
	d.Rules = append(d.Rules, r)
	d.Action = max(d.Action, r.Action)
	d.BlockBuy = d.BlockBuy || r.BlockBuy
	d.BlockSell = d.BlockSell || r.BlockSell
	if d.BlockBuy && d.BlockSell {
		d.Action = max(d.Action, Pull)
	}
	if r.Action == Shrink {
		d.HalfBuy = true
		d.HalfSell = true
	}
	if r.Action == Widen {
		d.Widen = true
	}
	if r.Action >= Widen {
		d.NoLean = true
	}
	if r.Action == Stop {
		d.Page = true
	}
}
func (d *Control) add(a Action, why string)      { d.impose(Rule{Action: a, Reason: why}) }
func (d *Control) suppress(buy bool, why string) { d.impose(Rule{why, OneSide, buy, !buy}) }
func (d Control) blocked(buy bool) bool          { return buy && d.BlockBuy || !buy && d.BlockSell }
func (x Exposure) used(rate int64) bool {
	return x.Q.sign() != 0 && (x.Cap.sign() == 0 || x.Units.sign() == 0 || reaches(x.Q.abs(), x.Units, rate) || reaches(x.Q.abs().value(x.P), x.Cap, rate))
}
func (x Exposure) atCap() bool {
	return x.Base.Gross().cmp(x.Units) >= 0 || x.Shocked.Gross().cmp(x.Cap) >= 0
}
func (x Exposure) incompatible() bool {
	return x.Q.sign() >= 0 && x.Buy.sign() > 0 || x.Q.sign() <= 0 && x.Sell.sign() > 0 || hi(x.Buy, x.Sell).cmp(x.Q.abs()) > 0
}
func (x Exposure) remaining() Amount {
	if x.Q.sign() > 0 {
		return hi(zero, x.Q.sub(x.Sell))
	}
	return hi(zero, x.Q.neg().sub(x.Buy))
}

func accountRules(c Config, f Frame, p Portfolio) Control {
	a, l := f.Account, c.Limits
	var d Control
	if a.MaxOrders <= 0 || !a.Distinct || !a.Reconciled || !a.Durable || !a.Writer || !a.Clocks || a.AgeBlocks > c.AckBlocks || a.CancelFailure || a.Forced {
		d.add(Stop, "account integrity")
	}
	if p.E.sign() <= 0 || p.C.sign() <= 0 || a.Original.sign() <= 0 {
		d.add(Stop, "capital")
	}
	if a.Paused {
		d.add(Pull, "pause")
	}
	if !f.Approved || !a.WithdrawalSafe {
		d.add(ReduceOnly, "opening permission")
	}
	if p.Ordinary > min(c.Ordinary, a.MaxOrders-c.Spare-c.Exits) || p.Exits > c.Exits || p.Exits+p.Ordinary > a.MaxOrders {
		d.add(ReduceOnly, "slots")
	}
	r := ReliabilityTrip(c, f)
	d.Freeze = r.Freeze
	if r.Freeze {
		d.add(Normal, "acknowledgement freeze")
	}
	if r.Stop {
		d.add(Stop, "reliability")
	}
	for _, v := range []struct {
		name         string
		metric, base Amount
		band         Band
	}{
		{"daily loss", p.Daily, p.C0, l.Daily}, {"peak loss", p.Peak, p.C0, l.Total}, {"inception loss", p.Inception, a.Original, l.Total}, {"MM", p.MM, p.E, l.MM}, {"collateral", integer(a.DiscountBP), integer(10000), l.Discount},
	} {
		if reaches(v.metric, v.base, v.band.Hard) {
			d.add(Stop, v.name)
		} else if reaches(v.metric, v.base, v.band.Warn) {
			d.add(ReduceOnly, v.name)
		}
	}
	if reaches(p.Gross, p.C, l.Gross.Hard) {
		d.add(ReduceOnly, "gross")
	} else if reaches(p.Gross, p.C, l.Gross.Warn) {
		d.add(Shrink, "gross")
	}
	if reaches(p.Net.Gross(), p.C, l.Net.Hard) {
		d.add(ReduceOnly, "net")
	} else if reaches(p.Net.Gross(), p.C, l.Net.Warn) {
		if reaches(p.Net.High, p.C, l.Net.Warn) {
			d.suppress(true, "net long")
		}
		if reaches(p.Net.Low.neg(), p.C, l.Net.Warn) {
			d.suppress(false, "net short")
		}
	}
	switch {
	case reaches(p.IM, p.E, l.IM[2]):
		d.add(Stop, "IM")
	case reaches(p.IM, p.E, l.IM[1]):
		d.add(ReduceOnly, "IM")
	case reaches(p.IM, p.E, l.IM[0]):
		d.add(Shrink, "IM")
	}
	if p.Stress.DistanceBP <= l.Distance.Hard || p.Stress.Insolvent {
		d.add(Stop, "survival")
	} else if p.Stress.DistanceBP <= l.Distance.Warn {
		d.add(ReduceOnly, "distance")
	}
	if len(p.Stress.Violations) > 0 {
		d.add(ReduceOnly, "stress budget")
	}
	for _, m := range f.Markets {
		if p.Markets[m.ID].Trapped && (!m.NextCovered || m.AgeMS/m.Horizon() >= 2) {
			d.add(ReduceOnly, "stranded reserve")
		}
	}
	return d
}
func (m Market) Horizon() int64 { return max(1, m.HorizonMS) }

func Controls(c Config, f Frame, p Portfolio) map[int]Control {
	out := map[int]Control{}
	all := accountRules(c, f, p)
	for _, m := range f.Markets {
		x, l := p.Markets[m.ID], c.Limits
		b := c.Budget[c.Tier[m.ID]]
		d := all
		d.Rules = slices.Clone(all.Rules)
		for _, g := range p.Groups {
			if !slices.Contains(g.IDs, m.ID) {
				continue
			}
			if reaches(g.Gross, p.C, l.GroupGross.Hard) || reaches(g.Factor, p.C, l.GroupFactor.Hard) {
				d.add(ReduceOnly, g.Name+" hard")
			} else if reaches(g.Gross, p.C, l.GroupGross.Warn) || reaches(g.Factor, p.C, l.GroupFactor.Warn) {
				d.add(ReduceOnly, g.Name+" contributors")
			}
			for _, id := range g.IDs {
				other, _ := f.market(id)
				if other.Incident {
					d.add(Pull, g.Name+" incident")
				}
				if p.Markets[id].Trapped {
					d.add(ReduceOnly, g.Name+" trapped")
				}
			}
		}
		if !m.open() || lo(m.F, m.Aligned, m.Latest).sign() <= 0 {
			d.add(Pull, "invalid reference or session")
		} else if !m.Session.MayAdd() {
			d.add(ReduceOnly, "closing")
		}
		if !m.Evidence || !m.goodOI() || m.HorizonMS < c.MinHorizonMS || x.TierInvalid {
			d.add(Pull, "missing evidence")
		}
		if x.Cap.sign() <= 0 || x.Units.sign() <= 0 {
			d.add(Pull, "zero capacity")
		} else if x.atCap() {
			d.add(ReduceOnly, "reservation ceiling")
		}
		if x.incompatible() && len(x.Orders) > x.Slots {
			d.add(Pull, "unsafe reductions")
		}
		if x.Slots-x.Overlaps > b.Slots || x.Overlaps > b.Overlap || x.OrderIM.cmp(c.scaled(b.OrderIM, p.C)) > 0 {
			d.add(ReduceOnly, "order budget")
		}
		if reaches(x.OI, x.OIcap, l.OI.Hard) {
			d.add(ReduceOnly, "OI ceiling")
		} else if reaches(x.OI, x.OIcap, l.OI.Warn) || reaches(x.OI.sub(m.FiveMinuteOI), x.OIcap, l.OIGrowth) {
			d.add(ReduceOnly, "OI review")
		}
		if x.used(l.Inventory[0]) {
			d.add(Widen, "filled")
			d.HalfBuy = d.HalfBuy || x.Q.sign() > 0
			d.HalfSell = d.HalfSell || x.Q.sign() < 0
		}
		if x.used(l.Inventory[1]) || x.Q.sign() != 0 && m.AgeMS >= m.HorizonMS {
			d.suppress(x.Q.sign() > 0, "inventory")
		}
		if x.used(l.Inventory[2]) || x.Q.sign() != 0 && m.AgeMS/m.Horizon() >= 2 {
			d.add(ReduceOnly, "urgent exit")
		}
		if reaches(m.loss(), p.C0, l.MarketLoss.Hard) {
			d.add(Stop, "market loss")
		} else if reaches(m.loss(), p.C0, l.MarketLoss.Warn) {
			d.StressWidth = true
			if x.Q.sign() == 0 {
				d.add(Pull, "flat loss")
			} else {
				d.suppress(x.Q.sign() > 0, "market loss")
			}
		}
		t := EventTrip(c, f, m.ID, x)
		if t.Invalid {
			d.add(Stop, "ambiguous event")
		}
		if t.Pull && x.Units.sign() > 0 && x.Cap.sign() > 0 {
			d.add(Pull, "sweep")
		} else if !t.Pull {
			if t.Buy {
				d.suppress(true, "bid sweep")
			}
			if t.Sell {
				d.suppress(false, "ask sweep")
			}
		}
		for _, lock := range f.Locks {
			if lock.Market == m.ID || lock.Market < 0 {
				d.impose(lock.Rule)
				if lock.Rule.Action == Widen && lock.Rule.Reason == "filled" {
					d.HalfBuy = d.HalfBuy || x.Q.sign() > 0
					d.HalfSell = d.HalfSell || x.Q.sign() < 0
				}
				if lock.Rule.Action == OneSide && lock.Rule.Reason == "market loss" {
					d.StressWidth = true
				}
			}
		}
		if x.Trapped {
			d.Page = true
		}
		if m.Trial.ID != "" && (!x.Hold || d.Action != Normal || d.Freeze || !trialBook(m, x)) {
			d.add(Pull, "trial ended")
		}
		if d.Action >= OneSide && x.incompatible() && (d.Action >= ReduceOnly || d.StressWidth || x.used(l.Inventory[1]) || m.AgeMS >= m.HorizonMS) {
			d.add(Pull, "reconcile survivors")
		}
		out[m.ID] = d
	}
	return out
}

// Audit outstanding trial legs too, including inherited or pending orders.
func trialBook(m Market, x Exposure) bool {
	_, lot := m.grid()
	seen := map[bool]bool{}
	for _, o := range x.Orders {
		minimum := m.MinUSD.mul(Units(1)).ceil(o.Limit.mul(lot)).mul(lot)
		if seen[o.Buy] || o.Replaces != "" || o.TrialID != m.Trial.ID || o.Trigger || o.Reduce || o.Base.cmp(minimum) != 0 {
			return false
		}
		seen[o.Buy] = true
	}
	return true
}
