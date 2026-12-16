// Package reference computes offline per-market reference and risk signals.
package reference

import "math"

type Band struct{ Warn, Trip int64 }

type Config struct {
	Symbol                                string
	MinChecks, MinSources                 int
	AggregateAge, CheckAge, Basis, Spread Band
	ClockMS, AlignMS, VenueCutoffMS       int64
	ShortMS, LongMS, FastMS, SlowMS       int64
	FloorDays, Percentile, BaselineDays   int
	Coverage, Multiple                    float64
	Updates                               int
	Ratio, Jump                           [3]float64
	Release                               float64
	DwellMS                               [3]int64
	ReduceMS, PullMS, ResumeMS            int64
}

func sessionSymbol(s string) bool {
	switch s {
	case "TSLA", "NVDA", "NAS100", "XAU", "SPX500", "GOOGL":
		return true
	}
	return false
}

func Defaults(symbol string) Config {
	c := Config{Symbol: symbol, MinChecks: 1, MinSources: 1, AggregateAge: Band{1500, 2500}, CheckAge: Band{800, 1600},
		Spread: Band{3, 5}, ClockMS: 100, AlignMS: 1000, VenueCutoffMS: 15000,
		ShortMS: 60000, LongMS: 900000, FastMS: 10000, SlowMS: 120000,
		FloorDays: 30, Percentile: 25, BaselineDays: 7, Coverage: .8, Multiple: 3, Updates: 10,
		Ratio: [3]float64{1.5, 2.5, 4}, Jump: [3]float64{3, 5, 8}, Release: .8, DwellMS: [3]int64{30000, 120000, 300000},
		ReduceMS: 900000, PullMS: 120000, ResumeMS: 300000}
	switch symbol {
	case "BTC", "ETH":
		c.Basis = Band{10, 20}
	case "SOL", "AVAX", "LINK", "HYPE", "XRP", "BNB":
		c.Basis = Band{20, 40}
	case "ASTER", "TRUMP":
		c.Basis = Band{25, 50}
	default:
		if sessionSymbol(symbol) {
			c.Basis = Band{15, 30}
		}
	}
	return c
}

func finite(x float64) bool { return !math.IsNaN(x) && !math.IsInf(x, 0) }

func (c Config) Valid() bool {
	d := Defaults(c.Symbol)
	for _, p := range [][2]Band{{c.AggregateAge, d.AggregateAge}, {c.CheckAge, d.CheckAge}, {c.Basis, d.Basis}, {c.Spread, d.Spread}} {
		b, m := p[0], p[1]
		if b.Warn <= 0 || b.Warn >= b.Trip || b.Warn > m.Warn || b.Trip > m.Trip {
			return false
		}
	}
	for i := range c.Ratio {
		if !(c.Ratio[i] > 0 && c.Ratio[i] <= d.Ratio[i] && c.Jump[i] > 0 && c.Jump[i] <= d.Jump[i]) ||
			i > 0 && (c.Ratio[i] <= c.Ratio[i-1] || c.Jump[i] <= c.Jump[i-1]) || c.DwellMS[i] < d.DwellMS[i] {
			return false
		}
	}
	return c.MinChecks >= 1 && c.MinSources >= 1 && c.VenueCutoffMS >= max(c.AggregateAge.Trip, c.CheckAge.Trip) &&
		c.ClockMS >= 0 && c.ClockMS <= 100 && c.AlignMS >= 0 && c.AlignMS <= 1000 &&
		c.ShortMS == d.ShortMS && c.LongMS == d.LongMS && c.FastMS == d.FastMS && c.SlowMS == d.SlowMS &&
		c.FloorDays == 30 && c.Percentile == 25 && c.BaselineDays == 7 && c.Coverage >= .8 && c.Coverage <= 1 &&
		c.Multiple >= 1 && c.Multiple <= 3 && c.Updates >= 10 && c.Release >= .5 && c.Release <= .8 &&
		c.ReduceMS > c.PullMS && c.PullMS >= 8000 && c.ResumeMS >= 300000
}
