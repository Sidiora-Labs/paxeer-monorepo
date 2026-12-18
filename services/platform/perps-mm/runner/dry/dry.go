// Package dry reduces pinned public views. Its only outputs are journal records.
package dry

import (
	"encoding/json"
	"fmt"
	"math/big"
	"strconv"

	c "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/contract"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/quote"
	r "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/recorder"
	ref "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/reference"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/risk"
)

type Market struct {
	Config c.GetMarketConfigResultConfig
	Feed   c.FeedGetPricesResultValue
	Venue  c.GetMarkPriceDetailsResult
}
type View struct {
	Head      r.Head
	Account   c.GetAccountResultState
	Orders    []c.GetOrderDetailsResultDetails
	Positions []c.GetPositionDetailsResultDetails
	Markets   []Market
}
type Runner struct{ states [18]ref.State }

func ratio(n *big.Int) *big.Rat { return new(big.Rat).SetFrac(n, big.NewInt(c.Scale)) }
func encode(v any) string {
	b, err := json.Marshal(v)
	if err != nil {
		panic(err)
	}
	return string(b)
}
func (s *Runner) Decide(v View, clock r.Clock) []r.Record {
	now := clock.UTC / 1e6
	h := v.Head
	a := v.Account
	x := risk.Frame{Height: int64(h.Height), Hash: h.Hash, NowMS: now, ExpiresMS: now + 50, Epoch: "dry", Account: risk.Account{
		Collateral: risk.Raw(new(big.Int).Mul(a.Collateral, big.NewInt(c.USDPerCollateralUnit))), Available: risk.Raw(new(big.Int).Sub(a.EquityUsd, a.InitialMarginUsd))}}
	for _, o := range v.Orders {
		id := o.OrderId.String()
		x.Orders = append(x.Orders, risk.Order{ID: id, ConfirmedID: id, Market: int(o.MarketId.Int64()), Buy: o.IsLong, Base: risk.Raw(new(big.Int).Sub(o.SizeBase, o.FilledBase)), Limit: risk.Raw(o.LimitPrice), Leverage: risk.Raw(o.Leverage), DeadlineMS: int64(o.Deadline) * 1000, Reduce: o.ReduceOnly, Trigger: o.Status == 0})
	}
	records := []r.Record{{Clock: clock, Input: &r.Input{Source: "pinned public view", Sequence: h.Height, Raw: r.Fields{"view": encode(v)}}}}
	var proposal risk.Proposal
	var decisions []*r.Intent
	for i, m := range v.Markets {
		q := quote.Defaults(i)
		if q.Tier != quote.Shadow {
			q.Scale = 1
			q.Stage = 1
			q.Prefix = len(q.Grid)
			q.Transport.HeadMS = 200
			q.Transport.DecisionMS = 50
		}
		f, b, g := m.Feed, m.Venue, m.Config
		sym := g.Symbol
		session := ref.Session{Symbol: sym, Pull: true}
		chain := int64(h.Unix) * 1000
		frame := ref.Frame{Clock: ref.Clock{WallMS: now, ChainMS: chain, Height: h.Height, Hash: h.Hash}, Session: session,
			Feed:  ref.Aggregate{MS: int64(f.TimestampMs), Sequence: uint64(f.Height), FeedSymbol: "PERP_" + g.OracleSymbol + "_USDC", Reader: "1020", Index: ratio(f.IndexPrice), Mark: ratio(f.MarkPrice), Fresh: f.Fresh, Hash: h.Hash},
			Venue: ref.Venue{Hash: h.Hash, Reader: "1015", Symbol: sym, Enabled: g.Enabled, Fresh: b.Fresh, Index: ratio(b.IndexPrice), Mark: ratio(b.MarkPrice)}}
		// No independent book, verified calendars, unit conversion, source identities
		// or historical fit can be inferred from a keeper aggregate.
		var output ref.Output
		s.states[i], output = ref.Step(q.Reference, s.states[i], frame, ratio(g.TickSize), ref.History{}, ref.Controls{})
		rm := risk.Market{ID: i, Wire: q.Wire, Enabled: g.Enabled, LiveCap: risk.Raw(g.OiCapUsd)}
		rm.ApplyReference(output.Reference, session)
		rm.F = risk.Raw(f.IndexPrice)
		rm.Mark = risk.Raw(b.MarkPrice)
		for _, p := range v.Positions {
			if p.MarketId.Int64() == int64(i) {
				z := new(big.Int).Set(p.SizeBase)
				if !p.IsLong {
					z.Neg(z)
				}
				rm.Position = risk.Raw(new(big.Int).Add(rm.Position.Raw(), z))
			}
		}
		x.Markets = append(x.Markets, rm)
		tick, lot, _ := q.Wire.Steps()
		match := sym == q.Wire.Symbol && g.OracleSymbol == sym && tick.Cmp(g.TickSize) == 0 && lot.Cmp(g.LotSize) == 0
		plan := (quote.Neutral{}).Plan(q, quote.Frame{BlockMS: chain, NowMS: now, Output: output, Session: session, Position: rm.Position.Raw(), Verified: match})
		id := strconv.Itoa(i)
		intent := &r.Intent{Decision: h.Hash + "/" + id, Frame: h.Hash, Strategy: "neutral/dry", Market: sym, Fair: f.IndexPrice.String(), Action: "hold", Reasons: []string{}, Features: r.Fields{"age_ms": fmt.Sprint(now - int64(f.TimestampMs)), "reference": encode(output), "plan": encode(plan)}}
		gate := func(block bool, name string) {
			if block {
				intent.Reasons = append(intent.Reasons, name)
			}
		}
		gate(!match, "registry mismatch")
		gate(!g.Enabled, "disabled")
		gate(!b.Fresh || !f.Fresh, "keeper stale")
		gate(f.Sources == 0 || f.Height <= 0 || uint64(f.Height) > h.Height || f.IndexPrice.Sign() <= 0 || f.MarkPrice.Sign() <= 0 || b.MarkPrice.Sign() <= 0, "invalid prices or sources")
		gate(b.IndexPrice.Cmp(f.IndexPrice) != 0, "index mismatch")
		gate(int64(f.TimestampMs) > min(now, chain), "future")
		gate(max(now, chain)-int64(f.TimestampMs) >= q.Reference.AggregateAge.Trip, "aggregate age")
		gate(now-chain > q.Transport.DecisionMS, "decision late")
		gate(q.Tier == quote.Shadow, "shadow only")
		gate(true, "unverified session, provenance, conversion, independent book, history, exit and ownership")
		intent.Reasons = append(intent.Reasons, output.Reference.Events...)
		gate(plan.Pull, plan.Reason)
		var targets quote.Plan
		if match {
			targets = preview(q, m, v)
		}
		intent.Proposed = r.Fields{"flat_calm": encode(targets)}
		for _, o := range targets.Orders {
			proposal.Place = append(proposal.Place, risk.Order{Market: i, ID: fmt.Sprintf("%s/%d/%d", intent.Decision, o.Side, o.Level), Level: o.Level, Buy: o.Wire.IsLong, Base: risk.Raw(o.Base), Limit: risk.Raw(o.Wire.LimitPrice), Leverage: risk.Units(1), DeadlineMS: int64(o.Wire.Deadline) * 1000})
		}
		decisions = append(decisions, intent)
	}
	// Missing keeper state and account authority deliberately leave Complete false.
	veto := risk.Veto(risk.Defaults(), x, proposal)
	records = append(records, r.Record{Clock: clock, Portfolio: &r.Portfolio{Frame: h.Hash, Reserves: r.Fields{"frame": encode(x), "proposal": encode(proposal), "veto": encode(veto)}}})
	for _, d := range decisions {
		d.Stop = veto.Stop
		records = append(records, r.Record{Clock: clock, Intent: d})
	}
	for i, p := range proposal.Place {
		side := "ask"
		if p.Buy {
			side = "bid"
		}
		records = append(records, r.Record{Clock: clock, Intent: &r.Intent{Decision: p.ID, Frame: h.Hash, Market: v.Markets[p.Market].Config.Symbol, Fair: decisions[p.Market].Fair, Side: side, Level: uint64(p.Level), Strategy: "flat-calm sensitivity", Action: "veto", Stop: veto.Approved[i].Reason, Rounded: r.Fields{"base": p.Base.String(), "limit": p.Limit.String()}, Reasons: decisions[p.Market].Reasons}})
	}
	return records
}
