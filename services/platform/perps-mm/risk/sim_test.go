package risk

import (
	"fmt"
	"math/big"
	"math/rand"
	"strings"
	"testing"

	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/perps/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/contract"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/sim"
)

func decimal(a Amount) string {
	return strings.TrimRight(strings.TrimRight(new(big.Rat).SetFrac(a.Raw(), Units(1).Raw()).FloatString(18), "0"), ".")
}

// Rehydrate the account after each committed block. The strategy never sees
// the generated future takers. Depth and cost evidence are fixture inputs.
func observed(t *testing.T, s sim.Frame, cap Amount) Frame {
	t.Helper()
	f := frame(0)
	f.NowMS = s.TimeMS
	f.ExpiresMS = s.TimeMS + 1000
	f.Height = s.Height
	f.Hash = fmt.Sprint("sim-", s.Height)
	h := s.Accounts["house"]
	v := s.Markets[0]
	a, m := &f.Account, &f.Markets[0]
	a.Collateral = Raw(h.Record.Collateral.ToBig()).mul(integer(contract.USDPerCollateralUnit))
	a.Deficit = Raw(h.Record.DeficitUsd.ToBig())
	a.Unrealized = Raw(h.Margin.Equity.BigInt()).sub(a.Collateral).add(a.Deficit)
	a.PositiveGains = hi(zero, a.Unrealized)
	a.Economic = Raw(h.Margin.Equity.BigInt()).sub(Units(110000))
	a.Available = Raw(h.Margin.Equity.BigInt()).sub(Raw(h.Margin.InitialMargin.BigInt()))
	m.FrozenUnits = cap
	m.Mark = Raw(v.State.MarkPrice.ToBig())
	m.F = Raw(v.State.IndexPrice.ToBig())
	m.OILong = Raw(v.OI.LongUsd.ToBig())
	m.OIShort = Raw(v.OI.ShortUsd.ToBig())
	m.LongBase = Raw(v.OI.LongBase.ToBig())
	m.ShortBase = Raw(v.OI.ShortBase.ToBig())
	tiers, err := types.TiersFor(v.Config)
	if err != nil {
		t.Fatal(err)
	}
	m.Tiers = nil
	for _, r := range tiers {
		m.Tiers = append(m.Tiers, MarginTier{Raw(r.LowerBoundUsd.BigInt()), Raw(r.DeductionUsd.BigInt()), int64(r.MaintenanceBps), int64(r.MaxLeverage)})
	}
	for _, p := range h.Positions {
		m.Position = Raw(p.SizeBase.ToBig())
		if !p.IsLong {
			m.Position = m.Position.neg()
		}
		m.Leverage = Raw(p.Leverage.ToBig())
	}
	for _, o := range s.Orders {
		if o.Account != h.Record.Address || o.Status > types.OrderStatusResting {
			continue
		}
		f.Orders = append(f.Orders, Order{ID: o.ID.Dec(), ConfirmedID: o.ID.Dec(), Buy: o.IsLong, Base: Raw(o.SizeBase.ToBig()).sub(Raw(o.FilledBase.ToBig())), Limit: Raw(o.LimitPrice.ToBig()), Leverage: Raw(o.Leverage.ToBig())})
	}
	return f
}

func runBook(t *testing.T, q Proposal, cap Amount, takers []sim.Call, guard bool) (breach bool, prefixes int) {
	t.Helper()
	const start = 1800000000000
	b := sim.Block{Height: 1, TimeMS: start, Prices: []sim.Price{{Index: "100"}}}
	s := sim.Scenario{Accounts: map[string]string{"house": "110000", "flow": "100000"}, Blocks: []sim.Block{b}}
	driver, err := sim.New(s)
	if err != nil {
		t.Fatal(err)
	}
	snap, err := driver.Step(b)
	if err != nil {
		t.Fatal(err)
	}
	f := observed(t, snap, cap)
	approved := Veto(Defaults(), f, q)
	var calls []sim.Call
	for i, o := range q.Place {
		base := o.Base
		if guard {
			base = approved.Approved[i].Base
		}
		if base.sign() == 0 {
			continue
		}
		calls = append(calls, sim.Call{Op: "place", Account: "house", Buy: o.Buy, Limit: decimal(o.Limit), USD: decimal(base.value(o.Limit)), Cloid: o.ID, TIF: 3, Deadline: uint64(o.DeadlineMS / 1000)})
	}
	if len(calls) < 2 {
		t.Fatalf("empty proof %+v", approved)
	}
	for i := -1; i < len(takers); i++ {
		if i >= 0 {
			calls = []sim.Call{takers[i]}
		}
		b.Height++
		b.TimeMS += 400
		b.Calls = calls
		snap, err = driver.Step(b)
		if err != nil {
			t.Fatal(err)
		}
		for _, e := range snap.Diagnostics {
			if e.Name == "perps_endblock_error" {
				t.Fatal(e)
			}
		}
		filled := false
		for _, r := range snap.Receipts {
			if i < 0 && r.Error != "" {
				t.Fatalf("house refused %s %+v", r.Error, r.Call)
			}
			for _, e := range r.Events {
				if e.Name == "Fill" {
					filled = true
				}
			}
		}
		f = observed(t, snap, cap)
		p := must(t, f)
		x := p.Markets[0]
		if filled {
			prefixes++
		}
		if x.Q.abs().cmp(cap) > 0 {
			breach = true
		}
		if !guard {
			continue
		}
		if x.Q.abs().cmp(cap) > 0 || x.atCap() || x.OI.cmp(x.OIcap) >= 0 || p.Stress.Insolvent || len(p.Stress.Violations) > 0 || p.IM.cmp(Raw(snap.Accounts["house"].Margin.InitialMargin.BigInt())) < 0 || p.MM.cmp(Raw(snap.Accounts["house"].Margin.MaintenanceMargin.BigInt())) < 0 {
			t.Fatalf("prefix %d breached q=%s cap=%s, stress=%v", i, x.Q, cap, p.Stress.Violations)
		}
		for _, rule := range Controls(Defaults(), f, p)[0].Rules {
			switch rule.Reason {
			case "filled", "inventory", "urgent exit", "reconcile survivors":
			default:
				t.Fatalf("unexpected constraint at prefix %d %+v", i, rule)
			}
		}
	}
	return
}

func TestKeeperPrefixes(t *testing.T) {
	rng := rand.New(rand.NewSource(125))
	total := 0
	for k := 0; k < 32; k++ {
		var q Proposal
		levels := 1 + rng.Intn(4)
		for level := 0; level < levels; level++ {
			for _, buy := range []bool{true, false} {
				o := order(fmt.Sprintf("m%d%t", level, buy), buy, Units(1).bp(2000+int64(rng.Intn(70))*100))
				o.Level = level
				offset := int64(1 + level*4 + rng.Intn(4))
				if buy {
					offset = -offset
				}
				o.Limit = Units(100).add(Units(offset).floor(integer(10)))
				q.Place = append(q.Place, o)
			}
		}
		var flow []sim.Call
		for j := 0; j < 8; j++ {
			flow = append(flow, sim.Call{Account: "flow", Op: "place", Type: 4, TIF: 1, USD: fmt.Sprint(10 + rng.Intn(35)), Buy: rng.Intn(2) == 0})
		}
		bad, n := runBook(t, q, Units(1).bp(6000+int64(rng.Intn(16000))), flow, true)
		if bad || n == 0 {
			t.Fatalf("book %d breach=%v fills=%d", k, bad, n)
		}
		total += n
	}
	t.Logf("32 randomized books, %d committed fill prefixes", total)
}

func TestKeeperSameFlow(t *testing.T) {
	q := pair(Units(1))
	q.Place[0].Limit = Units(999).floor(integer(10))
	q.Place[1].Limit = Units(1001).floor(integer(10))
	flow := []sim.Call{{Op: "place", Account: "flow", Type: 4, TIF: 1, USD: "75"}}
	cap := Units(1).bp(5000)
	for _, guard := range []bool{false, true} {
		bad, n := runBook(t, q, cap, flow, guard)
		t.Logf("guard=%v unit breach=%v fill prefixes=%d", guard, bad, n)
		if bad == guard || n != 1 {
			t.Fatal("missing differential")
		}
	}
}
