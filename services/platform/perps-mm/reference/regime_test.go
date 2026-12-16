package reference

import (
	"math"
	"math/rand/v2"
	"testing"
)

func TestRegimes(t *testing.T) {
	c := Defaults("BTC")
	for i := range c.Ratio {
		for _, x := range []Signal{{Ratio: c.Ratio[i]}, {Jump: c.Jump[i]}} {
			x.MS = start
			l, tr := Advance(c, Latch{}, x)
			if tr.To != Regime(i+1) || tr.Cause == "hold" {
				t.Fatal(tr)
			}
			x = Signal{MS: start + 1000, Fresh: true, Reconciled: true, Ratio: c.Release * c.Ratio[i]}
			l, _ = Advance(c, l, x)
			if l.SinceMS != 0 {
				t.Fatal("release equality")
			}
			x.Ratio = 0
			for j := int64(0); j <= c.DwellMS[i]; j += 1000 {
				x.MS += 1000
				l, tr = Advance(c, l, x)
				if j < c.DwellMS[i] && tr.To != Regime(i+1) {
					t.Fatal(j, tr)
				}
			}
			if tr.Cause != "dwell" || tr.Demand != Calm || tr.To != Regime(i) || l.SinceMS != 0 {
				t.Fatal(tr)
			}
		}
	}
	_, tr := Advance(c, Latch{}, Signal{MS: start, Floor: Stress, Ratio: 4})
	if tr.To != Disorder || tr.Cause != "ratio" {
		t.Fatal(tr)
	}
	_, tr = Advance(c, Latch{}, Signal{MS: start, Gap: true, Jump: 8})
	if tr.To != Disorder || tr.Cause != "jump" {
		t.Fatal(tr)
	}
}

func TestReleaseProperties(t *testing.T) {
	c := Defaults("BTC")
	rng := rand.New(rand.NewPCG(123, 456))
	released := 0
	for range 100000 {
		state := Regime(1 + rng.IntN(3))
		l := Latch{state, start - c.DwellMS[state-1], start - 1000}
		x := Signal{MS: start, Ratio: rng.Float64() * 5, Jump: rng.Float64() * 9, Fresh: rng.IntN(2) == 0, Reconciled: rng.IntN(2) == 0, Gap: rng.IntN(2) == 0, Warning: rng.IntN(2) == 0}
		next, tr := Advance(c, l, x)
		missing := !x.Fresh || x.Gap || !x.Reconciled || x.Warning
		if tr.From != state || tr.To != next.State || tr.To+1 < state || tr.To < tr.Demand || missing && (tr.To < state || next.SinceMS != 0) {
			t.Fatal(x, tr)
		}
		if tr.To < state {
			released++
		}
	}
	if released == 0 {
		t.Fatal("no releases exercised")
	}
}

func TestInterruption(t *testing.T) {
	c := Defaults("BTC")
	for _, x := range []Signal{{MS: start - 1, Fresh: true, Reconciled: true}, {MS: start + 3000, Fresh: true, Reconciled: true}, {MS: start, Fresh: true}, {MS: start, Gap: true, Fresh: true, Reconciled: true}} {
		l, _ := Advance(c, Latch{Disorder, start - 300000, start}, x)
		if l.State != Disorder || l.SinceMS == start-300000 {
			t.Fatal(l)
		}
	}
}

func TestConfig(t *testing.T) {
	for symbol, bp := range map[string]int64{"BTC": 10, "ETH": 10, "ASTER": 25, "SOL": 20, "TSLA": 15} {
		c := Defaults(symbol)
		if !c.Valid() || c.Basis.Warn != bp || c.Basis.Trip != 2*bp {
			t.Fatal(c)
		}
	}
	for _, s := range []string{"PAX", "SID", "unknown"} {
		if Defaults(s).Valid() {
			t.Fatal(s)
		}
	}
	for _, edit := range []func(*Config){
		func(c *Config) { c.Coverage = .79 }, func(c *Config) { c.Updates = 9 }, func(c *Config) { c.Multiple = 4 },
		func(c *Config) { c.ClockMS = 101 }, func(c *Config) { c.DwellMS[2]-- }, func(c *Config) { c.Release = .9 },
		func(c *Config) { c.VenueCutoffMS = 2000 }, func(c *Config) { c.Spread.Warn = 0 }, func(c *Config) { c.Basis.Trip++ },
		func(c *Config) { c.Ratio[0] = math.NaN() }, func(c *Config) { c.Jump[1] = 3 }, func(c *Config) { c.MinChecks = 0 },
	} {
		c := Defaults("BTC")
		edit(&c)
		if c.Valid() {
			t.Fatal(c)
		}
	}
}

func TestReleaseEquality(t *testing.T) {
	c := Defaults("BTC")
	for _, x := range []Signal{{Ratio: 1.2}, {Jump: 2.4}} {
		x.MS = start
		x.Fresh = true
		x.Reconciled = true
		l, _ := Advance(c, Latch{Active, start - 30000, start - 1000}, x)
		if l.State != Active || l.SinceMS != 0 {
			t.Fatal(l)
		}
	}
}

func TestDisorderPull(t *testing.T) {
	c := Defaults("BTC")
	s := State{Latch: Latch{State: Disorder}}
	controls := Controls{Reconciled: true, Cleared: true}
	var out Output
	for i := int64(0); i <= 900; i++ {
		s, out = Step(c, s, frame(start+i*1000), number(1), history(), controls)
	}
	if !out.Volatility.Ready || !out.Pull || out.Transition.To != Disorder {
		t.Fatal(out)
	}
}
