package dry

import (
	c "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/contract"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/quote"
	ref "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/reference"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/risk"
	"math/big"
)

// preview asks what a flat, newly enrolled account would target at the
// observed index under the offline calm profile. Never feed these assumptions
// back to the validity reducer or count a candidate as an approval.
func preview(q quote.Config, m Market, v View) quote.Plan {
	f := m.Feed.IndexPrice
	if q.Tier == quote.Shadow || f.Sign() <= 0 || !m.Config.Enabled || !m.Feed.Fresh || !m.Venue.Fresh || m.Venue.IndexPrice.Cmp(f) != 0 {
		return quote.Plan{Pull: true, Reason: "unsupported or stale"}
	}
	now := int64(v.Head.Unix) * 1000
	fair := ratio(f)
	cap := risk.Units(int64(q.RiskUSD)).Raw()
	units := new(big.Int).Quo(new(big.Int).Mul(cap, big.NewInt(c.Scale)), f)
	_, lot, _ := q.Wire.Steps()
	x := quote.Frame{
		BlockMS: now, NowMS: now, Verified: true, Settled: true,
		Output:   ref.Output{Reference: ref.Result{F: fair, VenueMark: ratio(m.Venue.MarkPrice), K: fair, LatestK: fair, Valid: true}, Volatility: ref.Estimate{V: .0001, Ratio: 1, Ready: true}},
		Session:  ref.Session{Symbol: q.Wire.Symbol, Status: ref.Open, StartMS: 1, EndMS: 1 << 62},
		Position: new(big.Int), Heff: cap, UnitCap: units, Capital: risk.Units(100000).Raw(),
		Schedule: quote.Schedule{Height: v.Head.Height, Generation: v.Head.Height, InclusionMS: now + 400, FinishMS: now + 800, EmergencyMS: 6000, MarketMix: 8, AccountMix: 60},
		Evidence: quote.Evidence{DelaySec: .4, ExitSec: 20, CadenceMS: 400, SpreadMedianBP: 1, ValidUntilMS: now + 1000, NextUpdateMS: now + 400, Cost: func(quote.Order, ref.Regime, bool) (quote.Charges, bool) {
			return quote.Charges{Spread: .25, Impact: .25, Gas: .1, Carry: .1, Adverse: .25}, true
		}},
		Mask: func(ref.Regime, quote.Key) quote.Mask {
			return quote.Mask{Allowed: true, Lots: new(big.Int).Quo(units, lot), Multiplier: 1}
		},
		Check: func(o quote.Order, _ ref.Regime) bool { return o.Base.Cmp(units) <= 0 },
	}
	for _, o := range v.Orders {
		if o.MarketId.Cmp(m.Config.MarketId) != 0 || o.Status != 1 {
			continue
		}
		if o.IsLong && (x.BestBid == nil || o.LimitPrice.Cmp(x.BestBid) > 0) {
			x.BestBid = o.LimitPrice
		}
		if !o.IsLong && (x.BestAsk == nil || o.LimitPrice.Cmp(x.BestAsk) < 0) {
			x.BestAsk = o.LimitPrice
		}
	}
	return (quote.Neutral{}).Plan(q, x)
}
