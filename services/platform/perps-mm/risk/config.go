package risk

type Tier int

const (
	Major Tier = iota
	Alt
	Session
	Tail
	Network
)

type Budget struct {
	H, OI, Depth, OrderIM, ExitBP int64
	Slots, Overlap                int
	Clips                         [5]int64
	GapBP                         int64
}
type Band struct{ Warn, Hard int64 }
type Sheet struct {
	Inventory                                                                                 [4]int64
	MarketLoss, GroupGross, GroupFactor, Gross, Net, MM, Distance, Daily, Total, Discount, OI Band
	IM                                                                                        [3]int64
	GroupLoss, OIGrowth                                                                       int64
}
type Config struct {
	Stages                                                                           [3]int64
	Tier                                                                             [18]Tier
	Budget                                                                           [5]Budget
	Limits                                                                           Sheet
	Unit, MaxUnits, Haircut, Delay                                                   int64
	Common, Single, Factor, Residual, Independent                                    int64
	Funding, Friction, Impairment, SevereMajor                                       int64
	Hours, HoldMax, DepthBP, OIDepthBP, OIShareBP                                    int64
	MinHorizonMS, ReviewMS, ResumeMS, ResetMS, WindowMS, FailureMS, AckMS, AckBlocks int64
	Episodes, FillBP                                                                 Band
	Failures, Consecutive, Ordinary, Exits, Spare                                    int
	RecoveryBP, RestartBP, ShrinkBP                                                  int64
	CorrelationBP, DiagonalBP, HistoryMinutes                                        int64
	RadiusBP, RenewMS, TTLMS                                                         int64
}

func Defaults() Config {
	return Config{
		Stages: [3]int64{2500, 5000, 10000},
		Tier:   [18]Tier{Major, Major, Alt, Alt, Alt, Session, Session, Session, Session, Session, Session, Network, Network, Alt, Alt, Tail, Tail, Alt},
		Budget: [5]Budget{
			{1200, 250000, 1250000, 1150, 25, 10, 1, [5]int64{100, 100, 100, 100, 100}, 1000},
			{500, 80000, 400000, 475, 50, 8, 1, [5]int64{50, 50, 50, 50}, 2000},
			{400, 60000, 300000, 375, 50, 8, 1, [5]int64{30, 30, 40, 50}, 2000},
			{45, 20000, 100000, 65, 100, 2, 1, [5]int64{20}, 40000}, {}},
		Limits: Sheet{Inventory: [4]int64{2000, 6000, 8000, 10000}, MarketLoss: Band{10, 20},
			GroupGross: Band{900, 1200}, GroupFactor: Band{600, 800},
			Gross: Band{2250, 3000}, Net: Band{900, 1200},
			IM: [3]int64{2500, 3500, 4000}, MM: Band{3500, 5000},
			Distance: Band{2000, 1000}, Daily: Band{50, 100}, Total: Band{100, 200},
			Discount: Band{100, 200}, OI: Band{8000, 10000}, GroupLoss: 75, OIGrowth: 1000},
		Unit: 100000, MaxUnits: 10, Haircut: 500, Delay: 300,
		Common: 800, Single: 1000, Factor: 1000, Residual: 100, Independent: 300,
		Funding: 400, Friction: 50, Impairment: 1000,
		SevereMajor: 2000, Hours: 24, HoldMax: 25,
		DepthBP: 500, OIDepthBP: 2000, OIShareBP: 2000,
		MinHorizonMS: 30000, ReviewMS: 900000, ResumeMS: 300000, ResetMS: 600000, WindowMS: 2000, FailureMS: 60000,
		AckMS: 1200, AckBlocks: 2,
		Episodes: Band{3, 5}, FillBP: Band{2500, 5000},
		Failures: 3, Consecutive: 2, Ordinary: 136, Exits: 32, Spare: 32,
		RecoveryBP: 8000, RestartBP: 2500, ShrinkBP: 5000,
		CorrelationBP: 7000, DiagonalBP: 3000, HistoryMinutes: 7 * 1440,
		RadiusBP: 200, RenewMS: 10000, TTLMS: 30000,
	}
}

// This revision pins the stop policy. Owners can tighten enrollment budgets.
func (c Config) Valid() bool {
	d := Defaults()
	for i, b := range c.Budget {
		m := d.Budget[i]
		if b.H < 0 || b.H > m.H || b.OrderIM < 0 || b.OrderIM > m.OrderIM || b.Slots < 0 || b.Slots > m.Slots || b.Overlap < 0 || b.Overlap > m.Overlap || b.ExitBP < 0 || b.ExitBP > m.ExitBP || i < int(Network) && b.ExitBP == 0 {
			return false
		}
		for j, v := range b.Clips {
			if v < 0 || v > m.Clips[j] {
				return false
			}
		}
		b.H, b.OrderIM, b.Slots, b.Overlap, b.ExitBP, b.Clips = m.H, m.OrderIM, m.Slots, m.Overlap, m.ExitBP, m.Clips
		c.Budget[i] = b
	}
	return c == d
}
func (c Config) scaled(usd int64, capital Amount) Amount {
	return lo(capital, Units(c.Unit*c.MaxUnits)).mul(integer(usd)).floor(integer(c.Unit))
}
