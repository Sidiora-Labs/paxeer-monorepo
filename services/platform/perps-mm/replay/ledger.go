package replay

import (
	"fmt"
	"math/big"
	"strconv"

	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/perps/keeper"
	r "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/recorder"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/sim"
)

var wad = big.NewInt(1e18)
var usdl = big.NewInt(1e12)

// Only used for canonical fields after the recorder and keeper parity check.
func n(s string) *big.Int {
	if s == "" {
		return new(big.Int)
	}
	x, ok := new(big.Int).SetString(s, 10)
	if !ok {
		panic("non-integer keeper field")
	}
	return x
}
func times(x, y *big.Int) *big.Int { return new(big.Int).Mul(x, y) }
func sub(x, y *big.Int) *big.Int   { return new(big.Int).Sub(x, y) }
func usd(q, p *big.Int) *big.Int   { return new(big.Int).Quo(times(q, p), wad) }

type PnL struct {
	Spread, Inventory, PostedFunding, AccruedFunding, Fees, Net string
	GasWei                                                      string
	UnpricedCalls                                               int
}
type Fill struct {
	Height, TimeMS                              int64
	Tx                                          uint64
	Order, CounterOrder, Base, Price, Fee, Fair string
	Buy, Maker                                  bool
	Markouts                                    map[string]Markout
}
type Point struct {
	Cumulative                               PnL
	CostBasis, FundingBasis, FundingIndex    string
	Height, MS                               int64
	Fair, Mark, Position, Collateral, Equity string
	Valid, Paused                            bool
	Bid, Ask, PublicBid, PublicAsk           string
	Depth                                    []r.Band
	Cancels                                  []Delay
}
type Report struct {
	Kind, Scenario, ManifestHash, JournalDigest, FinalHash                  string
	Model                                                                   Model
	Blocks, EqualBytes, Pending, MissingDelays, ExternalTrades, LostCancels int
	Differences, Vetoes                                                     []string
	Delays                                                                  []Delay
	Orders                                                                  []r.Book
	Attempts                                                                []r.Attempt
	Fills                                                                   []Fill
	PnL                                                                     PnL
	Points                                                                  []Point
	Metrics                                                                 Metrics
	Windows                                                                 []Window
	Gates                                                                   []Gate
}

type ledger struct {
	live                                                        map[string]r.Order
	position, basis, cash, spread, inventory, posted, fees, gas big.Int
	fair                                                        string
}

func (l *ledger) move(fair string) {
	if l.position.Sign() != 0 && fair != l.fair {
		l.inventory.Add(&l.inventory, usd(&l.position, sub(n(fair), n(l.fair))))
	}
	l.fair = fair
}

// Each credit floors and each debit rounds up separately in USDL units.
func (l *ledger) book(amount *big.Int) {
	l.cash.Add(&l.cash, new(big.Int).Div(amount, usdl))
}

// The account sweep posts variation margin without a TradeSettled event.
// Signed floor gives the keeper's long floor and short ceiling.
func (l *ledger) settle(price string) {
	cost := new(big.Int).Div(times(&l.position, n(price)), wad)
	l.book(sub(cost, &l.basis))
	l.basis.Set(cost)
}

func (l *ledger) fill(x Fill) {
	l.settle(x.Price)
	q := n(x.Base)
	if !x.Buy {
		q.Neg(q)
	}
	l.spread.Add(&l.spread, usd(q, sub(n(x.Fair), n(x.Price))))
	l.position.Add(&l.position, q)
	l.basis.Add(&l.basis, usd(q, n(x.Price)))
	l.fees.Add(&l.fees, n(x.Fee))
	l.book(new(big.Int).Neg(n(x.Fee)))
}

func (l *ledger) total(accrued *big.Int) PnL {
	net := new(big.Int).Add(&l.spread, &l.inventory)
	net.Add(net, &l.posted).Add(net, accrued).Sub(net, &l.fees)
	return PnL{Spread: l.spread.String(), Inventory: l.inventory.String(), PostedFunding: l.posted.String(), AccruedFunding: accrued.String(), Fees: l.fees.String(), Net: net.String(), GasWei: l.gas.String()}
}

func (l *ledger) consume(out *Report, b r.Batch, f sim.Frame, house string, blocks []sim.Block) error {
	a, m := f.Accounts["house"], f.Markets[0]
	if l.live == nil {
		l.live = map[string]r.Order{}
		l.cash.Set(a.Record.Collateral.ToBig())
	}
	p := Point{Height: f.Height, MS: f.TimeMS, Fair: m.State.IndexPrice.Dec(), Mark: m.State.MarkPrice.Dec(), Valid: m.State.Fresh && m.Config.Enabled, Paused: f.Paused}
	if len(m.Bids) > 0 {
		p.PublicBid = m.Bids[0].Price
	}
	if len(m.Asks) > 0 {
		p.PublicAsk = m.Asks[0].Price
	}
	unknown := out.PnL.UnpricedCalls
	for _, rc := range f.Receipts {
		if rc.Call.Account != "house" {
			continue
		}
		if rc.PaidWei == "" {
			unknown++
		} else {
			l.gas.Add(&l.gas, n(rc.PaidWei))
		}
		if rc.Call.Op == "cancel" {
			if rc.Error != "" {
				out.LostCancels++
				continue
			}
			p.Cancels = append(p.Cancels, Delay{Blocks: int(f.Height - rc.Sent), MS: f.TimeMS - blocks[rc.Sent-1].TimeMS})
		}
	}
	for _, rec := range b.Records {
		if x := rec.Book; x != nil {
			if o := x.Order; o != nil {
				if o.Owner == house {
					out.Orders = append(out.Orders, *x)
				}
				if o.Status <= 1 {
					l.live[o.ID] = *o
				} else {
					delete(l.live, o.ID)
				}
			} else if x.Checksum != "" {
				p.Depth = x.Depth
			}
		}
		if rec.Transaction != nil {
			out.Attempts = append(out.Attempts, *rec.Transaction)
		}
		if rec.Portfolio != nil {
			p.Collateral = rec.Portfolio.EquityBridge["collateral"]
			p.Equity = rec.Portfolio.EquityBridge["equity"]
		}
		x := rec.Lifecycle
		if x == nil || x.Request {
			continue
		}
		if f.SyntheticIndex != nil && x.At.Tx == uint64(*f.SyntheticIndex) {
			l.move(p.Fair)
		}
		v := x.Fields
		switch x.Name {
		case "Fill":
			maker := v["Maker"] == house
			if v["Taker"] != house {
				out.ExternalTrades++
			}
			if !maker && v["Taker"] != house {
				continue
			}
			if n(l.fair).Sign() <= 0 || x.ExactBase == "" {
				return r.ErrEvidence
			}
			buy, err := strconv.ParseBool(v["TakerIsLong"])
			if err != nil {
				return err
			}
			who, other := "Taker", "Maker"
			if maker {
				who, other = other, who
				buy = !buy
			}
			trade := Fill{Height: f.Height, TimeMS: f.TimeMS, Tx: x.At.Tx, Order: v[who+"OrderId"], CounterOrder: v[other+"OrderId"], Base: x.ExactBase, Price: v["Price"], Fee: v[who+"FeeUsd"], Buy: buy, Maker: maker, Fair: l.fair}
			l.fill(trade)
			out.Fills = append(out.Fills, trade)
		case "PositionFundingApplied":
			if v["User"] == house {
				z := n(v["FundingPaymentUsd"])
				l.posted.Add(&l.posted, z)
				l.book(z)
			}
		}
	}
	l.move(p.Fair)
	l.settle(p.Mark)
	var position, accrued big.Int
	for _, pos := range a.Positions {
		if pos.MarketID != 0 {
			return r.ErrEvidence
		}
		p.CostBasis, p.FundingBasis = pos.CostBasisUsd.Dec(), pos.FundingBasis.Dec()
		position.Set(pos.SizeBase.ToBig())
		if !pos.IsLong {
			position.Neg(&position)
		}
		payment, err := keeper.FundingOwed(pos, m.State.FundingIndex)
		if err != nil {
			return err
		}
		accrued.Set(payment.Usd.BigInt())
	}
	p.FundingIndex = m.State.FundingIndex.Dec()
	p.Position = l.position.String()
	compare := func(name, got, want string) {
		if got != want {
			out.Differences = append(out.Differences, fmt.Sprintf("height %d %s reconstructed %s keeper %s", p.Height, name, got, want))
		}
	}
	compare("position", p.Position, position.String())
	compare("cost basis", new(big.Int).Abs(&l.basis).String(), n(p.CostBasis).String())
	compare("collateral", l.cash.String(), p.Collateral)
	compare("equity", p.Equity, a.Margin.Equity.String())
	compare("queue", r.Checksum(l.live), r.Checksum(b.Checkpoint.Orders))
	for _, o := range l.live {
		if o.Owner != house || o.Status != 1 || o.Deadline > 0 && o.Deadline < uint64(p.MS/1000) {
			continue
		}
		if o.Buy && (p.Bid == "" || n(o.Limit).Cmp(n(p.Bid)) > 0) {
			p.Bid = o.Limit
		}
		if !o.Buy && (p.Ask == "" || n(o.Limit).Cmp(n(p.Ask)) < 0) {
			p.Ask = o.Limit
		}
	}
	out.PnL = l.total(&accrued)
	out.PnL.UnpricedCalls = unknown
	p.Cumulative = out.PnL
	out.Points = append(out.Points, p)
	return nil
}
