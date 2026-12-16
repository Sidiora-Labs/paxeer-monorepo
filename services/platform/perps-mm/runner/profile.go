// Package runner integrates the offline BTC house. There is no network adapter.
package runner

import (
	"fmt"
	"math/big"
	"time"

	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/perps/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/contract"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/quote"
	ref "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/reference"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/risk"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/sender"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/sim"
)

// Config is a synthetic register, never evidence of measured live capacity.
type Config struct {
	Sender                                                  sender.Config
	Quote                                                   quote.Config
	Risk                                                    risk.Config
	ObservationMS, ComputeMS                                int64
	InclusionExtra                                          int
	Capital, Depth, Exit, ExitBudget, GasUSD, GasReserveWei int64
	Gas                                                     uint64
	Wei                                                     int64
	EntryPPM, ExitPPM, HorizonMS, Slots                     int64
	Floor, Baseline, DelaySec, ExitSec, SpreadBP            float64
	Costs                                                   quote.Charges
}

func Defaults() Config {
	s := sender.Defaults(400 * time.Millisecond)
	s.Account = sender.Capacity{Mixed: 60000, Cancel: 2500, Burst: 13, Tail: 800 * time.Millisecond}
	s.Markets = map[uint64]sender.Capacity{0: {Mixed: 8000, Cancel: 2500, Burst: 13, Tail: 800 * time.Millisecond}}
	q := quote.Defaults(0)
	q.Scale = 1
	q.Stage = 1
	q.Prefix = 1
	q.Transport.HeadMS = 400
	q.Transport.DecisionMS = 100
	return Config{Sender: s, Quote: q, Risk: risk.Defaults(), ObservationMS: 10, ComputeMS: 10, Capital: 100000, Depth: 2000000, Exit: 100000, ExitBudget: 100, GasUSD: 1, GasReserveWei: 1000000000, Gas: 300000, Wei: 2, EntryPPM: 150, ExitPPM: 450, HorizonMS: 30000, Slots: 1000, Floor: .00001, Baseline: .0001, DelaySec: .4, ExitSec: 20, SpreadBP: 1, Costs: quote.Charges{Spread: .25, Impact: .25, Gas: .1, Carry: .1, Adverse: .25}}
}

func number(s string) *big.Int {
	n, ok := new(big.Int).SetString(s, 10)
	if !ok {
		panic("non-integer keeper amount")
	}
	return n
}
func usd(n *big.Int) *big.Rat    { return new(big.Rat).SetFrac(n, big.NewInt(contract.Scale)) }
func rat(n int64) *big.Rat       { return big.NewRat(n, 1) }
func sub(a, b *big.Int) *big.Int { return new(big.Int).Sub(a, b) }
func position(a *sim.Account) *big.Int {
	n := new(big.Int)
	for _, p := range a.Positions {
		if p.IsLong {
			n.Add(n, p.SizeBase.ToBig())
		} else {
			n.Sub(n, p.SizeBase.ToBig())
		}
	}
	return n
}
func (c Config) history(ms int64) ref.History {
	return ref.History{Symbol: "BTC", UTC: ms / ref.DayMS * ref.DayMS, AggregateMS: float64(c.Sender.Head.Milliseconds()), Floor: c.Floor, Baseline: c.Baseline, CadenceMS: map[string]float64{"B": float64(c.Sender.Head.Milliseconds())}, SpreadBP: map[string]*big.Rat{"B": rat(2)}, Complete: true}
}
func (c Config) reference(b sender.Block, prev ref.State) (ref.State, ref.Output, ref.Session) {
	f := b.Frame
	m := f.Markets[0]
	ms := f.TimeMS
	ts := int64(m.State.PriceTimestampMs)
	p, mark := usd(m.State.IndexPrice.ToBig()), usd(m.State.MarkPrice.ToBig())
	u := ref.Conversion{Verified: true, Multiplier: rat(1), USDLPerQuote: rat(1)}
	h := uint64(f.Height)
	session := ref.Session{Symbol: "BTC", Status: ref.Open, StartMS: 1, EndMS: 1 << 62}
	x := ref.Frame{Clock: ref.Clock{WallMS: ms + c.ObservationMS, ChainMS: ms, Height: h, Hash: b.Hash},
		Feed:  ref.Aggregate{MS: ts, Sequence: h, FeedSymbol: "PERP_BTC_USDC", Reader: "feed", Sources: []string{"A"}, Index: p, Mark: mark, Units: u, Fresh: m.State.Fresh, Quorum: true, Required: 1, Hash: b.Hash},
		Venue: ref.Venue{Hash: b.Hash, Reader: "keeper", Symbol: "BTC", Enabled: m.Config.Enabled && !f.Paused, Fresh: m.State.Fresh, Index: p, Mark: mark}, Session: session,
		Checks: []ref.Book{{Symbol: "BTC", Reader: "check", Upstream: "B", MS: ts, Units: u, Bids: []ref.Level{{Price: new(big.Rat).Sub(p, rat(1)), Size: rat(1)}}, Asks: []ref.Level{{Price: new(big.Rat).Add(p, rat(1)), Size: rat(1)}}, Accessible: true}}}
	tick, _, _ := c.Quote.Wire.Steps()
	cfg := c.Quote.Reference
	// Seed only the synthetic experiment with a flat trailing window.
	if h == 1 {
		for t := ts - cfg.LongMS; t < ts; t += c.Sender.Head.Milliseconds() {
			prev.Series, _ = ref.Observe(cfg, prev.Series, t, 1, p, usd(tick), c.history(t))
		}
		prev.HealthySinceMS = ts - cfg.ResumeMS
		prev.Cursor.Clock.WallMS = ts - c.Sender.Head.Milliseconds()
	}
	next, o := ref.Step(cfg, prev, x, usd(tick), c.history(ms+c.ObservationMS), ref.Controls{Reconciled: true, Cleared: true})
	return next, o, session
}

func (c Config) portfolio(b sender.Block, s sender.State, r ref.Result, session ref.Session, opening *big.Int) (risk.Frame, error) {
	f := b.Frame
	h := f.Accounts["house"]
	v := f.Markets[0]
	if v.State.IndexPrice.IsZero() {
		return risk.Frame{}, fmt.Errorf("missing index")
	}
	eq := h.Margin.Equity.BigInt()
	capital := risk.Units(c.Capital)
	a := risk.Account{Collateral: risk.Raw(new(big.Int).Mul(h.Record.Collateral.ToBig(), big.NewInt(contract.USDPerCollateralUnit))), Deficit: risk.Raw(h.Record.DeficitUsd.ToBig()), Available: risk.Raw(sub(eq, h.Margin.InitialMargin.BigInt())), Allocation: capital, Original: capital, DayOpen: capital, DayMinimum: capital, Valued: true, Distinct: true, Reconciled: s.Head == b.Hash, Durable: true, Writer: s.Epoch > 0, Clocks: true, WithdrawalSafe: true, MaxOrders: int(c.Slots), Paused: f.Paused}
	a.Unrealized = risk.Raw(new(big.Int).Add(sub(eq, a.Collateral.Raw()), a.Deficit.Raw()))
	if a.Unrealized.Raw().Sign() > 0 {
		a.PositiveGains = a.Unrealized
	}
	a.Economic = risk.Raw(sub(eq, opening))
	m := risk.Market{Wire: c.Quote.Wire, Enabled: v.Config.Enabled, Enforced: true, Evidence: true, MinUSD: risk.Units(c.Quote.MinUSD), MaxUSD: risk.Units(c.Quote.MaxUSD), Leverage: risk.Units(1), Depth: risk.Units(c.Depth), HistoricalDepth: risk.Units(c.Depth), Exit: risk.Units(c.Exit), HistoricalExit: risk.Units(c.Exit), FrozenUnits: risk.Raw(new(big.Int).Quo(new(big.Int).Mul(risk.Units(int64(c.Quote.RiskUSD)).Raw(), big.NewInt(contract.Scale)), v.State.IndexPrice.ToBig())), LiveCap: risk.Raw(number(v.Cap)), EntryPPM: c.EntryPPM, ExitPPM: c.ExitPPM, HorizonMS: c.HorizonMS, NextCovered: true, StageBP: 10000, ExitBudget: risk.Units(c.ExitBudget), Position: risk.Raw(position(h)), OILong: risk.Raw(v.OI.LongUsd.ToBig()), OIShort: risk.Raw(v.OI.ShortUsd.ToBig()), LongBase: risk.Raw(v.OI.LongBase.ToBig()), ShortBase: risk.Raw(v.OI.ShortBase.ToBig())}
	m.ApplyReference(r, session)
	tiers, err := types.TiersFor(v.Config)
	if err != nil {
		return risk.Frame{}, err
	}
	for _, t := range tiers {
		m.Tiers = append(m.Tiers, risk.MarginTier{Lower: risk.Raw(t.LowerBoundUsd.BigInt()), Deduction: risk.Raw(t.DeductionUsd.BigInt()), MaintenanceBP: int64(t.MaintenanceBps), MaxLeverage: int64(t.MaxLeverage)})
	}
	now := f.TimeMS + c.ObservationMS
	x := risk.Frame{Hash: b.Hash, Height: f.Height, Epoch: fmt.Sprint(s.Epoch), NowMS: now, ExpiresMS: now + c.Sender.Decision.Milliseconds(), Complete: true, Approved: true, ExitApproved: true, Account: a, Markets: []risk.Market{m}}
	for _, tx := range s.Transactions {
		if tx.Request.Method != sender.Place {
			continue
		}
		o := s.Orders[tx.Client.String()]
		if o.Reserved() {
			x.Orders = append(x.Orders, risk.Order{ID: o.Client.String(), ConfirmedID: o.ID, Buy: o.Buy, Base: risk.Raw(sub(number(o.Base), number(o.Filled))), Limit: risk.Raw(number(o.Limit)), Leverage: risk.Units(1), DeadlineMS: int64(o.Deadline) * 1000})
		}
	}
	return x, nil
}
