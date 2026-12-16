package controls

import (
	"fmt"
	"math/big"
	"time"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/contract"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/risk"
)

type Amount = risk.Amount

func sum(xs ...Amount) Amount {
	n := new(big.Int)
	for _, x := range xs {
		n.Add(n, x.Raw())
	}
	return risk.Raw(n)
}
func neg(x Amount) Amount     { return risk.Raw(new(big.Int).Neg(x.Raw())) }
func mul(x, y Amount) Amount  { return risk.Raw(new(big.Int).Mul(x.Raw(), y.Raw())) }
func dollars(x Amount) Amount { return risk.Raw(new(big.Int).Quo(x.Raw(), big.NewInt(contract.Scale))) }

type Holding struct{ Base, Fair, Mark Amount }
type Fill struct {
	ID, Episode            string
	MS                     int64
	Market                 int
	Base, Price, Fair, Fee Amount // signed base, fair immediately before this match
}
type Ledger struct {
	Day                                                           string
	Opening, Closing                                              Amount // pinned keeper equity
	Start, End                                                    map[int]Holding
	Fills                                                         []Fill
	Funding, Gas, Transfers, Collateral, Deficit, Rounding, Hedge Amount
	RoundingEvidence                                              string
}
type Attribution struct {
	Fills                                  int
	Spread, Inventory, Fees, Volume, Basis Amount
}
type Bridge struct {
	Opening, Closing, Spread, Inventory, Fees, Funding, Gas, Basis, Transfers, Collateral, Deficit, Rounding, Hedge, Net, Residue, Bound Amount
	Markets                                                                                                                              map[int]Attribution
	Stop                                                                                                                                 bool
	Gap                                                                                                                                  string
}

func basis(h Holding) Amount { return mul(h.Base, sum(h.Mark, neg(h.Fair))) }

// Reconcile uses a common 10^36 numerator through all fills. Gas and
// external hedge P&L affect economic net, never the keeper balance.
func Reconcile(l Ledger) Bridge {
	b := Bridge{Opening: l.Opening, Closing: l.Closing, Funding: l.Funding, Gas: l.Gas, Transfers: l.Transfers, Collateral: l.Collateral, Deficit: l.Deficit, Rounding: l.Rounding, Hedge: l.Hedge, Markets: map[int]Attribution{}}
	fail := func(why string) Bridge { b.Stop = true; b.Gap = why; return b }
	day, err := time.Parse(time.DateOnly, l.Day)
	if err != nil || len(l.Start) == 0 || len(l.End) != len(l.Start) || l.Gas.Raw().Sign() < 0 || l.Rounding.Raw().Sign() != 0 && l.RoundingEvidence == "" {
		return fail("ledger boundary or rounding evidence")
	}
	work := map[int]Holding{}
	for id, h := range l.Start {
		if id < 0 || id >= len(contract.Seed()) || h.Fair.Raw().Sign() <= 0 || h.Mark.Raw().Sign() <= 0 {
			return fail("opening mark")
		}
		work[id] = h
	}
	seen := map[string]bool{}
	last := day.UnixMilli()
	for _, f := range l.Fills {
		h, ok := work[f.Market]
		if !ok || f.ID == "" || seen[f.ID] || f.MS < last || f.MS >= day.AddDate(0, 0, 1).UnixMilli() || f.Price.Raw().Sign() <= 0 || f.Fair.Raw().Sign() <= 0 || f.Base.Raw().Sign() == 0 {
			return fail("fill identity, clock or exact base")
		}
		last = f.MS
		seen[f.ID] = true
		a := b.Markets[f.Market]
		a.Fills++
		a.Inventory = sum(a.Inventory, mul(h.Base, sum(f.Fair, neg(h.Fair))))
		a.Spread = sum(a.Spread, mul(f.Base, sum(f.Fair, neg(f.Price))))
		a.Fees = sum(a.Fees, f.Fee)
		a.Volume = sum(a.Volume, mul(risk.Raw(new(big.Int).Abs(f.Base.Raw())), f.Price))
		h.Fair = f.Fair
		h.Base = sum(h.Base, f.Base)
		work[f.Market] = h
		b.Markets[f.Market] = a
	}
	for id, h := range work {
		end, ok := l.End[id]
		if !ok || end.Fair.Raw().Sign() <= 0 || end.Mark.Raw().Sign() <= 0 || h.Base.Raw().Cmp(end.Base.Raw()) != 0 {
			return fail("closing base or mark")
		}
		a := b.Markets[id]
		a.Inventory = sum(a.Inventory, mul(h.Base, sum(end.Fair, neg(h.Fair))))
		a.Basis = sum(basis(end), neg(basis(l.Start[id])))
		b.Inventory = sum(b.Inventory, a.Inventory)
		b.Spread = sum(b.Spread, a.Spread)
		b.Fees = sum(b.Fees, a.Fees)
		b.Basis = sum(b.Basis, a.Basis)
		a.Volume = dollars(a.Volume)
		a.Inventory = dollars(a.Inventory)
		a.Spread = dollars(a.Spread)
		a.Basis = dollars(a.Basis)
		b.Markets[id] = a
	}
	total := dollars(sum(b.Inventory, b.Spread, b.Basis))
	b.Inventory = dollars(b.Inventory)
	b.Spread = dollars(b.Spread)
	// Preserve the final raw unit when separately displayed terms truncate.
	b.Basis = sum(total, neg(b.Inventory), neg(b.Spread))
	keeper := sum(total, neg(l.Deficit), l.Collateral, l.Rounding, l.Funding, neg(b.Fees))
	b.Net = sum(keeper, l.Hedge, neg(l.Gas))
	b.Residue = sum(l.Closing, neg(l.Opening), neg(keeper), neg(l.Transfers))
	if b.Residue.Raw().Sign() != 0 {
		return fail(fmt.Sprintf("ledger gap %s raw USD exceeds zero bound", b.Residue))
	}
	return b
}

func (d *Desk) RecordDay(now int64, l Ledger) (Bridge, error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	b := Reconcile(l)
	return b, d.append(event{MS: now, Kind: "ledger", Reason: b.Gap, Ledger: &l, Bridge: &b})
}
