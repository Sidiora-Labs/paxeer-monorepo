package risk

import (
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/contract"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/reference"
)

// Account values are USD18. Economic anchors are net of transfers, actual
// charges and gas, independent of the collateral haircut.
type Account struct {
	Collateral, Deficit, Unrealized, Funding, PositiveGains, PositiveCarry Amount
	Withdrawals, Debits, ExitReserve, Backstop, RecoveryIM, Available      Amount
	Allocation, DayOpen, DayMinimum, Original                              Amount
	Economic, UTC, Trailing, Peak, Inception                               Amount
	DiscountBP                                                             int64
	Valued, Distinct, Reconciled, Durable, Writer, Clocks, WithdrawalSafe  bool
	MaxOrders                                                              int
	AgeBlocks                                                              int64
	Forced, CancelFailure, Paused                                          bool
}
type MarginTier struct {
	Lower, Deduction           Amount
	MaintenanceBP, MaxLeverage int64
}
type Trial struct {
	ID                                                                string
	Attended, Plan, Proven, SpentBuy, SpentSell, Fill, Failed, Safety bool
	Reserve                                                           Amount
	RenewalMS                                                         int64
}
type Market struct {
	ID                                                          int
	Wire                                                        contract.Market
	Session                                                     reference.Session
	Valid, Enabled, Enforced, Evidence, Hedged, Incident        bool
	F, Mark, Aligned, Latest, MinUSD, MaxUSD                    Amount
	Position, Leverage, Assigned                                Amount
	Depth, HistoricalDepth, Exit, HistoricalExit, FrozenUnits   Amount
	OILong, OIShort, LongBase, ShortBase, LiveCap, FiveMinuteOI Amount
	Tiers                                                       []MarginTier
	LossUTC, Loss24                                             Amount
	DelayBP, HistoryBP, EntryPPM, ExitPPM, BasisBP, LostRouteBP int64
	Gas, LocalBase, LocalPrice, ExitBudget                      Amount
	HorizonMS, AgeMS, LastReviewMS                              int64
	NextCovered                                                 bool
	Trial                                                       Trial
	StageBP                                                     int64
}

// ApplyReference consumes exact dollar ratios from the existing verifier.
// Fractional raw ticks round up for exposure. A trip never grants permission.
func (m *Market) ApplyReference(r reference.Result, s reference.Session) {
	m.Session = s
	m.Valid = r.Valid && !r.Trip
	for _, v := range []struct {
		src *reference.Rat
		dst *Amount
	}{{r.F, &m.F}, {r.VenueMark, &m.Mark}, {r.K, &m.Aligned}, {r.LatestK, &m.Latest}} {
		if v.src == nil || v.src.Sign() <= 0 {
			m.Valid = false
			continue
		}
		*v.dst = Raw(v.src.Num()).mul(Units(1)).ceil(Raw(v.src.Denom()))
	}
}

// Orders include tentative submissions, triggers, orphans and cancel-pending
// remainders. ConfirmedID is set only on proven keeper identity.
type Order struct {
	ID, ConfirmedID, Replaces, TrialID string
	Market, Level                      int
	Buy, Reduce, Trigger, IOC          bool
	Base, Limit, Leverage              Amount
	DeadlineMS                         int64
}
type Proposal struct {
	Place  []Order
	Cancel []string
}
type Frame struct {
	Hash, Epoch              string
	Height, NowMS, ExpiresMS int64
	Complete, Approved       bool
	Account                  Account
	Markets                  []Market
	Orders                   []Order
	LastServed               int
	ExitApproved             bool
	Supervision              Review
	Events                   Events
	History                  Statistics
	Locks                    []Lock
}

func (m Market) grid() (Amount, Amount) {
	tick, lot, err := m.Wire.Steps()
	if err != nil {
		return zero, zero
	}
	return Raw(tick), Raw(lot)
}
func (m Market) price() Amount { return hi(m.F, m.Mark, m.Aligned, m.Latest) }
func (m Market) loss() Amount  { return hi(zero, m.LossUTC, m.Loss24) }
func (m Market) q() Amount     { return m.Position.add(m.Assigned) }
func (m Market) open() bool    { return m.Enabled && m.Valid && m.Session.Active() && !m.Session.Pull }
func (m Market) goodOI() bool {
	oi := contract.GetOpenInterestResult{LongOI: m.OILong.Raw(), ShortOI: m.OIShort.Raw()}
	return oi.VerifyOI(m.LongBase.Raw(), m.ShortBase.Raw(), m.Mark.Raw()) == nil
}
func (m Market) tier(n Amount) MarginTier {
	var t MarginTier
	for _, v := range m.Tiers {
		if v.Lower.cmp(n) > 0 {
			break
		}
		t = v
	}
	return t
}
func (m Market) mm(n Amount) Amount {
	t := m.tier(n)
	return hi(zero, n.bp(t.MaintenanceBP).sub(t.Deduction))
}
func (m Market) checked() bool {
	if m.ID < 0 || m.ID >= len(contract.Seed()) || m.Wire.Symbol != contract.Seed()[m.ID].Symbol || m.Session.Symbol != m.Wire.Symbol {
		return false
	}
	_, lot := m.grid()
	if lot.sign() == 0 || m.Mark.sign() <= 0 || m.MinUSD.sign() <= 0 || m.MaxUSD.cmp(m.MinUSD) < 0 || len(m.Tiers) == 0 || m.Tiers[0].Lower.sign() != 0 || m.Leverage.cmp(Units(1)) < 0 {
		return false
	}
	for i, t := range m.Tiers {
		if t.MaintenanceBP <= 0 || t.MaintenanceBP > 10000 || t.Deduction.sign() < 0 || t.MaxLeverage < 1 {
			return false
		}
		if i > 0 {
			p := m.Tiers[i-1]
			if t.Lower.cmp(p.Lower) <= 0 || t.MaintenanceBP < p.MaintenanceBP || m.mm(t.Lower).cmp(m.mm(t.Lower.sub(integer(1)))) < 0 {
				return false
			}
		}
	}
	for _, v := range []Amount{m.Depth, m.HistoricalDepth, m.Exit, m.HistoricalExit, m.FrozenUnits, m.LiveCap, m.FiveMinuteOI, m.Gas, m.Trial.Reserve, m.ExitBudget, m.LocalBase} {
		if v.sign() < 0 {
			return false
		}
	}
	for _, v := range []int64{m.DelayBP, m.HistoryBP, m.EntryPPM, m.ExitPPM, m.BasisBP, m.LostRouteBP, m.AgeMS} {
		if v < 0 || v > 1<<60 {
			return false
		}
	}
	return true
}
