package risk

type Exit struct {
	Buy, IOC, ReduceOnly, CancelFirst, Dust, Page, ReviewDue, Reserve, Supervised bool
	Base, Limit                                                                   Amount
	Reason                                                                        string
}

// PlanExit gives a maximum instruction, never permission to send it.
// A passive price may be moved further out by the strategy.
func PlanExit(c Config, f Frame, m Market, x Exposure, d Control) Exit {
	e := Exit{Buy: x.Q.sign() < 0, ReduceOnly: true, Reserve: x.Trapped, Page: x.Trapped, Supervised: d.Action == Stop}
	if x.Trapped {
		e.ReviewDue = m.LastReviewMS <= 0 || f.NowMS-m.LastReviewMS >= c.ReviewMS
	}
	if x.Q.sign() == 0 {
		e.Reason = "flat"
		return e
	}
	if x.incompatible() || d.Action >= ReduceOnly && x.Slots > 0 {
		e.CancelFirst = true
		e.Reason = "cancel and reconcile"
		return e
	}
	if d.Action < OneSide && !x.used(c.Limits.Inventory[1]) && m.AgeMS < m.HorizonMS {
		e.Reason = "natural"
		return e
	}
	if lo(m.Aligned, m.Latest).sign() <= 0 || !f.ExitApproved || !m.Enforced || !m.open() || !m.Evidence || m.F.sign() <= 0 || !f.Account.Reconciled || f.Account.Paused || !f.Account.Writer || !f.Account.Durable || !f.Account.Clocks || !f.Account.Distinct || f.Account.Forced || f.Account.CancelFailure || f.Account.AgeBlocks > c.AckBlocks || m.Incident || !m.goodOI() || m.HorizonMS < c.MinHorizonMS || !f.Account.WithdrawalSafe {
		e.Reason = "exit checks"
		return e
	}
	if e.Supervised && !f.Supervision.approved(f.NowMS) {
		e.Reason = "owner supervision"
		return e
	}
	if d.blocked(e.Buy) || ReliabilityTrip(c, f).Freeze {
		e.Reason = "blocked side or acknowledgement"
		return e
	}
	for _, r := range d.Rules {
		if r.Action == Pull && r.Reason != "zero capacity" && r.Reason != "trial ended" {
			e.Reason = r.Reason
			return e
		}
	}
	tick, lot := m.grid()
	base := x.remaining().lots(lot)
	if base.sign() == 0 {
		e.Reason = "already reserved"
		e.Dust = x.remaining().sign() > 0
		return e
	}
	e.Limit = m.F.lots(tick)
	if !e.Buy {
		e.Limit = m.F.ceil(tick).mul(tick)
	}
	bound := c.Budget[c.Tier[m.ID]].ExitBP
	if bound == 0 {
		e.Reason = "disabled"
		return e
	}
	if (x.used(c.Limits.Inventory[2]) || m.AgeMS/m.Horizon() >= 2) && m.LocalBase.sign() > 0 && m.LocalPrice.sign() > 0 {
		adverse := m.LocalPrice.sub(m.F)
		if !e.Buy {
			adverse = adverse.neg()
		}
		adverse = hi(zero, adverse)
		qty := lo(base, m.LocalBase).lots(lot)
		if adverse.mul(integer(10000)).cmp(m.F.mul(integer(bound))) <= 0 && m.LocalPrice.lots(tick).cmp(m.LocalPrice) == 0 && qty.value(m.LocalPrice).cmp(m.MinUSD) >= 0 && qty.value(adverse).add(fee(qty.value(m.LocalPrice), m.ExitPPM)).add(m.Gas).cmp(m.ExitBudget) <= 0 {
			e.IOC = true
			e.Limit = m.LocalPrice
			base = qty
		}
	}
	if base.value(e.Limit).cmp(m.MinUSD) < 0 {
		e.Dust = true
		e.Page = true
		e.Reason = "dust"
		return e
	}
	e.Base = base
	e.Reason = "enforced exit"
	return e
}
