package quote

import (
	"cmp"
	"math/big"
	"math/rand"
	"slices"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/contract"
)

type Live struct {
	Order
	ID                       string
	Remaining                *Int
	PlacedFair               *Rat
	Pending, Unsafe, Changed bool
	// Replaces names the predecessor of a committed or pending successor.
	Replaces string
}
type Action string

const (
	Keep    Action = "keep"
	Cancel  Action = "cancel"
	Place   Action = "place"
	Replace Action = "replace"
)

type Change struct {
	Action     Action
	ID, Reason string
	Target     *Order
}

// Expectation uses queue-conditioned first-fill probability and conditional
// partial notional. Edge is already net of all shared costs.
type Expectation struct{ Probability, PartialUSD, NetBP *Rat }
type Pair struct {
	Keep, Replace                   Expectation
	PlaceUSD, CancelUSD, OverlapUSD *Rat
}

func (e Expectation) value() *Rat {
	if e.Probability == nil || e.Probability.Sign() < 0 || e.Probability.Cmp(integer(1)) > 0 || e.PartialUSD == nil || e.PartialUSD.Sign() < 0 || e.NetBP == nil {
		return nil
	}
	return div(mul(e.Probability, e.PartialUSD, e.NetBP), integer(10000))
}

// Replace iff the lower paired day-bootstrap bound of
// E[new] - E[old] - placement - cancellation - incremental overlap > threshold.
func (c Config) improves(days []Pair) bool {
	if len(days) == 0 {
		return false
	}
	delta := make([]*Rat, len(days))
	for i, p := range days {
		a, b := p.Keep.value(), p.Replace.value()
		if a == nil || b == nil {
			return false
		}
		for _, v := range []*Rat{p.PlaceUSD, p.CancelUSD, p.OverlapUSD} {
			if v == nil || v.Sign() < 0 {
				return false
			}
		}
		delta[i] = sub(b, add(a, p.PlaceUSD, p.CancelUSD, p.OverlapUSD))
	}
	rng := rand.New(rand.NewSource(c.Seed))
	threshold := mul(decimal(c.QueueMinUSD), integer(int64(len(days))))
	failures := 0
	for range c.Draws {
		sum := new(Rat)
		for range days {
			sum.Add(sum, delta[rng.Intn(len(days))])
		}
		if sum.Cmp(threshold) <= 0 {
			failures++
		}
	}
	return big.NewRat(int64(failures), int64(c.Draws)).Cmp(sub(integer(1), decimal(c.Confidence))) < 0
}

func zero(n *Int) bool { return n != nil && n.Sign() == 0 }
func (x *context) safe(l Live, t *Order) bool {
	w := l.Wire
	if t == nil || l.Unsafe || !validRaw(l.Remaining) || !validRaw(l.Base) || l.Remaining.Cmp(l.Base) > 0 || !validRaw(w.LimitPrice) || w.MarketId == nil || w.MarketId.Cmp(t.Wire.MarketId) != 0 || w.IsLong != t.Wire.IsLong || w.OrderType != 0 || w.TimeInForce != 3 || w.ReduceOnly || !validRaw(w.Leverage) || w.Leverage.Cmp(unit) != 0 || !zero(w.TriggerPrice) || !zero(w.AcceptablePrice) || !zero(w.CollateralAmount) || !zero(w.TakeProfitPrice) || !zero(w.StopLossPrice) || w.Deadline <= uint64(x.NowMS/1000) || w.Deadline > uint64(x.deadline) || x.crosses(l.Side, w.LimitPrice) {
		return false
	}
	tick, lot, _ := x.Wire.Steps()
	if l.ID == "" || w.Cloid == [16]byte{} || !validRaw(w.SizeUsd) {
		return false
	}
	admitted, err := x.Wire.Base(w.SizeUsd, w.LimitPrice)
	if err != nil || admitted.Cmp(l.Base) != 0 {
		return false
	}
	m := x.Mask(x.Regime, l.Key)
	if !m.Allowed || !validRaw(m.Lots) || l.Remaining.Cmp(new(Int).Mul(m.Lots, lot)) > 0 {
		return false
	}
	if new(Int).Mod(w.LimitPrice, tick).Sign() != 0 || new(Int).Mod(l.Remaining, lot).Sign() != 0 {
		return false
	}
	d := bp(sub(raw(w.LimitPrice), x.fair), x.fair)
	if l.Side == Bid {
		d.Neg(d)
	}
	if d.Sign() <= 0 || d.Cmp(decimal(x.Radius)) > 0 || d.Cmp(decimal(x.StageWidth)) < 0 {
		return false
	}
	o := l.Order
	o.Base = l.Remaining
	o.Distance = d
	usd, err := contract.MarkedUSD(l.Remaining, w.LimitPrice)
	if err != nil || raw(usd).Cmp(t.Budget) > 0 || raw(usd).Cmp(integer(x.MaxUSD)) > 0 || raw(usd).Cmp(integer(x.MinUSD)) < 0 {
		return false
	}
	o.USD = usd
	floor, ok := x.floor(o)
	return ok && d.Cmp(floor) >= 0 && x.Check(o, x.Regime)
}

// Revisit at max(|F/Fplaced-1|,|target-live|/F)*10000 >= max(tick bp,move*h)
// or remaining/original <= depletion. Identical orders keep their sequence.
func (x *context) review(l Live, t Order) bool {
	if t.Wire.LimitPrice.Cmp(l.Wire.LimitPrice) == 0 && l.Remaining.Cmp(t.Base) == 0 {
		return false
	}
	if l.Changed || !positive(l.PlacedFair) || new(Rat).SetFrac(l.Remaining, l.Base).Cmp(decimal(x.Depletion)) <= 0 {
		return true
	}
	change := high(bp(abs(sub(x.fair, l.PlacedFair)), l.PlacedFair), bp(abs(sub(raw(t.Wire.LimitPrice), raw(l.Wire.LimitPrice))), x.fair))
	return change.Cmp(high(bp(x.tick, x.fair), mul(decimal(x.Move[x.Regime]), x.Half))) >= 0
}

// Earlier deadlines first, with stable market, level and side ties.
func Renewals(live []Live) []Live {
	out := slices.Clone(live)
	slices.SortStableFunc(out, func(a, b Live) int {
		if d := cmp.Compare(a.Wire.Deadline, b.Wire.Deadline); d != 0 {
			return d
		}
		if a.Wire.MarketId != nil && b.Wire.MarketId != nil {
			if d := a.Wire.MarketId.Cmp(b.Wire.MarketId); d != 0 {
				return d
			}
		}
		return cmp.Or(cmp.Compare(a.Level, b.Level), cmp.Compare(a.Side, b.Side))
	})
	return out
}

func (x *context) diff() {
	targets := map[Key]*Order{}
	for i, o := range x.Orders {
		targets[o.Key] = &x.Orders[i]
	}
	live := Renewals(x.Live)
	t := x.Schedule
	actions := min(min(t.MarketMix, x.Transport.MarketRate)/2-t.MarketUsed, min(t.AccountMix, x.Transport.AccountRate)/2-t.AccountUsed)
	if t.MarketUsed < 0 || t.AccountUsed < 0 || actions <= 0 {
		x.Suppress = true
	}
	overlap := t.OverlapBusy || x.OrderBudget.Extra == 0
	confirmed := map[string]Key{}
	ids := map[string]bool{}
	for _, l := range live {
		ids[l.ID] = true
	}
	seen := map[Key]bool{}
	reserved := new(Int)
	holdStop := x.HoldEnded
	for _, l := range live {
		if l.Replaces != "" && ids[l.Replaces] {
			overlap = true
		}
		// Until reconciled even a revoked order consumes its reservation.
		if !validRaw(l.USD) {
			x.Suppress = true
		} else {
			reserved.Add(reserved, l.USD)
		}
		if !x.safe(l, targets[l.Key]) {
			holdStop = true
			seen[l.Key] = true
			continue
		}
		if !l.Pending && l.Replaces != "" && l.ID != l.Replaces {
			confirmed[l.Replaces] = l.Key
		}
		if l.Remaining.Cmp(l.Base) != 0 || int64(l.Wire.Deadline) <= x.NowMS/1000+x.Renew {
			holdStop = true
		}
		if int64(l.Wire.Deadline)*1000 <= t.FinishMS || int64(l.Wire.Deadline)*1000-x.NowMS < t.EmergencyMS {
			x.Suppress = true
		}
		seen[l.Key] = true
	}
	if x.HoldOnly && (holdStop || x.HoldStarted && len(live) != 2) {
		x.stop("single-use hold ended")
		return
	}
	slots := len(live)
	fits := func(o *Order) bool {
		return raw(new(Int).Add(reserved, o.USD)).Cmp(mul(integer(int64(x.OrderBudget.IMUSD)), decimal(x.Scale))) <= 0
	}
	for _, l := range live {
		o := targets[l.Key]
		change := Change{Action: Keep, ID: l.ID, Reason: "retain sequence"}
		switch {
		case !x.safe(l, o):
			change.Action = Cancel
			change.Reason = "unsafe or withdrawn level"
		case hasSuccessor(confirmed, l):
			change.Action = Cancel
			change.Reason = "safe successor confirmed"
		case l.Pending || x.HoldOnly:
			change.Reason = "await reconciliation"
		default:
			due := int64(l.Wire.Deadline) <= x.NowMS/1000+x.Renew
			review := x.review(l, *o)
			if due || review {
				change.Reason = "retain without queue evidence"
				horizon := min(x.QueueSec, int64(l.Wire.Deadline)-x.NowMS/1000-x.Renew)
				if due || x.Queue != nil && horizon > 0 && x.improves(x.Queue(l, *o, horizon)) {
					change.Reason = "defer unsafe overlap"
					if !overlap && !x.Suppress && actions > 0 && slots < x.OrderBudget.Normal+x.OrderBudget.Extra && fits(o) && l.Wire.Cloid != o.Wire.Cloid {
						change.Action = Replace
						change.Target = o
						change.Reason = "positive queue improvement"
						if due {
							change.Reason = "deadline renewal"
						}
						overlap = true
						actions--
						slots++
						reserved.Add(reserved, o.USD)
					}
				}
			}
		}
		x.Changes = append(x.Changes, change)
	}
	if x.HoldOnly && (x.HoldStarted || len(live) > 0 || actions < 2 || len(x.Orders) != 2 || x.OrderBudget.Normal < 2 || raw(new(Int).Add(x.Orders[0].USD, x.Orders[1].USD)).Cmp(mul(integer(int64(x.OrderBudget.IMUSD)), decimal(x.Scale))) > 0) {
		return
	}
	for i := range x.Orders {
		o := &x.Orders[i]
		if seen[o.Key] {
			continue
		}
		if x.Suppress || actions <= 0 || slots >= x.OrderBudget.Normal || !fits(o) {
			x.Omissions = append(x.Omissions, "schedule or order budget")
			continue
		}
		x.Changes = append(x.Changes, Change{Action: Place, Target: o, Reason: "missing level"})
		reserved.Add(reserved, o.USD)
		actions--
		slots++
	}
}

func hasSuccessor(confirmed map[string]Key, l Live) bool {
	k, ok := confirmed[l.ID]
	return ok && k == l.Key
}
