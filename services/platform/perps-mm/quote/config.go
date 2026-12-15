// Package quote produces offline passive order intentions for joint risk review.
package quote

import (
	"encoding/json"
	"errors"
	"math"
	"reflect"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/contract"
	ref "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/reference"
)

type Tier string

const (
	Major   Tier = "M"
	Alt     Tier = "A"
	Session Tier = "S"
	Tail    Tier = "T"
	Shadow  Tier = "N"
)

var tiers = [18]Tier{Major, Major, Alt, Alt, Alt, Session, Session, Session, Session, Session, Session, Shadow, Shadow, Alt, Alt, Tail, Tail, Alt}

type Budget struct{ Normal, Extra, IMUSD int }
type Fixed struct {
	Decimals, Limit, PostOnly, ExitIOC, Leverage, UnitUSD, MaxUnits, Overlap, Heights                int
	ExitReduceOnly, DailyUTC, NearestRank, MedianMiddleMean, RefitRequired, PositiveIncrement        bool
	Tau0Sec, LagSec, FeatureCap, TargetSec, TrainDays, EvaluationDays, ValidationPct, ExitPercentile int
	TightenPct, CleanHours                                                                           int
}
type Transport struct {
	HeadMS, DecisionMS, DrainMS, AckBlocks, AckMS int64
	MarketRate, AccountRate                       int
}

// Config holds one market's register. Durations are seconds unless suffixed MS.
// Reference includes the validity, history, regime, close and recovery rows.
type Config struct {
	Market                                                                int
	Tier                                                                  Tier
	Calendar                                                              string
	Wire                                                                  contract.Market
	MinUSD, MaxUSD, MarketMaxUSD                                          int64
	Reference                                                             ref.Config
	Fixed                                                                 Fixed
	Grid, Clip                                                            []int
	Scale, Stage, StageWidth, PilotBP, Radius                             float64
	Prefix                                                                int
	Pilot, HoldOnly                                                       bool
	RiskUSD, OIUSD, DepthUSD, ExitBP                                      int
	OrderBudget                                                           Budget
	Transport                                                             Transport
	Levels                                                                [4]int
	Mult, Size, LeanCap                                                   [4]float64
	WidthGuard                                                            ref.Band
	MakerBP, ExitFeeBP, Confidence, DelayPercentile, SigmaGuard, BufferBP float64
	UpdateLead, UpdateDelay, UpdateSize, Skew, SkewCap                    float64
	Lean                                                                  bool
	LeanError, Gain                                                       float64
	LeanRisk, Move                                                        [3]float64
	QueueSec, TTL, Renew, Fund                                            int64
	QueueMinUSD, Depletion, FundSize                                      float64
	Draws                                                                 int
	Seed                                                                  int64
}

func Defaults(id int) Config {
	if id < 0 || id >= len(tiers) {
		return Config{Market: id}
	}
	m := contract.Seed()[id]
	c := Config{Market: id, Tier: tiers[id], Calendar: "continuous", Wire: m, MinUSD: 10, MaxUSD: 300000000, MarketMaxUSD: 30000000, Reference: ref.Defaults(m.Symbol),
		Fixed:     Fixed{Decimals: 18, PostOnly: 3, ExitIOC: 1, Leverage: 1, UnitUSD: 100000, MaxUnits: 10, Overlap: 1, Heights: 1, ExitReduceOnly: true, DailyUTC: true, NearestRank: true, MedianMiddleMean: true, RefitRequired: true, PositiveIncrement: true, Tau0Sec: 30, LagSec: 2, FeatureCap: 3, TargetSec: 2, TrainDays: 30, EvaluationDays: 7, ValidationPct: 95, ExitPercentile: 90, TightenPct: 10, CleanHours: 48},
		Transport: Transport{DrainMS: 6000, AckBlocks: 2, AckMS: 1200, MarketRate: 8, AccountRate: 60},
		Radius:    200, PilotBP: 50, Mult: [4]float64{1, 1.4, 2}, Size: [4]float64{1, .65, .25},
		MakerBP: 1.5, ExitFeeBP: 4.5, Confidence: .95, DelayPercentile: .99, SigmaGuard: 2, BufferBP: 1,
		UpdateLead: 1, UpdateDelay: 2, UpdateSize: .5, Skew: .5, SkewCap: .75,
		LeanError: 1.96, Gain: .5, LeanCap: [4]float64{.25, .125}, LeanRisk: [3]float64{.2, .5, .02}, Move: [3]float64{.35, .25, .15},
		QueueSec: 30, TTL: 30, Renew: 10, Fund: 60, Depletion: .5, FundSize: .5, Draws: 1000}
	switch c.Tier {
	case Major:
		c.Grid = []int{9, 20, 40, 85, 170}
		c.Clip = []int{100, 100, 100, 100, 100}
		c.Levels = [4]int{5, 4, 2}
		c.RiskUSD, c.OIUSD, c.DepthUSD, c.ExitBP = 1200, 250000, 1250000, 25
		c.OrderBudget = Budget{10, 1, 1150}
		c.WidthGuard = ref.Band{Warn: 25, Trip: 50}
	case Alt:
		c.Grid = []int{14, 38, 80, 165}
		c.Clip = []int{50, 50, 50, 50}
		c.Levels = [4]int{4, 3, 2}
		c.RiskUSD, c.OIUSD, c.DepthUSD, c.ExitBP = 500, 80000, 400000, 50
		c.OrderBudget = Budget{8, 1, 475}
		c.WidthGuard = ref.Band{Warn: 30, Trip: 60}
	case Session:
		c.Calendar = m.Symbol
		c.Grid = []int{18, 42, 90, 180}
		c.Clip = []int{30, 30, 40, 50}
		c.Levels = [4]int{4, 3, 2}
		c.RiskUSD, c.OIUSD, c.DepthUSD, c.ExitBP = 400, 60000, 300000, 50
		c.OrderBudget = Budget{8, 1, 375}
		c.WidthGuard = ref.Band{Warn: 30, Trip: 60}
	case Tail:
		c.Grid = []int{40}
		c.Clip = []int{20}
		c.Levels = [4]int{1, 1, 1}
		c.RiskUSD, c.OIUSD, c.DepthUSD, c.ExitBP = 45, 20000, 100000, 100
		c.OrderBudget = Budget{2, 1, 65}
		c.WidthGuard = ref.Band{Warn: 50, Trip: 80}
	case Shadow:
		c.Calendar = "closed"
		c.Mult = [4]float64{}
		c.Size = [4]float64{}
		c.LeanCap = [4]float64{}
	}
	return c
}

func finite(x float64) bool        { return !math.IsNaN(x) && !math.IsInf(x, 0) }
func between(x, l, h float64) bool { return x >= l && x <= h && finite(x) }
func (c Config) Validate() error {
	d := Defaults(c.Market)
	if d.Tier == "" || c.Tier != d.Tier || c.Calendar != d.Calendar || c.Wire != d.Wire || c.Fixed != d.Fixed || c.MinUSD <= 0 || c.MaxUSD < c.MinUSD || c.MarketMaxUSD < c.MinUSD {
		return errors.New("registry, fixed fields or wire")
	}
	if c.Tier == Shadow {
		if !reflect.DeepEqual(c, d) {
			return errors.New("shadow is disabled")
		}
		return nil
	}
	if c.Reference.Symbol != c.Wire.Symbol || !c.Reference.Valid() {
		return errors.New("reference")
	}
	if len(c.Grid) != len(d.Grid) || len(c.Grid) != len(c.Clip) || !between(c.Radius, 50, 200) {
		return errors.New("grid length or radius")
	}
	prev := 0
	for j, g := range c.Grid {
		if g <= prev || float64(g) > c.Radius || c.Clip[j] <= 0 || c.Clip[j] > d.Clip[j] {
			return errors.New("grid or clip")
		}
		prev = g
	}
	if !between(c.Scale, 0, 10) || c.Stage != 0 && c.Stage != .25 && c.Stage != .5 && c.Stage != 1 || c.Prefix < 0 || c.Prefix > len(c.Grid) || (c.Stage == 0) != (c.Prefix == 0) || c.StageWidth != 0 && !between(c.StageWidth, float64(c.Grid[0]), c.Radius) || !between(c.PilotBP, 50, c.Radius) || c.Pilot && (c.Stage != 1 || c.Prefix != 1 || c.StageWidth < c.PilotBP) || c.HoldOnly && !c.Pilot {
		return errors.New("rollout")
	}
	b, m := c.OrderBudget, d.OrderBudget
	if c.RiskUSD < 0 || c.RiskUSD > d.RiskUSD || c.OIUSD < 0 || c.OIUSD > d.OIUSD || c.DepthUSD < d.DepthUSD || c.ExitBP <= 0 || c.ExitBP > d.ExitBP || b.Normal < 0 || b.Normal > m.Normal || b.Extra < 0 || b.Extra > m.Extra || b.IMUSD < 0 || b.IMUSD > m.IMUSD {
		return errors.New("reservations")
	}
	t := c.Transport
	if t.HeadMS < 0 || t.DecisionMS < 0 || t.DecisionMS > min(100, t.HeadMS/4) || c.Stage > 0 && (t.DecisionMS == 0 || c.Scale == 0) || t.DrainMS <= 0 || t.DrainMS > 6000 || t.AckBlocks <= 0 || t.AckBlocks > 2 || t.AckMS <= 0 || t.AckMS > 1200 || t.MarketRate <= 0 || t.MarketRate > 8 || t.AccountRate <= 0 || t.AccountRate > 60 {
		return errors.New("transport")
	}
	for j, n := range c.Levels {
		if n < 0 || n > len(c.Grid) || !between(c.Size[j], 0, 1) || !between(c.LeanCap[j], 0, d.LeanCap[j]) || j < 3 && (!finite(c.Mult[j]) || c.Mult[j] < 1) || j == 3 && (n != 0 || c.Mult[j] != 0 || c.Size[j] != 0) {
			return errors.New("regime")
		}
	}
	w := c.WidthGuard
	if w.Warn <= 0 || w.Warn >= w.Trip || w.Warn > d.WidthGuard.Warn || w.Trip > d.WidthGuard.Trip {
		return errors.New("width guard")
	}
	for _, x := range []float64{c.MakerBP, c.ExitFeeBP, c.QueueMinUSD, c.SigmaGuard, c.BufferBP, c.UpdateLead, c.UpdateDelay, c.LeanError} {
		if !finite(x) || x < 0 {
			return errors.New("cost")
		}
	}
	if !between(c.Confidence, .95, 1) || c.Confidence == 1 || !between(c.DelayPercentile, .99, 1) || c.DelayPercentile == 1 || c.SigmaGuard < 2 || c.BufferBP < 1 || c.UpdateLead < 1 || c.UpdateDelay < 2 || !between(c.UpdateSize, 0, .5) || !between(c.Skew, 0, 1) || !between(c.SkewCap, 0, .75) {
		return errors.New("economic bounds")
	}
	if c.Lean && c.Tier != Major && c.Tier != Alt || c.LeanError < 1.96 || !between(c.Gain, 0, .5) || c.Draws < 1000 {
		return errors.New("forecast")
	}
	for i, x := range c.Move {
		if !between(x, 0, d.Move[i]) || x == 0 || !between(c.LeanRisk[i], 0, d.LeanRisk[i]) {
			return errors.New("move or lean risk")
		}
	}
	if c.TTL < 15 || c.TTL > 30 || c.Renew < 8 || c.Renew >= c.TTL || c.Fund < 8 || c.Fund >= 3600 || !between(c.FundSize, 0, .5) || !between(c.Depletion, 0, 1) || c.QueueSec <= 0 || c.QueueSec > c.TTL {
		return errors.New("order life")
	}
	return nil
}

// Load requires the complete canonical JSON register, including zero-valued switches.
func Load(data []byte) (Config, error) {
	var c Config
	if err := json.Unmarshal(data, &c); err != nil {
		return Config{}, err
	}
	canonical, err := json.Marshal(c)
	var a, b any
	if err != nil || json.Unmarshal(data, &a) != nil || json.Unmarshal(canonical, &b) != nil || !reflect.DeepEqual(a, b) {
		return Config{}, errors.New("incomplete or unknown register fields")
	}
	return c, c.Validate()
}

// Tighten validates a single approved daily transition. A destination width
// is represented by zero so inventory skew is free of the temporary floor.
func (c Config) Tighten(next float64, cleanHours, hoursSinceCut int) (Config, error) {
	if c.Validate() != nil || c.Stage != 1 || c.Pilot || c.StageWidth == 0 || cleanHours < c.Fixed.CleanHours || hoursSinceCut < 24 || !between(next, float64(c.Grid[0]), c.StageWidth) || decimal(next).Cmp(mul(decimal(c.StageWidth), integer(int64(100-c.Fixed.TightenPct)), decimal(.01))) < 0 {
		return c, errors.New("unapproved tightening")
	}
	c.StageWidth = next
	if next == float64(c.Grid[0]) {
		c.StageWidth = 0
	}
	return c, nil
}
