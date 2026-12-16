package risk

import (
	"cmp"
	"crypto/sha256"
	"encoding/json"
	"slices"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/contract"
)

type Approval struct {
	Base, RequestUSD Amount
	Reason           string
}
type Decision struct {
	Digest    [32]byte
	ExpiresMS int64
	Approved  []Approval
	Controls  map[int]Control
	Locks     []Lock
	Exits     map[int]Exit
	Cancel    []string
	Stop      string
}

func digest(c Config, f Frame, q Proposal, d Decision) [32]byte {
	d.Digest = [32]byte{}
	b, err := json.Marshal([]any{"perps-risk/1", c, f, q, d})
	if err != nil {
		return [32]byte{}
	}
	return sha256.Sum256(b)
}
func (d Decision) Valid(c Config, f Frame, q Proposal, now int64) bool {
	return d.Stop == "" && d.Digest != [32]byte{} && now >= f.NowMS && now < f.ExpiresMS && d.Digest == digest(c, f, q, d)
}

type batch struct {
	market, level int
	exit          bool
	indices       []int
}

func batches(q Proposal, last int) []batch {
	var bs []batch
	for i, o := range q.Place {
		j := slices.IndexFunc(bs, func(b batch) bool { return !o.Reduce && !b.exit && b.level == o.Level && b.market == o.Market })
		if j < 0 {
			bs = append(bs, batch{o.Market, o.Level, o.Reduce, []int{i}})
		} else {
			bs[j].indices = append(bs[j].indices, i)
		}
	}
	rank := func(id int) int { return (id - last + 17) % 18 }
	slices.SortStableFunc(bs, func(a, b batch) int {
		if a.exit != b.exit {
			if a.exit {
				return -1
			}
			return 1
		}
		return cmp.Or(cmp.Compare(a.level, b.level), cmp.Compare(rank(a.market), rank(b.market)))
	})
	return bs
}

func Veto(c Config, f Frame, q Proposal) Decision {
	d := Decision{ExpiresMS: f.ExpiresMS, Approved: make([]Approval, len(q.Place)), Cancel: slices.Clone(q.Cancel), Exits: map[int]Exit{}}
	p, err := Reduce(c, f)
	if err != nil {
		d.Stop = err.Error()
		d.Locks = append(slices.Clone(f.Locks), Lock{Market: -1, Rule: Rule{Action: Stop, Reason: d.Stop}})
		for i := range d.Approved {
			d.Approved[i].Reason = d.Stop
		}
		for _, o := range f.Orders {
			d.Cancel = append(d.Cancel, o.ID)
		}
		d.Digest = digest(c, f, q, d)
		return d
	}
	d.Controls = Controls(c, f, p)
	d.Locks = Capture(c, f, p)
	for _, m := range f.Markets {
		x := p.Markets[m.ID]
		ctrl := d.Controls[m.ID]
		d.Exits[m.ID] = PlanExit(c, f, m, x, ctrl)
		for _, o := range x.Orders {
			if ctrl.Action >= Pull || ctrl.blocked(o.Buy) || ctrl.Action >= ReduceOnly && !o.Reduce || o.Reduce && x.incompatible() {
				d.Cancel = append(d.Cancel, o.ID)
			}
		}
	}
	// Never mutate caller slices or grant capacity from cancel requests.
	work := f
	work.Orders = slices.Clone(f.Orders)
	start := p
	for _, b := range batches(q, f.LastServed) {
		orders, reason := admit(c, work, start, p, q, b)
		for j, i := range b.indices {
			d.Approved[i].Reason = reason
			if len(orders) == 0 {
				continue
			}
			o := orders[j]
			n, _ := contract.RequestUSD(o.Base.Raw(), o.Limit.Raw())
			d.Approved[i] = Approval{o.Base, Raw(n), reason}
			work.Orders = append(work.Orders, o)
		}
		if len(orders) > 0 {
			p, _ = Reduce(c, work)
		}
	}
	d.Digest = digest(c, f, q, d)
	return d
}

func wire(c Config, f Frame, m Market, o Order) bool {
	tick, lot := m.grid()
	if o.Reduce && o.Replaces != "" || o.Base.Raw().BitLen() > 256 || o.Limit.Raw().BitLen() > 256 || o.ID == "" || len(o.ID) > 16 || o.Trigger || o.ConfirmedID != "" || o.Leverage.cmp(Units(1)) != 0 || o.Base.sign() <= 0 || o.Limit.sign() <= 0 || o.Base.lots(lot).cmp(o.Base) != 0 || o.Limit.lots(tick).cmp(o.Limit) != 0 || o.IOC && !o.Reduce {
		return false
	}
	if o.DeadlineMS%1000 != 0 || o.DeadlineMS <= f.NowMS || o.DeadlineMS-f.NowMS <= c.RenewMS || o.DeadlineMS-f.NowMS > c.TTLMS || m.Session.EndMS > 0 && o.DeadlineMS >= m.Session.EndMS {
		return false
	}
	if !o.IOC && (o.Buy && o.Limit.cmp(m.F) > 0 || !o.Buy && o.Limit.cmp(m.F) < 0 || o.Limit.sub(m.F).abs().mul(integer(10000)).cmp(m.F.mul(integer(c.RadiusBP))) > 0) {
		return false
	}
	replaced := o.Replaces == ""
	for _, old := range f.Orders {
		if old.ID == o.ID {
			return false
		}
		if old.Market != o.Market {
			continue
		}
		if old.Buy != o.Buy {
			if o.Buy && o.Limit.cmp(old.Limit) >= 0 || !o.Buy && o.Limit.cmp(old.Limit) <= 0 {
				return false
			}
		} else if !o.Reduce && !old.Reduce {
			if old.Level == o.Level {
				if o.Replaces == "" || old.ID != o.Replaces || old.ConfirmedID == "" {
					return false
				}
				replaced = true
			} else if old.Limit.cmp(o.Limit) == 0 {
				return false
			}
		}
	}
	return replaced
}

func scale(c Config, f Frame, m Market, p Portfolio, d Control, o Order) Amount {
	if o.Level < 0 || o.Level >= len(c.Budget[0].Clips) || d.blocked(o.Buy) || d.Action >= ReduceOnly || d.Freeze {
		return zero
	}
	stage := m.StageBP
	if !slices.Contains(c.Stages[:], stage) {
		return zero
	}
	for _, l := range f.Locks {
		if (l.Market < 0 || l.Market == m.ID) && l.RestartBP > 0 {
			stage = min(stage, l.RestartBP)
		}
	}
	usd := c.scaled(c.Budget[c.Tier[m.ID]].Clips[o.Level], p.C).mul(integer(stage)).floor(integer(10000))
	n := lo(o.Base, usd.mul(Units(1)).floor(o.Limit))
	if o.Buy && d.HalfBuy || !o.Buy && d.HalfSell {
		n = n.mul(integer(c.ShrinkBP)).floor(integer(10000))
	}
	_, lot := m.grid()
	return n.lots(lot)
}

func admit(c Config, f Frame, start, p Portfolio, q Proposal, b batch) ([]Order, string) {
	m, ok := f.market(b.market)
	if !ok {
		return nil, "unknown market"
	}
	x := p.Markets[m.ID]
	d := Controls(c, f, p)[m.ID]
	if !b.exit && d.Action >= ReduceOnly {
		return nil, d.Rules[len(d.Rules)-1].Reason
	}
	if !b.exit && d.Freeze {
		return nil, "acknowledgement freeze"
	}
	_, lot := m.grid()
	var orders []Order
	for _, i := range b.indices {
		o := q.Place[i]
		if !wire(c, f, m, o) {
			return nil, "wire, identity or crossing"
		}
		if b.exit {
			e := PlanExit(c, f, m, x, d)
			if e.Base.sign() == 0 || o.Buy != e.Buy || o.IOC != e.IOC || e.IOC && o.Limit.cmp(e.Limit) != 0 || o.TrialID != "" {
				return nil, "exit: " + e.Reason
			}
			o.Base = lo(o.Base, e.Base)
		} else {
			if d.StressWidth || x.used(c.Limits.Inventory[1]) || m.AgeMS >= m.HorizonMS && x.Q.sign() != 0 {
				return nil, "enforced exit required"
			}
			o.Base = scale(c, f, m, p, d, o)
			if x.Hold {
				minimum := m.MinUSD.mul(Units(1)).ceil(o.Limit.mul(lot)).mul(lot)
				if m.Trial.ID != o.TrialID || o.Replaces != "" || len(x.Orders) > 0 || m.Trial.SpentBuy || m.Trial.SpentSell || q.Place[i].Base.cmp(minimum) != 0 {
					return nil, "single use trial"
				}
			} else if o.TrialID != "" {
				return nil, "trial unavailable"
			}
		}
		if o.Base.value(o.Limit).cmp(m.MinUSD) < 0 {
			return nil, "permission or minimum"
		}
		orders = append(orders, o)
	}
	if !b.exit {
		switch len(orders) {
		case 1:
			if orders[0].Replaces == "" {
				return nil, "unpaired"
			}
		case 2:
			a, z := orders[0], orders[1]
			if a.Buy == z.Buy || a.ID == z.ID || a.Buy && a.Limit.cmp(z.Limit) >= 0 || z.Buy && z.Limit.cmp(a.Limit) >= 0 {
				return nil, "invalid pair"
			}
		default:
			return nil, "duplicate level"
		}
	}
	check := func(os []Order) string {
		for mask := 1; mask < 1<<len(os); mask++ {
			trial := f
			trial.Orders = slices.Clone(f.Orders)
			for j, o := range os {
				if mask&(1<<j) != 0 {
					trial.Orders = append(trial.Orders, o)
				}
			}
			next, err := Reduce(c, trial)
			if err != nil {
				return "invalid reservation"
			}
			y := next.Markets[m.ID]
			cost := next.IM.sub(start.IM).add(next.Fees).add(next.Slip)
			if cost.cmp(f.Account.Available) > 0 || next.IM.add(next.Fees).add(next.Slip).cmp(next.E) >= 0 || next.Stress.Insolvent || y.TierInvalid || next.Exits > c.Exits || next.Ordinary+next.Exits > f.Account.MaxOrders {
				return "collateral, tier or survival"
			}
			if b.exit {
				if y.OrderIM.cmp(c.scaled(c.Budget[c.Tier[m.ID]].OrderIM, next.C)) > 0 {
					return "order margin"
				}
				if y.incompatible() || reaches(next.IM, next.E, c.Limits.IM[2]) || next.Stress.DistanceBP <= c.Limits.Distance.Hard {
					return "exit margin or flip"
				}
				continue
			}
			ctrl := Controls(c, trial, next)[m.ID]
			afterCosts := next.E.sub(next.Fees).sub(next.Slip)
			if reaches(next.IM, afterCosts, c.Limits.IM[1]) || reaches(next.Stress.Scenarios["tier"].MM, afterCosts, c.Limits.MM.Warn) {
				return "post-fill margin"
			}
			if len(next.Stress.Violations) > 0 {
				return "stress: " + next.Stress.Violations[0]
			}
			if ctrl.Action >= ReduceOnly || y.atCap() {
				return ctrl.Rules[len(ctrl.Rules)-1].Reason
			}
			for j, o := range os {
				if mask&(1<<j) != 0 && o.Base.cmp(scale(c, f, m, next, ctrl, q.Place[b.indices[j]])) > 0 {
					return "resulting risk mask"
				}
			}
		}
		return ""
	}
	// Monotone upper constraints allow bisection over the union of lot
	// boundaries. Use the product as an exact common denominator.
	denom := integer(1)
	counts := make([]Amount, len(orders))
	low := zero
	for j, o := range orders {
		counts[j] = o.Base.floor(lot)
		denom = denom.mul(counts[j])
	}
	for j, o := range orders {
		minimum := m.MinUSD.mul(Units(1)).ceil(o.Limit.mul(lot))
		low = hi(low, minimum.mul(denom).ceil(counts[j]))
	}
	size := func(k Amount) []Order {
		os := slices.Clone(orders)
		for j := range os {
			os[j].Base = counts[j].mul(k).floor(denom).mul(lot)
		}
		return os
	}
	high := denom
	reason := check(orders)
	if reason != "" {
		if x.Hold || check(size(low)) != "" {
			return nil, reason
		}
		for low.cmp(high) < 0 {
			mid := low.add(high).ceil(integer(2))
			if check(size(mid)) == "" {
				low = mid
			} else {
				high = mid.sub(integer(1))
			}
		}
		orders = size(low)
	}
	for _, o := range orders {
		n, err := contract.RequestUSD(o.Base.Raw(), o.Limit.Raw())
		if err != nil || Raw(n).cmp(m.MaxUSD) > 0 {
			return nil, "request range"
		}
		v, err := m.Wire.Base(n, o.Limit.Raw())
		if err != nil || Raw(v).cmp(o.Base) != 0 {
			return nil, "lot conversion"
		}
	}
	if reason != "" {
		reason = "resized: " + reason
	} else {
		reason = "approved"
	}
	return orders, reason
}
