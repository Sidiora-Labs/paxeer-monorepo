package quote

import (
	"encoding/json"
	"math"
	"math/big"
	"testing"

	ref "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/reference"
)

func fixture(id int, price int64) (Config, Frame) {
	c := Defaults(id)
	if c.Tier != Shadow {
		c.Scale = 1
		c.Stage = 1
		c.Prefix = len(c.Grid)
		c.Transport.HeadMS = 1000
		c.Transport.DecisionMS = 100
	}
	now := int64(1800000100000)
	p := integer(price)
	return c, Frame{
		BlockMS: now, NowMS: now, Verified: true, Settled: true,
		Session:  ref.Session{Symbol: c.Wire.Symbol, Status: ref.Open, StartMS: 1, EndMS: math.MaxInt64},
		Output:   ref.Output{Reference: ref.Result{Valid: true, F: p, VenueMark: p, K: p, LatestK: p}, Volatility: ref.Estimate{Ready: true, V: .00001, Ratio: 1}},
		Schedule: Schedule{Height: 2, Generation: 2, InclusionMS: now + 1000, FinishMS: now + 2000, EmergencyMS: 4000, MarketMix: 8, AccountMix: 60},
		Evidence: Evidence{DelaySec: .25, ExitSec: 20, CadenceMS: 1000, SpreadMedianBP: 1, ValidUntilMS: now + dayMS, NextUpdateMS: now + 1000, Cost: func(Order, ref.Regime, bool) (Charges, bool) { return Charges{}, true }},
		Position: new(Int), Heff: scaled(integer(int64(c.RiskUSD))), UnitCap: scaled(integer(100000)), Capital: scaled(integer(100000)),
		Mask: func(ref.Regime, Key) Mask { return Mask{true, big.NewInt(10000000), 1} }, Check: func(Order, ref.Regime) bool { return true },
	}
}
func equal(t *testing.T, got *Rat, want string) {
	t.Helper()
	r, ok := new(Rat).SetString(want)
	if !ok || got == nil || got.Cmp(r) != 0 {
		t.Fatalf("got %v want %s", got, want)
	}
}
func TestRegister(t *testing.T) {
	for i, tier := range []Tier{"M", "M", "A", "A", "A", "S", "S", "S", "S", "S", "S", "N", "N", "A", "A", "T", "T", "A"} {
		c := Defaults(i)
		t.Run(c.Wire.Symbol, func(t *testing.T) {
			data, _ := json.Marshal(c)
			loaded, err := Load(data)
			if err != nil || loaded.Tier != tier || loaded.Stage != 0 || loaded.Lean {
				t.Fatal(err)
			}
		})
	}
	if _, err := Load([]byte("{}")); err == nil {
		t.Fatal("accepted incomplete")
	}
	for name, edit := range map[string]func(*Config){
		"id": func(c *Config) { c.Market = 18 }, "calendar": func(c *Config) { c.Calendar = "" }, "grid": func(c *Config) { c.Grid[1] = 9 }, "clip": func(c *Config) { c.Clip[4]++ },
		"radius": func(c *Config) { c.Radius = 169 }, "width": func(c *Config) { c.StageWidth = 8 }, "prefix": func(c *Config) { c.Prefix = 6 }, "stage": func(c *Config) { c.Stage = .3 }, "pilot": func(c *Config) { c.Pilot = true }, "hold": func(c *Config) { c.HoldOnly = true }, "scale": func(c *Config) { c.Scale = 11 },
		"wire": func(c *Config) { c.Fixed.PostOnly = 1 }, "minimum": func(c *Config) { c.MinUSD = 0 }, "risk": func(c *Config) { c.RiskUSD++ }, "budget": func(c *Config) { c.OrderBudget.Extra++ }, "transport": func(c *Config) { c.Transport.HeadMS = 0 }, "drain": func(c *Config) { c.Transport.DrainMS++ }, "reference": func(c *Config) { c.Reference.AggregateAge.Warn = 2500 },
		"widthGuard": func(c *Config) { c.WidthGuard.Warn = 0 }, "levels": func(c *Config) { c.Levels[0] = 6 }, "disorder": func(c *Config) { c.Mult[3] = 1 }, "size": func(c *Config) { c.Size[1] = 1.1 }, "confidence": func(c *Config) { c.Confidence = 1 }, "fees": func(c *Config) { c.MakerBP = -1 }, "delay": func(c *Config) { c.DelayPercentile = .98 }, "sigma": func(c *Config) { c.SigmaGuard = 1 }, "update": func(c *Config) { c.UpdateDelay = 1 }, "horizon": func(c *Config) { c.Fixed.Tau0Sec = 0 }, "skew": func(c *Config) { c.SkewCap = .76 },
		"error": func(c *Config) { c.LeanError = 1 }, "gain": func(c *Config) { c.Gain = .6 }, "cap": func(c *Config) { c.LeanCap[2] = .1 }, "leanRisk": func(c *Config) { c.LeanRisk[2] = .1 }, "move": func(c *Config) { c.Move[0] = 0 }, "queue": func(c *Config) { c.QueueSec = 31 }, "depletion": func(c *Config) { c.Depletion = -1 }, "ttl": func(c *Config) { c.TTL = 31 }, "renew": func(c *Config) { c.Renew = 7 }, "fund": func(c *Config) { c.FundSize = .6 }, "bootstrap": func(c *Config) { c.Draws = 999 }, "exit": func(c *Config) { c.ExitBP++ },
	} {
		t.Run(name, func(t *testing.T) {
			c, _ := fixture(0, 60000)
			edit(&c)
			data, _ := json.Marshal(c)
			if _, err := Load(data); err == nil {
				t.Fatal("accepted")
			}
		})
	}
}
func TestBTC(t *testing.T) {
	c, f := fixture(0, 60000)
	p := Neutral{}.Plan(c, f)
	if len(p.Orders) != 10 || len(p.Changes) != 4 {
		t.Fatal(p)
	}
	b := p.Orders[0]
	equal(t, b.Distance, "9")
	equal(t, raw(b.Wire.LimitPrice), "59946")
	equal(t, raw(b.Base), "0.00166")
	equal(t, raw(b.USD), "99.51036")
	equal(t, raw(p.Orders[1].USD), "99.68964")
	if b.Wire.TimeInForce != 3 || b.Wire.OrderType != 0 || b.Wire.ReduceOnly || b.Wire.Leverage.Cmp(unit) != 0 || b.Wire.Deadline != uint64(f.BlockMS/1000+30) {
		t.Fatal(b)
	}
	c.Pilot = true
	c.Prefix = 1
	c.StageWidth = 50
	p = Neutral{}.Plan(c, f)
	equal(t, raw(p.Orders[0].Base), "0.00017")
	c.Scale = .1
	if len((Neutral{}).Plan(c, f).Orders) != 0 {
		t.Fatal("pilot exceeded budget")
	}
}
func TestInventory(t *testing.T) {
	c, f := fixture(1, 100)
	f.Position = scaled(decimal(4.8))
	p := Neutral{}.Plan(c, f)
	equal(t, p.Utilization, "0.4")
	equal(t, p.Inventory, "-1.8")
	equal(t, p.Orders[0].Budget, "50")
	x := context{Config: c, Plan: p}
	equal(t, sub(integer(100), div(x.distance(Key{Bid, 0}), integer(100))), "99.892")
	equal(t, add(integer(100), div(x.distance(Key{Ask, 0}), integer(100))), "100.072")
	x.Floors[Ask] = integer(9)
	equal(t, add(integer(100), div(x.distance(Key{Ask, 0}), integer(100))), "100.09")
	f.Evidence.ExitSec = 300
	equal(t, (Neutral{}).Plan(c, f).Inventory, "-6.75")
	f.Position = scaled(integer(8))
	p = Neutral{}.Plan(c, f)
	for _, o := range p.Orders {
		if o.Side == Bid {
			t.Fatal("accumulating")
		}
	}
	f.Heff = new(Int)
	p = Neutral{}.Plan(c, f)
	if !p.Pull || p.Utilization != nil {
		t.Fatal(p)
	}
}
func TestRollout(t *testing.T) {
	c, f := fixture(0, 60000)
	c.Stage = .25
	c.StageWidth = 50
	p := Neutral{}.Plan(c, f)
	if p.Regime != ref.Calm || len(p.Orders) != 4 {
		t.Fatal(p)
	}
	equal(t, p.Width, "9")
	equal(t, p.Orders[0].Distance, "50")
	equal(t, p.Orders[0].Budget, "25")
	equal(t, raw(p.Orders[2].Wire.LimitPrice), "59333.3")
	for _, id := range []int{5, 15} {
		c, f = fixture(id, 100)
		c.Stage = .25
		c.Prefix = 1
		if len((Neutral{}).Plan(c, f).Orders) > 0 {
			t.Fatal("rounded up")
		}
	}
}
func TestGuards(t *testing.T) {
	c, f := fixture(0, 60000)
	f.Evidence.NextUpdateMS = f.NowMS + 250
	f.Settled = false
	f.Evidence.Cost = func(o Order, r ref.Regime, fund bool) (Charges, bool) {
		if !fund || o.Base.Sign() == 0 {
			t.Fatal("missing settlement or rounded base")
		}
		return Charges{1, 2, 3, 4, 5}, true
	}
	p := Neutral{}.Plan(c, f)
	equal(t, p.Floors[0], "22")
	equal(t, p.Orders[0].Budget, "25")
	f.Evidence.Cost = func(o Order, r ref.Regime, fund bool) (Charges, bool) { return Charges{}, true }
	p = Neutral{}.Plan(c, f)
	equal(t, p.Floors[0], "7.141421356237309505")
	f.Evidence.Cost = func(o Order, r ref.Regime, fund bool) (Charges, bool) {
		if r == ref.Stress {
			return Charges{Adverse: 20}, true
		}
		return Charges{Adverse: 18}, true
	}
	c.Scale = 10
	f.Capital = scaled(integer(1000000))
	p = Neutral{}.Plan(c, f)
	if p.Regime != ref.Stress {
		t.Fatal(p)
	}
	equal(t, p.Half, "54")
	equal(t, p.Orders[0].Budget, "62.5")
	f.Evidence.Cost = func(Order, ref.Regime, bool) (Charges, bool) { return Charges{Adverse: 43}, true }
	if !(Neutral{}).Plan(c, f).Pull {
		t.Fatal("trip")
	}
}
func TestLevels(t *testing.T) {
	c, f := fixture(0, 60000)
	f.BestAsk = scaled(integer(59946))
	p := Neutral{}.Plan(c, f)
	if len(p.Orders) != 9 || p.Orders[0].Side != Ask || p.Orders[1].Level != 1 {
		t.Fatal(p)
	}
	c, f = fixture(0, 100)
	c.Grid = []int{9, 10, 11, 12, 13}
	p = Neutral{}.Plan(c, f)
	if len(p.Orders) != 4 {
		t.Fatal(p)
	}
	f.Check = func(Order, ref.Regime) bool { return false }
	if len((Neutral{}).Plan(c, f).Orders) > 0 {
		t.Fatal("veto")
	}
}
func TestPull(t *testing.T) {
	for name, edit := range map[string]func(*Frame){
		"gap": func(f *Frame) { f.Output.Volatility.Gap = true }, "resume": func(f *Frame) { f.Output.BlockAdditions = true }, "trip": func(f *Frame) { f.Output.Pull = true }, "session": func(f *Frame) { f.Session.Status = ref.Closed }, "close": func(f *Frame) { f.Session.EndMS = f.NowMS + 900000 }, "expired": func(f *Frame) { f.Evidence.ValidUntilMS = f.NowMS }, "cost": func(f *Frame) { f.Evidence.Cost = nil }, "cadence": func(f *Frame) { f.Evidence.CadenceMS = 0 }, "unit": func(f *Frame) { f.UnitCap = nil }, "warning": func(f *Frame) { f.Output.Reference.Warning = true },
	} {
		t.Run(name, func(t *testing.T) {
			c, f := fixture(0, 60000)
			edit(&f)
			f.Live = []Live{{ID: "old"}}
			p := Neutral{}.Plan(c, f)
			if !p.Pull || p.Changes[0].Action != Cancel {
				t.Fatal(p)
			}
		})
	}
}

func TestTighten(t *testing.T) {
	c, _ := fixture(0, 60000)
	c.StageWidth = 50
	if _, err := c.Tighten(44, 48, 24); err == nil {
		t.Fatal("excessive")
	}
	if _, err := c.Tighten(45, 48, 23); err == nil {
		t.Fatal("early")
	}
	if _, err := c.Tighten(45, 47, 24); err == nil {
		t.Fatal("unclean")
	}
	if _, err := c.Tighten(45, 48, 24); err != nil {
		t.Fatal(err)
	}
	c.StageWidth = 10
	d, err := c.Tighten(9, 48, 24)
	if err != nil || d.StageWidth != 0 {
		t.Fatal("destination")
	}
}

func TestPending(t *testing.T) {
	c, f := fixture(0, 60000)
	f = resting(c, f)
	f.Live = f.Live[1:2]
	f.Live[0].Pending = true
	f.Live[0].Wire.LimitPrice = scaled(integer(59946))
	p := Neutral{}.Plan(c, f)
	for _, o := range p.Orders {
		if o.Side == Bid && o.Level == 0 {
			t.Fatal("touched pending ask")
		}
	}
	if p.Changes[0].Action != Cancel {
		t.Fatal("unsafe pending")
	}
}

func TestCostCohort(t *testing.T) {
	c, f := fixture(0, 60000)
	f.Evidence.Cost = func(o Order, _ ref.Regime, _ bool) (Charges, bool) {
		if o.Level == 1 && o.Side == Bid {
			return Charges{Adverse: 4}, true
		}
		return Charges{}, true
	}
	p := Neutral{}.Plan(c, f)
	equal(t, p.Width, "11")
	equal(t, p.Floors[0], "11")
	equal(t, p.Floors[1], "7.1")
	f.Evidence.Cost = func(Order, ref.Regime, bool) (Charges, bool) { return Charges{}, false }
	if !(Neutral{}).Plan(c, f).Pull {
		t.Fatal("missing")
	}
}
func TestFunding(t *testing.T) {
	c, f := fixture(0, 60000)
	f.NowMS = f.NowMS - f.NowMS%3600000 + 3540000
	f.BlockMS = f.NowMS
	f.Evidence.NextUpdateMS = f.NowMS + 1000
	p := Neutral{}.Plan(c, f)
	if !p.Funding {
		t.Fatal("lead")
	}
	equal(t, p.Orders[0].Budget, "50")
	f.NowMS += 60000
	f.BlockMS = f.NowMS
	f.Settled = false
	if !(Neutral{}).Plan(c, f).Funding {
		t.Fatal("unverified settlement")
	}
	f.Settled = true
	if (Neutral{}).Plan(c, f).Funding {
		t.Fatal("verified settlement")
	}
}
