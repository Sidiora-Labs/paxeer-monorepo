package quote

import (
	ref "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/reference"
	"testing"
)

func forecastFixture() (Config, Frame) {
	c, f := fixture(0, 60000)
	c.Lean = true
	s := []Point{}
	for i := int64(2); i >= 0; i-- {
		ms := f.NowMS - i*1000
		s = append(s, Point{MS: ms, AvailableMS: ms, F: integer(60000 - i*10), V: f.Output.Volatility.V})
	}
	f.Forecast = &Forecast{
		Model: Model{Market: 0, FrozenMS: f.NowMS / dayMS * dayMS, Version: "one", Slope: 5, SE: .1, Lower: -1, Upper: 1, Draws: 1000}, Series: s,
		Evaluation: make([]float64, 7), NetUSD: scaled(integer(1)), OtherPreferredUSD: new(Int), Started: true, Approved: true, StressPass: true, FundingPass: true, Gate: &Validation{},
		Endpoints: func([]Order) (*Int, *Int) { return scaled(decimal(.009)), scaled(decimal(-.009)) },
	}
	return c, f
}
func TestDirection(t *testing.T) {
	c, f := forecastFixture()
	p := Neutral{}.Plan(c, f)
	equal(t, p.Lean, "2.25")
	f.Output.Transition.To = ref.Active
	f.Forecast.Model.State = ref.Active
	equal(t, (Neutral{}).Plan(c, f).Lean, "1.575")
	f.Forecast.Model.Slope = -5
	equal(t, (Neutral{}).Plan(c, f).Lean, "-1.575")
}
func TestLeanOff(t *testing.T) {
	for name, edit := range map[string]func(*Config, *Frame){
		"default":    func(c *Config, f *Frame) { c.Lean = false },
		"startup":    func(c *Config, f *Frame) { f.Forecast.Started = false },
		"restart":    func(c *Config, f *Frame) { f.Forecast = nil },
		"approval":   func(c *Config, f *Frame) { f.Forecast.Approved = false },
		"stress":     func(c *Config, f *Frame) { f.Output.Transition.To = ref.Stress; f.Forecast.Model.State = ref.Stress },
		"disorder":   func(c *Config, f *Frame) { f.Output.Transition.To = ref.Disorder },
		"update":     func(c *Config, f *Frame) { f.Evidence.NextUpdateMS = 0 },
		"funding":    func(c *Config, f *Frame) { f.Settled = false },
		"close":      func(c *Config, f *Frame) { f.Session.Status = ref.Closing },
		"warning":    func(c *Config, f *Frame) { f.Warning = true },
		"missing":    func(c *Config, f *Frame) { f.Forecast.Series = nil },
		"gap":        func(c *Config, f *Frame) { f.Forecast.Series[1].Segment++ },
		"future":     func(c *Config, f *Frame) { f.Forecast.Series[2].AvailableMS++ },
		"prediction": func(c *Config, f *Frame) { f.Forecast.Evaluation[0] = 8 },
		"net":        func(c *Config, f *Frame) { f.Forecast.NetUSD = new(Int) },
		"evaluation": func(c *Config, f *Frame) { f.Forecast.Evaluation = nil },
		"draws":      func(c *Config, f *Frame) { f.Forecast.Model.Draws-- },
		"stale":      func(c *Config, f *Frame) { f.Forecast.Model.FrozenMS -= dayMS },
		"wrongState": func(c *Config, f *Frame) { f.Forecast.Model.State = ref.Active },
		"turnover":   func(c *Config, f *Frame) { f.Forecast.TurnoverBP = 20 },
		"opposes":    func(c *Config, f *Frame) { f.Position = scaled(decimal(.001)) },
		"usd":        func(c *Config, f *Frame) { f.Position = scaled(decimal(-.004)) },
		"units":      func(c *Config, f *Frame) { f.Position = scaled(decimal(-.001)); f.UnitCap = scaled(decimal(.005)) },
		"forbidden": func(c *Config, f *Frame) {
			f.Mask = func(_ ref.Regime, k Key) Mask { return Mask{k.Side == Ask, scaled(integer(1)), 1} }
		},
		"long": func(c *Config, f *Frame) {
			f.Forecast.Endpoints = func([]Order) (*Int, *Int) { return scaled(decimal(.011)), new(Int) }
		},
		"short": func(c *Config, f *Frame) {
			f.Forecast.Endpoints = func([]Order) (*Int, *Int) { return new(Int), scaled(decimal(-.011)) }
		},
		"unitsEndpoint": func(c *Config, f *Frame) { f.UnitCap = scaled(decimal(.01)) },
		"account":       func(c *Config, f *Frame) { f.Forecast.OtherPreferredUSD = scaled(integer(1500)) },
		"joint":         func(c *Config, f *Frame) { f.Forecast.StressPass = false },
		"adverse":       func(c *Config, f *Frame) { f.Forecast.FundingPass = false },
		"sameTick":      func(c *Config, f *Frame) { f.Forecast.Model.Slope = .197; c.Prefix = 1; c.StageWidth = 50 },
	} {
		t.Run(name, func(t *testing.T) {
			c, f := forecastFixture()
			edit(&c, &f)
			p := Neutral{}.Plan(c, f)
			equal(t, p.Lean, "0")
			c.Lean = false
			n := Neutral{}.Plan(c, f)
			if len(n.Orders) != len(p.Orders) {
				t.Fatal("different ladder")
			}
			for i, o := range n.Orders {
				if o.Wire.LimitPrice.Cmp(p.Orders[i].Wire.LimitPrice) != 0 {
					t.Fatal("different ticks")
				}
			}
		})
	}
	for _, id := range []int{5, 11, 15} {
		c := Defaults(id)
		c.Lean = true
		if c.Validate() == nil {
			t.Fatal(id)
		}
	}
}
func TestLatch(t *testing.T) {
	c, f := forecastFixture()
	f.Forecast.NetUSD = new(Int)
	Neutral{}.Plan(c, f)
	f.Forecast.NetUSD = scaled(integer(1))
	equal(t, (Neutral{}).Plan(c, f).Lean, "0")
	g := f.Forecast.Gate
	if g.Reset("one", true, true) || g.Reset("two", false, true) || g.Reset("two", true, false) || !g.Reset("two", true, true) {
		t.Fatal("latch")
	}
	f.Forecast.Model.Version = "two"
	equal(t, (Neutral{}).Plan(c, f).Lean, "2.25")
}
func TestFit(t *testing.T) {
	c, _ := forecastFixture()
	var s []Point
	for day := int64(1); day <= 37; day++ {
		for j := int64(1); j <= 6; j++ {
			ms := day*dayMS + j*1000
			s = append(s, Point{MS: ms, AvailableMS: ms, Segment: day, PlacementMS: ms + 1000, F: integer(10000 + j), V: .0001})
		}
	}
	m, err := Fit(c, ref.Calm, s, 38*dayMS, "fit", 1000)
	if err != nil || m.Slope < 1.4 || m.Slope > 1.42 || m.Draws != 1000 {
		t.Fatal(m, err)
	}
	if _, err = Fit(c, ref.Calm, s[6:], 38*dayMS, "fit", 1000); err == nil {
		t.Fatal("missing day")
	}
	for i := range s {
		s[i].F = integer(1)
	}
	if _, err = Fit(c, ref.Calm, s, 38*dayMS, "fit", 1000); err == nil {
		t.Fatal("zero denominator")
	}
}
