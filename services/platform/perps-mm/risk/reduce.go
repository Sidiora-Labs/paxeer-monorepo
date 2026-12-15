package risk

import (
	"errors"
	"slices"
)

type Exposure struct {
	Base, USD, Shocked                                                   Interval
	Q, P, Buy, Sell, OrdinaryBuy, OrdinarySell                           Amount
	Cap, Units, OIcap, OI, Turnover, Fees, Slip, OrderIM, PositionIM, MM Amount
	Slots, Overlaps                                                      int
	Hold, Trapped, TierInvalid                                           bool
	Orders                                                               []Order
}
type Portfolio struct {
	E, C, C0, Keeper, Daily, Peak, Inception, Haircut Amount
	Gross, IM, MM, OrderIM, Fees, Slip, Turnover      Amount
	Net                                               Interval
	Ordinary, Exits                                   int
	Markets                                           map[int]Exposure
	Groups                                            []Group
	Stress                                            Stress
}

func (c Config) capital(a Account) Portfolio {
	p := Portfolio{Markets: make(map[int]Exposure)}
	p.Keeper = a.Collateral.sub(a.Deficit).add(a.Unrealized).add(a.Funding)
	p.Haircut = a.Collateral.bp(max(c.Haircut, a.DiscountBP))
	p.E = p.Keeper.sub(a.PositiveGains).sub(a.PositiveCarry).sub(a.Withdrawals).sub(a.Debits).sub(a.ExitReserve).sub(a.Backstop).sub(p.Haircut)
	p.C0 = lo(a.Allocation, a.DayOpen)
	p.C = hi(zero, lo(p.C0, a.DayMinimum, p.E))
	p.Daily = hi(a.UTC, a.Trailing).sub(a.Economic)
	p.Daily = hi(zero, p.Daily)
	p.Peak = hi(zero, a.Peak.sub(a.Economic))
	p.Inception = hi(zero, a.Inception.sub(a.Economic))
	return p
}
func (c Config) capacity(m Market, p Portfolio, now int64) Exposure {
	x := Exposure{Q: m.q(), P: m.price()}
	b := c.Budget[c.Tier[m.ID]]
	d := lo(m.Depth, m.HistoricalDepth)
	x.OIcap = lo(Units(b.OI), m.LiveCap, d.limit(c.OIDepthBP))
	pre := lo(c.scaled(b.H, p.C), d.limit(c.DepthBP), x.OIcap.limit(c.OIShareBP))
	exit := lo(m.Exit, m.HistoricalExit)
	x.Trapped = x.Q.sign() != 0 && exit.sign() == 0
	if d.cmp(Units(b.Depth)) < 0 || !m.Evidence || !m.goodOI() || c.Tier[m.ID] == Tail && !m.Hedged {
		return x
	}
	x.Cap = lo(pre, exit)
	t := m.Trial
	if exit.sign() == 0 && !m.Hedged && x.Q.sign() == 0 && t.ID != "" && t.Attended && t.Proven && t.Plan && !t.Fill && !t.Failed && !t.Safety && t.RenewalMS > now {
		x.Hold = true
		// Worst short loses 4N and pays 24 settlements on 5N.
		rate := c.Budget[Tail].GapBP
		covered := t.Reserve.mul(integer(10000)).floor(integer(rate + c.Hours*c.Funding*(1+rate/10000)))
		x.Cap = lo(pre, Units(c.HoldMax), covered)
	}
	_, lot := m.grid()
	x.Units = lo(m.FrozenUnits.lots(lot), x.Cap.mul(Units(1)).floor(x.P).lots(lot))
	return x
}
func fee(n Amount, ppm int64) Amount { return n.mul(integer(ppm)).ceil(integer(1000000)).debit() }
func (x *Exposure) reserve(m Market, o Order) {
	x.Orders = append(x.Orders, o)
	if !o.Reduce {
		x.Slots++
		if o.Replaces != "" {
			x.Overlaps++
		}
	}
	if o.Buy {
		x.Buy = x.Buy.add(o.Base)
		if !o.Reduce {
			x.OrdinaryBuy = x.OrdinaryBuy.add(o.Base)
		}
	} else {
		x.Sell = x.Sell.add(o.Base)
		if !o.Reduce {
			x.OrdinarySell = x.OrdinarySell.add(o.Base)
		}
	}
	n := o.Base.value(hi(m.Mark, o.Limit))
	x.OrderIM = x.OrderIM.add(n.mul(Units(1)).ceil(o.Leverage))
	x.Turnover = x.Turnover.add(n)
	x.Fees = x.Fees.add(fee(n, max(m.EntryPPM, m.ExitPPM)))
	// Mark each possible execution separately. A later offset cannot
	// erase earlier realized losses or contribute a speculative profit.
	diff := o.Limit.sub(m.Mark)
	if !o.Buy {
		diff = diff.neg()
	}
	x.Slip = x.Slip.add(o.Base.value(hi(zero, diff)).debit())
	if o.Leverage.cmp(Units(m.tier(n).MaxLeverage)) > 0 || o.Leverage.cmp(Units(1)) != 0 {
		x.TierInvalid = true
	}
}
func (c Config) finish(m Market, x Exposure) Exposure {
	x.Base = Interval{x.Q.sub(x.Sell), x.Q.add(x.Buy)}
	x.USD = x.Base.weight(x.P)
	x.Shocked = x.USD.weight(Units(1).bp(10000 + max(c.Delay, m.DelayBP)))
	x.OI = hi(m.OILong, m.OIShort).add(x.OrdinaryBuy.add(x.OrdinarySell).value(m.Mark))
	n := x.Q.abs().value(m.Mark)
	x.PositionIM = n.mul(Units(1)).ceil(m.Leverage)
	x.MM = m.mm(n)
	if x.Q.sign() != 0 && m.Leverage.cmp(Units(m.tier(x.Shocked.Gross()).MaxLeverage)) > 0 {
		x.TierInvalid = true
	}
	return x
}

var ErrFrame = errors.New("incomplete or inconsistent account frame")

// Reduce never nets opposite orders or releases a requested cancellation.
func Reduce(c Config, f Frame) (Portfolio, error) {
	a := f.Account
	if !c.Valid() || !f.Complete || f.Hash == "" || f.Epoch == "" || f.NowMS <= 0 || f.Height <= 0 || f.ExpiresMS <= f.NowMS || !a.Valued || a.DiscountBP < 0 || a.DiscountBP > 10000 || a.AgeBlocks < 0 || len(f.Markets) == 0 {
		return Portfolio{}, ErrFrame
	}
	for _, v := range []Amount{a.Collateral, a.Deficit, a.Withdrawals, a.Debits, a.ExitReserve, a.Backstop, a.RecoveryIM, a.PositiveGains, a.PositiveCarry} {
		if v.sign() < 0 {
			return Portfolio{}, ErrFrame
		}
	}
	if a.PositiveGains.cmp(a.Unrealized) < 0 || a.PositiveCarry.cmp(a.Funding) < 0 {
		return Portfolio{}, ErrFrame
	}
	p := c.capital(a)
	for _, v := range f.Events.Fills {
		if _, ok := f.market(v.Market); !ok {
			return p, ErrFrame
		}
	}
	byID := map[int]Market{}
	for _, m := range f.Markets {
		if _, ok := byID[m.ID]; ok || !m.checked() {
			return p, ErrFrame
		}
		byID[m.ID] = m
		p.Markets[m.ID] = c.capacity(m, p, f.NowMS)
	}
	seen := map[string]Order{}
	for _, o := range f.Orders {
		m, ok := byID[o.Market]
		if !ok || o.Base.sign() <= 0 || o.Leverage.cmp(Units(1)) < 0 || o.Limit.sign() <= 0 {
			return p, ErrFrame
		}
		if o.ConfirmedID != "" {
			if prev, ok := seen[o.ConfirmedID]; ok {
				if prev.Base.cmp(o.Base) != 0 || prev.Limit.cmp(o.Limit) != 0 || prev.Leverage.cmp(o.Leverage) != 0 {
					return p, ErrFrame
				}
				prev.Base, prev.Limit, prev.Leverage = o.Base, o.Limit, o.Leverage
				if prev != o {
					return p, ErrFrame
				}
				continue
			}
			seen[o.ConfirmedID] = o
		}
		x := p.Markets[o.Market]
		x.reserve(m, o)
		if o.Reduce {
			p.Exits++
		} else {
			p.Ordinary++
		}
		p.Markets[o.Market] = x
	}
	for _, m := range f.Markets {
		x := c.finish(m, p.Markets[m.ID])
		p.Markets[m.ID] = x
		p.Gross = p.Gross.add(x.Shocked.Gross())
		p.Net = p.Net.add(x.Shocked)
		p.OrderIM = p.OrderIM.add(x.OrderIM)
		p.IM = p.IM.add(x.OrderIM).add(x.PositionIM)
		p.MM = p.MM.add(x.MM)
		p.Turnover = p.Turnover.add(x.Turnover)
		p.Fees = p.Fees.add(x.Fees)
		p.Slip = p.Slip.add(x.Slip)
	}
	p.Groups = groups(c, f, p)
	p.Stress = stress(c, f, p)
	return p, nil
}

func (f Frame) market(id int) (Market, bool) {
	i := slices.IndexFunc(f.Markets, func(m Market) bool { return m.ID == id })
	if i < 0 {
		return Market{}, false
	}
	return f.Markets[i], true
}
