package quote

import (
	"fmt"
	"math/big"
	"testing"

	ref "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/reference"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/sim"
)

func number(s string) *Int {
	n, ok := new(Int).SetString(s, 10)
	if !ok {
		panic(s)
	}
	return n
}
func position(a *sim.Account) *Int {
	q := new(Int)
	for _, p := range a.Positions {
		if p.IsLong {
			q.Add(q, p.SizeBase.ToBig())
		} else {
			q.Sub(q, p.SizeBase.ToBig())
		}
	}
	return q
}
func scenario(id uint64, f Frame, event string) sim.Scenario {
	s := sim.Scenario{Accounts: map[string]string{"house": "100000", "flow": "100000"}, Markets: []uint64{id}}
	for i := int64(1); i <= 12; i++ {
		b := sim.Block{Height: i, TimeMS: f.NowMS + 1000*(i-1)}
		price := f.Output.Reference.F
		if event == "jump" && i >= 6 {
			price = mul(price, decimal(1.0001))
		}
		if event != "gap" || i < 6 {
			b.Prices = []sim.Price{{Market: id, Index: price.FloatString(8)}}
		}
		if event == "sweep" && i == 6 {
			b.Calls = []sim.Call{{Account: "flow", Op: "place", Market: id, Type: 4, TIF: 1, USD: "160"}}
		}
		s.Blocks = append(s.Blocks, b)
	}
	return s
}

func replay(t *testing.T, c Config, f Frame, event string, strategy Strategy, s sim.Scenario) sim.Result {
	id := uint64(c.Market)
	known := map[[16]byte]Live{}
	var latch ref.Latch
	result, err := sim.Replay(s, "house", 0, func(name string, obs sim.Frame) ([]sim.Call, error) {
		a, m := obs.Accounts[name], obs.Markets[id]
		f.Live = nil
		f.Position = position(a)
		for _, o := range obs.Orders {
			if o.Status != 1 || o.Account != a.Record.Address {
				continue
			}
			l, ok := known[o.Cloid]
			if !ok || o.SizeBase.ToBig().Cmp(l.Base) != 0 || o.LimitPrice.ToBig().Cmp(l.Wire.LimitPrice) != 0 {
				t.Fatal("unknown or inexact keeper order")
			}
			l.ID = o.ID.Dec()
			l.Remaining = new(Int).Sub(o.SizeBase.ToBig(), o.FilledBase.ToBig())
			f.Live = append(f.Live, l)
		}
		f.BestAsk = nil
		f.BestBid = nil
		if len(m.Asks) > 0 {
			f.BestAsk = number(m.Asks[0].Price)
		}
		if len(m.Bids) > 0 {
			f.BestBid = number(m.Bids[0].Price)
		}
		f.NowMS = obs.TimeMS
		f.BlockMS = obs.TimeMS
		f.Schedule.Generation = uint64(obs.Height)
		f.Schedule.Height = uint64(obs.Height)
		f.Schedule.InclusionMS = obs.TimeMS + 1000
		f.Schedule.FinishMS = obs.TimeMS + 2000
		f.Evidence.NextUpdateMS = obs.TimeMS + 1000
		r := &f.Output.Reference
		r.F = raw(m.State.IndexPrice.ToBig())
		r.K = r.F
		r.LatestK = r.F
		r.VenueMark = raw(m.State.MarkPrice.ToBig())
		r.Valid = m.State.Fresh && !obs.Paused && m.Config.Enabled
		if event == "gap" && obs.TimeMS-int64(m.State.PriceTimestampMs) >= c.Reference.AggregateAge.Trip {
			f.Output.Pull = true
		}
		if event == "close" && obs.Height >= 6 {
			f.Session.Status = ref.Closing
			f.Session.EndMS = obs.TimeMS + 120000
			f.Session.Pull = true
		}
		if event == "jump" && obs.Height >= 6 {
			f.Output.Volatility.V = .0001
			f.Output.Volatility.Ratio = 3
		}
		latch, f.Output.Transition = ref.Advance(c.Reference, latch, ref.Signal{MS: obs.TimeMS, Fresh: r.Valid, Reconciled: true, Ratio: f.Output.Volatility.Ratio})
		p := strategy.Plan(c, f)
		_, neutral := strategy.(Neutral)
		var sides [2]int
		for _, o := range p.Orders {
			sides[o.Side]++
			if o.Distance.Cmp(o.Floor) < 0 || o.Distance.Cmp(decimal(c.Radius)) > 0 || neutral && sides[o.Side] > c.Levels[p.Regime] {
				t.Fatal("invalid ladder", o)
			}
		}
		var calls []sim.Call
		for _, ch := range p.Changes {
			switch ch.Action {
			case Cancel:
				calls = append(calls, sim.Call{Op: "cancel", ID: ch.ID})
			case Place, Replace:
				o := ch.Target
				w := o.Wire
				known[w.Cloid] = Live{Order: *o, PlacedFair: r.F, Replaces: ch.ID}
				calls = append(calls, sim.Call{Op: "place", Market: id, Buy: w.IsLong, TIF: w.TimeInForce, Deadline: w.Deadline, Cloid: string(w.Cloid[:]), USD: raw(w.SizeUsd).FloatString(18), Limit: raw(w.LimitPrice).FloatString(18)})
			}
		}
		return calls, nil
	})
	if err != nil {
		t.Fatal(err)
	}
	return result
}

func score(t *testing.T, c Config, event, policy string, r sim.Result) {
	var depth [5]Rat
	both, fills := 0, 0
	edge, fees, carry := new(Rat), new(Rat), new(Rat)
	var lastF *Rat
	q := new(Rat)
	for i, b := range r.Blocks {
		m := b.Markets[uint64(c.Market)]
		fair := raw(m.State.IndexPrice.ToBig())
		if i > 0 {
			carry.Add(carry, mul(q, sub(fair, lastF)))
		}
		for _, receipt := range b.Receipts {
			if receipt.Error != "" || receipt.Revert != "" {
				if c.Tier == Shadow && receipt.Call.Account == "flow" {
					continue
				}
				t.Fatal(receipt.Error, receipt.Revert, receipt.Call.Op)
			}
			for _, e := range receipt.Events {
				if e.Name == "Fill" {
					fills++
					price := raw(number(e.Args["price"]))
					base := raw(number(e.Args["sizeBase"]))
					if e.Args["takerIsLong"] == "true" {
						base.Neg(base)
					}
					edge.Add(edge, mul(base, sub(lastF, price)))
					fees.Add(fees, raw(number(e.Args["makerFeeUsd"])))
				}
			}
		}
		q = raw(position(b.Accounts["house"]))
		lastF = fair
		if len(m.Bids) > 0 && len(m.Asks) > 0 {
			both++
			if number(m.Bids[0].Price).Cmp(number(m.Asks[0].Price)) >= 0 {
				t.Fatal("crossed")
			}
		}
		if i > 0 && event == "calm" && c.Tier != Shadow && (len(m.Bids) == 0 || len(m.Asks) == 0) {
			t.Fatal("routine gap", i)
		}
		for _, side := range [][]sim.Level{m.Bids, m.Asks} {
			if policy == "neutral" && len(side) > c.Levels[0] {
				t.Fatal("too many levels")
			}
			for _, l := range side {
				price := raw(number(l.Price))
				d := bp(abs(sub(price, fair)), fair)
				if policy == "neutral" && d.Cmp(decimal(7.1)) < 0 {
					t.Fatal("floor", d)
				}
				for j, band := range []int64{10, 25, 50, 100, 200} {
					if d.Cmp(integer(band)) <= 0 {
						depth[j].Add(&depth[j], mul(price, raw(number(l.Base))))
					}
				}
			}
		}
	}
	if c.Tier != Shadow && (both == 0 || event == "sweep" && fills == 0) {
		t.Fatal("empty proof", both, fills)
	}
	if c.Tier == Shadow && both != 0 {
		t.Fatal("shadow")
	}
	last := r.Blocks[len(r.Blocks)-1].Markets[uint64(c.Market)]
	if (event == "gap" || event == "close") && len(last.Bids)+len(last.Asks) > 0 {
		t.Fatal("failed pull")
	}
	row := fmt.Sprintf("|%s|%s|%s|%d", c.Wire.Symbol, event, policy, both*1000)
	for j := range depth {
		row += "|" + div(&depth[j], big.NewRat(24, 1)).FloatString(2)
	}
	t.Logf("%s|%d|%s|%s|%s|%s|%s|", row, fills, q.FloatString(5), edge.FloatString(6), carry.FloatString(6), fees.FloatString(6), sub(add(edge, carry), fees).FloatString(6))
}

func TestSimulator(t *testing.T) {
	for _, row := range []struct {
		id    int
		price int64
	}{{0, 60000}, {2, 150}, {5, 250}, {15, 1}, {11, 1}} {
		c, f := fixture(row.id, row.price)
		for _, event := range []string{"calm", "jump", "sweep", "gap", "close"} {
			s := scenario(uint64(row.id), f, event)
			for _, p := range []struct {
				name   string
				policy Strategy
			}{{"neutral", Neutral{}}, {"incumbent", Incumbent{}}} {
				t.Run(c.Wire.Symbol+"/"+event+"/"+p.name, func(t *testing.T) { score(t, c, event, p.name, replay(t, c, f, event, p.policy, s)) })
			}
		}
	}
}

// Force a real renewal inside the short trace. The incumbent comparison uses
// the unmodified lifetime. Only this continuity test shortens it.
func TestKeeperRenewal(t *testing.T) {
	c, f := fixture(0, 60000)
	c.TTL = 15
	c.QueueSec = 15
	c.Prefix = 1
	r := replay(t, c, f, "calm", Neutral{}, scenario(0, f, "calm"))
	overlaps, cancels := 0, 0
	for i, b := range r.Blocks {
		if i == 0 {
			continue
		}
		m := b.Markets[0]
		if len(m.Bids) != 1 || len(m.Asks) != 1 {
			t.Fatal("lost coverage")
		}
		n := len(m.Bids[0].Orders) + len(m.Asks[0].Orders)
		if n > 3 {
			t.Fatal("multiple overlaps")
		}
		if n == 3 {
			overlaps++
		}
		for _, receipt := range b.Receipts {
			if receipt.Error != "" || receipt.Revert != "" {
				t.Fatal(receipt.Error, receipt.Revert)
			}
			if receipt.Call.Op == "cancel" {
				cancels++
			}
		}
	}
	if overlaps < 2 || cancels < 2 {
		t.Fatal("renewal missing", overlaps, cancels)
	}
}
