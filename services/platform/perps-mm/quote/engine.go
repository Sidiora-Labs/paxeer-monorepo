package quote

import (
	"encoding/binary"
	"math/big"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/contract"
	ref "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/reference"
)

type Side int

const (
	Bid Side = iota
	Ask
)

type Key struct {
	Side  Side
	Level int
}
type Order struct {
	Key
	Wire                    contract.PlaceOrderArgsP
	Base, USD               *Int
	Distance, Floor, Budget *Rat
}
type Mask struct {
	Allowed    bool
	Lots       *Int
	Multiplier float64
}

// Charges are measured upper bounds by rounded order and regime. Carry
// includes the entire possible settlement during a funding guard.
type Charges struct{ Spread, Impact, Gas, Carry, Adverse float64 }
type Evidence struct {
	DelaySec, ExitSec         float64
	CadenceMS, SpreadMedianBP float64
	ValidUntilMS              int64
	NextUpdateMS              int64 // zero or overdue until verified replacement means guarded
	PeerTrial                 bool
	Cost                      func(Order, ref.Regime, bool) (Charges, bool)
}
type Schedule struct {
	InclusionMS, FinishMS, EmergencyMS             int64
	MarketMix, AccountMix, MarketUsed, AccountUsed int
	Height, LastRoutine, Generation                uint64
	OverlapBusy                                    bool
}
type Frame struct {
	Output                           ref.Output
	Session                          ref.Session
	BlockMS, NowMS                   int64
	Verified, Settled, Warning       bool
	Evidence                         Evidence
	Schedule                         Schedule
	Position, UnitCap, Heff, Capital *Int
	BestBid, BestAsk                 *Int // include possible pending orders
	Mask                             func(ref.Regime, Key) Mask
	// Check binds OI, exits, residuals, current constraints and risk reservations.
	Check                  func(Order, ref.Regime) bool
	Forecast               *Forecast
	Live                   []Live
	Queue                  func(Live, Order, int64) []Pair
	HoldStarted, HoldEnded bool
}
type Plan struct {
	Regime                                           ref.Regime
	Width, Half, Inventory, Lean, Utilization        *Rat
	Floors                                           [2]*Rat
	Update, Funding, Pull, Reduce, Suppress, EndHold bool
	Reason                                           string
	Orders                                           []Order
	Changes                                          []Change
	Omissions                                        []string
}
type Strategy interface{ Plan(Config, Frame) Plan }
type Neutral struct{}
type Incumbent struct{}

func (Neutral) Plan(c Config, f Frame) Plan   { return decide(c, f, false) }
func (Incumbent) Plan(c Config, f Frame) Plan { return decide(c, f, true) }

type context struct {
	Config
	Frame
	Plan
	fair, valuation, tick, filled *Rat
	deadline                      int64
	incumbent                     bool
	neutralBase                   map[Key]*Int
}

func decide(c Config, f Frame, incumbent bool) Plan {
	x := context{Config: c, Frame: f, incumbent: incumbent}
	x.Inventory, x.Plan.Lean = integer(0), integer(0)
	if why := x.prepare(); why != "" {
		return x.stop(why)
	}
	if !x.solve() {
		return x.stop("width trip or unsupported economics")
	}
	neutral := x.Plan
	if !incumbent && x.direction() != 0 {
		x.neutralBase = make(map[Key]*Int)
		for _, o := range neutral.Orders {
			x.neutralBase[o.Key] = o.Base
		}
		if !x.solve() || x.Regime != neutral.Regime || !x.directionSafe(neutral) {
			x.neutralBase = nil
			worse := x.Regime
			x.Plan = neutral
			if worse > neutral.Regime {
				x.Regime = worse
				if !x.solve() {
					return x.stop("escalated economics")
				}
			}
		}
	}
	x.diff()
	return x.Plan
}
func (x *context) stop(reason string) Plan {
	x.Pull = true
	x.Reason = reason
	x.Orders = nil
	x.EndHold = x.HoldOnly
	for _, o := range x.Live {
		x.Changes = append(x.Changes, Change{Action: Cancel, ID: o.ID, Reason: reason})
	}
	return x.Plan
}

func (x *context) prepare() string {
	c, f := x.Config, x.Frame
	if c.Validate() != nil || c.Tier == Shadow || c.Stage == 0 || !f.Verified {
		return "disabled or unverified"
	}
	r, v := f.Output.Reference, f.Output.Volatility
	x.Regime = f.Output.Transition.To
	if f.Output.Pull || x.Regime >= ref.Disorder || !r.Valid || r.Trip || !positive(r.F) || !positive(r.VenueMark) || !positive(r.K) || !positive(r.LatestK) || !v.Ready || v.Gap || !finite(v.V) || v.V <= 0 || !finite(v.Ratio) || v.Ratio <= 0 {
		return "reference pull"
	}
	s := f.Session
	if f.BlockMS <= 0 || f.NowMS < f.BlockMS || !s.Active() || s.Pull || s.Symbol != c.Wire.Symbol || s.StartMS > f.NowMS || s.EndMS-f.NowMS <= c.Reference.PullMS {
		return "session pull"
	}
	x.Reduce = !s.MayAdd() || s.EndMS-f.NowMS <= c.Reference.ReduceMS
	if x.Reduce || r.Warning || f.Output.WithdrawIncreasing || f.Output.BlockAdditions {
		return "withdraw ordinary risk"
	}
	e := f.Evidence
	if e.ValidUntilMS <= f.NowMS || e.Cost == nil || f.Check == nil || f.Mask == nil || e.PeerTrial && !c.Pilot {
		return "missing or expired evidence"
	}
	for _, a := range []float64{e.DelaySec, e.ExitSec, e.CadenceMS, e.SpreadMedianBP} {
		if !finite(a) || a <= 0 {
			return "invalid evidence"
		}
	}
	if !validRaw(f.Heff) || !validRaw(f.UnitCap) || f.Position == nil || !validRaw(f.Capital) || raw(f.Heff).Cmp(mul(integer(int64(c.RiskUSD)), decimal(c.Scale))) > 0 || raw(f.Capital).Cmp(mul(integer(100000), decimal(c.Scale))) < 0 || c.OIUSD == 0 {
		return "unavailable capacity"
	}
	x.fair = r.F
	x.valuation = high(r.F, r.VenueMark, r.K, r.LatestK)
	if x.incumbent {
		x.fair = r.VenueMark
	}
	tick, _, _ := c.Wire.Steps()
	x.tick = raw(tick)
	// u = clip(q max(F,mark,K,Klatest)/Heff, -1, 1).
	u := div(mul(raw(f.Position), x.valuation), raw(f.Heff))
	x.Utilization = high(integer(-1), low(integer(1), u))
	x.filled = high(abs(u), abs(new(Rat).SetFrac(f.Position, f.UnitCap)))
	if x.filled.Cmp(decimal(.8)) >= 0 {
		return "reduce only"
	}
	x.Update = integer(e.NextUpdateMS-f.NowMS).Cmp(mul(integer(1000), decimal(c.UpdateLead), decimal(e.DelaySec))) <= 0
	// Never assume that a pending passive order has gone away.
	for _, l := range f.Live {
		p := l.Wire.LimitPrice
		if !validRaw(p) {
			return "unreconciled resting limit"
		}
		if l.Wire.IsLong {
			if x.BestBid == nil || p.Cmp(x.BestBid) > 0 {
				x.BestBid = p
			}
		} else if x.BestAsk == nil || p.Cmp(x.BestAsk) < 0 {
			x.BestAsk = p
		}
	}
	x.Funding = !f.Settled || 3600000-f.NowMS%3600000 <= c.Fund*1000
	// deadline = floor(block time + ttl), strictly before the pull instant.
	x.deadline = min(f.BlockMS/1000+c.TTL, (s.EndMS-c.Reference.PullMS-1)/1000)
	t := f.Schedule
	x.Suppress = t.InclusionMS < f.NowMS || t.FinishMS < t.InclusionMS || t.InclusionMS/1000+c.Renew >= x.deadline || t.FinishMS >= x.deadline*1000 || t.EmergencyMS <= 0 || t.EmergencyMS > c.Transport.DrainMS || t.Generation == 0 || t.Generation >= 1<<48 || t.Height <= t.LastRoutine
	return ""
}

// f = maker + exit + spread + impact + gas + carry +
// max(adverse, sigmaGuard * 10000 * v * sqrt(D99)) + buffer.
func (x *context) floor(o Order) (*Rat, bool) {
	if x.incumbent {
		return integer(0), true
	}
	a, ok := x.Evidence.Cost(o, x.Regime, x.Funding)
	if !ok {
		return nil, false
	}
	for _, n := range []float64{a.Spread, a.Impact, a.Gas, a.Carry, a.Adverse} {
		if !finite(n) || n < 0 {
			return nil, false
		}
	}
	delay := decimal(x.Evidence.DelaySec)
	if x.Update {
		delay = mul(delay, decimal(x.UpdateDelay))
	}
	guard := mul(decimal(x.SigmaGuard), integer(10000), decimal(x.Output.Volatility.V), sqrtUp(delay))
	return add(decimal(x.MakerBP), decimal(x.ExitFeeBP), decimal(a.Spread), decimal(a.Impact), decimal(a.Gas), decimal(a.Carry), high(decimal(a.Adverse), guard), decimal(x.BufferBP)), true
}

// i = -sign(u) min(skewCap*h, skew*w*abs(u)*Rv^2*tau/tau0).
func (x *context) skew() *Rat {
	ratio := decimal(x.Output.Volatility.Ratio)
	tau := decimal(max(30, x.Evidence.ExitSec, x.Evidence.DelaySec))
	return mul(integer(int64(-x.Utilization.Sign())), low(mul(decimal(x.SkewCap), x.Half), mul(decimal(x.Skew), x.Width, abs(x.Utilization), ratio, ratio, div(tau, integer(30)))))
}

// w = max(grid[0], f_bid, f_ask, tick bp), h = mult*w.
// Iterate only outward. Re-run every price-dependent input after escalation.
func (x *context) solve() bool {
	x.Floors = [2]*Rat{integer(0), integer(0)}
	for pass := 0; pass < 64; pass++ {
		x.Width = high(integer(int64(x.Grid[0])), x.Floors[0], x.Floors[1], bp(x.tick, x.fair))
		if !x.incumbent {
			if x.Width.Cmp(integer(x.WidthGuard.Trip)) >= 0 {
				return false
			}
			if x.Regime < ref.Stress && x.Width.Cmp(integer(x.WidthGuard.Warn)) >= 0 {
				x.Regime = ref.Stress
				x.Plan.Lean = integer(0)
				x.Floors = [2]*Rat{integer(0), integer(0)}
				continue
			}
		}
		x.Half = mul(x.Width, decimal(x.Mult[x.Regime]))
		x.Inventory = x.skew()
		n := min(x.Prefix, x.Levels[x.Regime])
		if x.incumbent {
			x.Half = integer(10)
			x.Inventory = integer(0)
			n = 2
		}
		x.Orders = nil
		x.Omissions = nil
		next := x.Floors
		missing := false
		for j := 0; j < n; j++ {
			for side := Bid; side <= Ask; side++ {
				k := Key{side, j}
				o, why := x.build(k)
				if why != "" {
					x.Omissions = append(x.Omissions, why)
					continue
				}
				floor, ok := x.floor(o)
				if !ok {
					missing = true
					x.Omissions = append(x.Omissions, "missing costs")
					continue
				}
				next[side] = high(next[side], floor)
				o.Floor = floor
				x.Orders = append(x.Orders, o)
			}
		}
		if next == x.Floors {
			return !missing || len(x.Orders) > 0
		}
		x.Floors = next
	}
	return false
}

// d = max(f_side, stageFloor, h +/- (i+a)) + (grid[j]-g0)*max(h,stageFloor)/g0.
func (x *context) distance(k Key) *Rat {
	if x.incumbent {
		return integer(int64(10 * (k.Level + 1)))
	}
	z := add(x.Inventory, x.Plan.Lean)
	if k.Side == Bid {
		z.Neg(z)
	}
	stage := decimal(x.StageWidth)
	gap := big.NewRat(int64(x.Grid[k.Level]-x.Grid[0]), int64(x.Grid[0]))
	return add(high(x.Floors[k.Side], stage, add(x.Half, z)), mul(gap, high(x.Half, stage)))
}

// dollars = clip * scale * stage * size * schedule factors * risk multiplier.
func (x *context) budget(k Key, m Mask) *Rat {
	if x.incumbent {
		return integer(25)
	}
	risk := m.Multiplier
	accumulating := x.Position.Sign() > 0 && k.Side == Bid || x.Position.Sign() < 0 && k.Side == Ask
	if accumulating && x.filled.Cmp(decimal(.2)) >= 0 {
		risk = min(risk, .5)
	}
	if accumulating && x.filled.Cmp(decimal(.6)) >= 0 {
		return integer(0)
	}
	b := mul(integer(int64(x.Clip[k.Level])), decimal(x.Scale), decimal(x.Stage), decimal(x.Size[x.Regime]), decimal(risk))
	if x.Update {
		b = mul(b, decimal(x.UpdateSize))
	}
	if x.Funding {
		b = mul(b, decimal(x.FundSize))
	}
	return b
}

func (x *context) crosses(s Side, p *Int) bool {
	return s == Bid && x.BestAsk != nil && p.Cmp(x.BestAsk) >= 0 || s == Ask && x.BestBid != nil && p.Cmp(x.BestBid) <= 0
}

// Round F*(1 +/- d/10000) outwards, base = lot*floor(budget/(L*lot)).
// The pilot uses ceil(min/(L*lot)) lots. Request ceil(base*L/W) and invert.
func (x *context) build(k Key) (Order, string) {
	o := Order{Key: k}
	m := x.Mask(x.Regime, k)
	if !m.Allowed || !validRaw(m.Lots) || !between(m.Multiplier, 0, 1) {
		return o, "risk mask"
	}
	d := x.distance(k)
	bid := k.Side == Bid
	if bid {
		d = new(Rat).Neg(d)
	}
	limit := mul(x.fair, div(add(integer(10000), d), integer(10000)), integer(contract.Scale))
	p, err := x.Wire.RoundPrice(limit.Num(), limit.Denom(), bid)
	if err != nil || x.crosses(k.Side, p) {
		return o, "invalid or crossing"
	}
	o.Distance = bp(abs(sub(raw(p), x.fair)), x.fair)
	if o.Distance.Cmp(decimal(x.Radius)) > 0 {
		return o, "radius"
	}
	for _, prev := range x.Orders {
		if prev.Side == k.Side && p.Cmp(prev.Wire.LimitPrice) == 0 {
			return o, "duplicate"
		}
	}
	o.Budget = x.budget(k, m)
	_, lot, _ := x.Wire.Steps()
	base, err := x.Wire.Base(scaled(o.Budget), p)
	if err != nil {
		return o, "size overflow"
	}
	base = minInt(base, new(Int).Mul(lot, m.Lots))
	if ceiling := x.neutralBase[k]; ceiling != nil {
		base = minInt(base, ceiling)
	}
	if x.Pilot {
		one := mul(raw(lot), raw(p))
		lots := div(integer(x.MinUSD), one)
		count, rem := new(Int).QuoRem(lots.Num(), lots.Denom(), new(Int))
		if rem.Sign() > 0 {
			count.Add(count, big.NewInt(1))
		}
		need := new(Int).Mul(count, lot)
		if need.Cmp(base) > 0 {
			return o, "pilot budget"
		}
		base = need
	}
	usd, err := contract.MarkedUSD(base, p)
	if err != nil || raw(usd).Cmp(integer(x.MinUSD)) < 0 || raw(usd).Cmp(integer(x.MaxUSD)) > 0 {
		return o, "notional bounds"
	}
	request, err := contract.RequestUSD(base, p)
	if err != nil {
		return o, "request"
	}
	back, err := x.Wire.Base(request, p)
	if err != nil || back.Cmp(base) != 0 {
		return o, "inverse"
	}
	var id [16]byte
	binary.BigEndian.PutUint64(id[:8], uint64(x.Market))
	binary.BigEndian.PutUint64(id[8:], uint64(0xb0+k.Side)<<56|uint64(k.Level+1)<<48|x.Schedule.Generation)
	o.Base, o.USD = base, usd
	o.Wire = contract.PlaceOrderArgsP{MarketId: big.NewInt(int64(x.Market)), IsLong: bid, TimeInForce: 3, SizeUsd: request, LimitPrice: p, Leverage: new(Int).Set(unit), TriggerPrice: new(Int), AcceptablePrice: new(Int), CollateralAmount: new(Int), TakeProfitPrice: new(Int), StopLossPrice: new(Int), Deadline: uint64(x.deadline), Cloid: id}
	if !x.Check(o, x.Regime) {
		return o, "risk, OI or exit"
	}
	return o, ""
}
func minInt(a, b *Int) *Int {
	if a.Cmp(b) < 0 {
		return a
	}
	return b
}
