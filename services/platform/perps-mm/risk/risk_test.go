package risk

import (
	"fmt"
	"math/big"
	"slices"
	"testing"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/contract"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/reference"
)

func market(id int) Market {
	w := contract.Seed()[id]
	return Market{ID: id, Wire: w, Session: reference.Session{Symbol: w.Symbol, Status: reference.Open}, Valid: true, Enabled: true, Enforced: true, Evidence: true, Hedged: true,
		F: Units(100), Mark: Units(100), Aligned: Units(100), Latest: Units(100), MinUSD: Units(10), MaxUSD: Units(300000000),
		Leverage: Units(1), Depth: Units(2000000), HistoricalDepth: Units(2000000), Exit: Units(100000), HistoricalExit: Units(100000), FrozenUnits: Units(1000),
		LiveCap: Units(500000000), Tiers: []MarginTier{{MaintenanceBP: 5, MaxLeverage: 1000}}, EntryPPM: 150, ExitPPM: 450, HorizonMS: 30000, NextCovered: true, StageBP: 10000, ExitBudget: Units(100)}
}
func frame(ids ...int) Frame {
	a := Account{Collateral: Units(110000), Available: Units(100000), Allocation: Units(100000), Original: Units(100000), DayOpen: Units(100000), DayMinimum: Units(100000),
		Valued: true, Distinct: true, Reconciled: true, Durable: true, Writer: true, Clocks: true, WithdrawalSafe: true, MaxOrders: 1000}
	f := Frame{Hash: "head", Epoch: "writer1", Height: 10, NowMS: 1800000000000, ExpiresMS: 1800000001000, Complete: true, Approved: true, ExitApproved: true, Account: a}
	for _, id := range ids {
		f.Markets = append(f.Markets, market(id))
	}
	return f
}
func order(id string, buy bool, q Amount) Order {
	price := int64(101)
	if buy {
		price = 99
	}
	return Order{ID: id, Buy: buy, Limit: Units(price), Base: q, Leverage: Units(1), DeadlineMS: 1800000030000}
}
func pair(q Amount) Proposal {
	return Proposal{Place: []Order{order("bid", true, q), order("ask", false, q)}}
}
func must(t *testing.T, f Frame) Portfolio {
	t.Helper()
	p, err := Reduce(Defaults(), f)
	if err != nil {
		t.Fatal(err)
	}
	return p
}
func eq(t *testing.T, a, b Amount) {
	t.Helper()
	if a.cmp(b) != 0 {
		t.Fatalf("got %v want %v", a, b)
	}
}
func ctrl(t *testing.T, f Frame) Control {
	t.Helper()
	return Controls(Defaults(), f, must(t, f))[f.Markets[0].ID]
}

func TestCapitalWaves(t *testing.T) {
	for _, v := range [][3]int64{{1, 89363, 125980}, {5, 446814, 629897}, {10, 893628, 1259793}} {
		t.Run(fmt.Sprint(v[0]), func(t *testing.T) {
			w := CapitalWave(Defaults(), Units(100000*v[0]), false)
			eq(t, w.Notional, Units(3140*v[0]))
			eq(t, w.RawLoss, Units(680*v[0]))
			eq(t, w.IM, Units(6280*v[0]))
			eq(t, w.Cents(), integer(v[1]))
			z := CapitalWave(Defaults(), Units(100000*v[0]), true)
			eq(t, z.Notional, Units(3980*v[0]))
			eq(t, z.RawLoss, Units(980*v[0]))
			eq(t, z.Cents(), integer(v[2]))
			t.Logf("sweep %s cents, overlap %s cents", w.Cents(), z.Cents())
		})
	}
}

func TestEquityAndIntervals(t *testing.T) {
	f := frame(0)
	a := &f.Account
	a.Deficit = Units(1)
	a.Unrealized = Units(80)
	a.PositiveGains = Units(100)
	a.Funding = Units(-10)
	a.Withdrawals = Units(5)
	a.Debits = Units(2)
	a.ExitReserve = Units(3)
	a.Backstop = Units(1)
	a.DayMinimum = Units(90000)
	m := &f.Markets[0]
	m.Position = Units(-1)
	m.Latest = Units(102)
	old := order("old", true, Units(1))
	old.ConfirmedID = "12"
	next := order("next", true, Units(2))
	next.Replaces = old.ID
	trigger := order("wait", false, Units(3))
	trigger.Trigger = true
	f.Orders = []Order{old, old, next, trigger}
	p := must(t, f)
	x := p.Markets[0]
	eq(t, p.Keeper, Units(110069))
	eq(t, p.E, Units(104458))
	eq(t, p.C, Units(90000))
	eq(t, x.Base.Low, Units(-4))
	eq(t, x.Base.High, Units(2))
	eq(t, x.USD.Low, Units(-408))
	eq(t, x.OrderIM, Units(603))
	eq(t, p.IM, Units(703))
	eq(t, x.OI, Units(600))
	eq(t, p.Turnover, Units(603))
	if x.Slots != 3 || x.Overlaps != 1 || x.Fees.sign() == 0 {
		t.Fatal(x)
	}
	f.Orders[1].Base = Units(2)
	if _, err := Reduce(Defaults(), f); err == nil {
		t.Fatal("conflicting confirmed details")
	}
}

func TestConfigAndReference(t *testing.T) {
	c := Defaults()
	c.Budget[Major].H++
	if c.Valid() {
		t.Fatal("looser cap")
	}
	f := frame(0)
	m := &f.Markets[0]
	v := big.NewRat(101, 1)
	m.ApplyReference(reference.Result{Valid: true, F: v, VenueMark: v, K: v, LatestK: v}, m.Session)
	eq(t, m.price(), Units(101))
	m.LongBase = Units(2)
	m.ShortBase = m.LongBase
	m.OILong = Units(202)
	m.OIShort = m.OILong
	if !m.goodOI() {
		t.Fatal("double marked")
	}
	m.OILong = Units(1)
	if ctrl(t, f).Action != Pull {
		t.Fatal("mixed OI")
	}
	f.Complete = false
	if Veto(Defaults(), f, pair(Units(1))).Stop == "" {
		t.Fatal("incomplete")
	}
}

func TestShocks(t *testing.T) {
	f := frame(0, 5, 15)
	f.Markets[0].Position = Units(2)
	f.Markets[1].Position = Units(-1)
	f.Markets[2].Position = Units(-1)
	p := must(t, f)
	for _, s := range []string{"single/BTC", "factor/crypto", "independent", "common", "history", "tier", "severe", "hard endpoints"} {
		if _, ok := p.Stress.Scenarios[s]; !ok {
			t.Fatal(s)
		}
	}
	w := p.Stress.Scenarios["tier"]
	if w.Within || w.Names[15].cmp(Units(400)) < 0 || w.Names[5].cmp(Units(20)) < 0 || p.Stress.Severe.cmp(w.Loss) <= 0 {
		t.Fatal(w)
	}
	f.Markets[2].Position = zero
	f.Markets[0].HistoryBP = 20000
	if !slices.Contains(must(t, f).Stress.Violations, "history") {
		t.Fatal("history")
	}
}

func TestGroups(t *testing.T) {
	f := frame(0, 1, 5, 8)
	a, b := make([]int64, 10080), make([]int64, 10080)
	for i := range a {
		a[i] = int64(i % 2)
		b[i] = -2 * a[i]
	}
	f.History = Estimate(Defaults(), map[int][]int64{0: a, 1: b})
	f.Markets[0].Position = Units(1)
	f.Markets[1].Position = Units(-1)
	p := must(t, f)
	eq(t, p.Net.Gross(), zero)
	eq(t, p.Groups[0].Weights[1], Units(-2))
	eq(t, p.Groups[0].Beta.High, Units(309))
	if p.Groups[0].Variance.sign() <= 0 || p.Groups[0].Factor.cmp(p.Gross) <= 0 {
		t.Fatal(p.Groups[0])
	}
	for _, name := range []string{"component-0", "unknown", "sessions", "tech", "equities", "gold"} {
		if !slices.ContainsFunc(p.Groups, func(g Group) bool { return g.Name == name }) {
			t.Fatal(name)
		}
	}
}

func TestDigestAndPairs(t *testing.T) {
	c := Defaults()
	f := frame(0)
	q := pair(Units(1))
	d := Veto(c, f, q)
	if !d.Valid(c, f, q, f.NowMS) || d.Valid(c, f, q, f.ExpiresMS) || d.Approved[1].Base.sign() == 0 {
		t.Fatal(d)
	}
	if d.Digest != Veto(c, f, q).Digest {
		t.Fatal("unstable")
	}
	f.Hash = "fork"
	if d.Valid(c, f, q, f.NowMS) {
		t.Fatal("fork")
	}
	f.Hash = "head"
	q.Cancel = []string{"pending"}
	if d.Valid(c, f, q, f.NowMS) {
		t.Fatal("cancel")
	}
	q.Cancel = nil
	q.Place[0].Base = Units(3)
	if d.Valid(c, f, q, f.NowMS) {
		t.Fatal("size")
	}
	q.Place[1].Base = integer(1)
	if Veto(c, f, q).Approved[0].Base.sign() != 0 {
		t.Fatal("asymmetric")
	}
}

func TestReplacement(t *testing.T) {
	f := frame(0)
	old := order("old", true, Units(1))
	old.ConfirmedID = "123"
	f.Orders = []Order{old}
	next := order("next", true, Units(1))
	next.Replaces = "old"
	f.Markets[0].FrozenUnits = Units(1).add(Units(1).bp(5000))
	q := Proposal{Place: []Order{next}, Cancel: []string{"old"}}
	d := Veto(Defaults(), f, q)
	n := d.Approved[0].Base
	if n.sign() == 0 || n.cmp(Units(1).bp(5000)) >= 0 {
		t.Fatal(d)
	}
	f.Orders = append(f.Orders, next)
	if Veto(Defaults(), f, q).Approved[0].Base.sign() != 0 {
		t.Fatal("overlap")
	}
}

// These are full frame stresses with both sides still executable. Unlike
// the nominal table they charge entry on all possible turnover.
func TestFailedWaveFrame(t *testing.T) {
	c := Defaults()
	f := frame()
	var wave []Order
	for id, tier := range c.Tier {
		if tier == Network {
			continue
		}
		m := market(id)
		// A one dollar price puts every nominal clip on every seed lot grid.
		m.F, m.Aligned, m.Mark, m.Latest = Units(1), Units(1), Units(1), Units(1)
		m.FrozenUnits = Units(2000)
		f.Markets = append(f.Markets, m)
		largest := int64(0)
		for j, clip := range c.Budget[tier].Clips {
			if clip == 0 {
				continue
			}
			largest = max(largest, clip)
			for _, buy := range []bool{true, false} {
				o := order(fmt.Sprintf("%d-%d-%t", id, j, buy), buy, Units(clip))
				o.Level = j
				o.Market = id
				o.Limit = Units(1)
				f.Orders = append(f.Orders, o)
			}
		}
		o := order(fmt.Sprintf("overlap%d", id), false, Units(largest))
		o.Replaces = "survivor"
		o.Limit = Units(1)
		o.Market = id
		wave = append(wave, o)
	}
	p := must(t, f)
	eq(t, p.IM, Units(6280))
	// With no history all 16 names share the unknown group and its $750 stop.
	if !slices.Contains(p.Stress.Violations, "tier") {
		t.Fatal("unknowns not pooled")
	}
	f.History.Covariance = map[int]map[int]Amount{}
	for _, m := range f.Markets {
		row := map[int]Amount{}
		for _, other := range f.Markets {
			row[other.ID] = zero
		}
		row[m.ID] = Units(1)
		f.History.Covariance[m.ID] = row
	}
	p = must(t, f)
	if len(p.Stress.Violations) > 0 || p.Stress.Ceilings.cmp(Units(1000)) <= 0 {
		t.Fatal(p.Stress.Violations)
	}
	f.Orders = append(f.Orders, wave...)
	bad := must(t, f)
	eq(t, bad.IM, Units(7120))
	if !slices.Contains(bad.Stress.Violations, "tier") || bad.Stress.Insolvent {
		t.Fatal(bad.Stress.Violations)
	}
	t.Logf("all-turnover tier stress before %s, after %s USD18", p.Stress.Scenarios["tier"].Loss, bad.Stress.Scenarios["tier"].Loss)
}

func TestDistanceTier(t *testing.T) {
	f := frame(0)
	m := &f.Markets[0]
	m.Position = Units(-1)
	m.ExitPPM = 0
	m.Tiers = []MarginTier{{MaintenanceBP: 100, MaxLeverage: 50}, {Lower: Units(110), Deduction: Units(11).bp(1000), MaintenanceBP: 200, MaxLeverage: 25}}
	p := must(t, f)
	eq(t, m.mm(Units(120)), Units(13).bp(1000))
	p.E = Units(20)
	bp := distance(f, p)
	if bp < 1700 || bp > 1900 {
		t.Fatalf("distance %d", bp)
	}
	p.E = Units(1)
	if distance(f, p) != 0 {
		t.Fatal("distance should be zero")
	}
}
