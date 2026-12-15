package runner

import (
	"fmt"
	"math/big"
	"time"

	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/perps/keeper"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/contract"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/controls"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/risk"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/sender"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/sim"
)

type book struct {
	Ledger                               controls.Ledger
	Links                                map[string]string
	fair, base, cost, round, posted, gas big.Int
}

func (b *book) post(v *big.Int) {
	// Floor each USDL posting independently, including signed debits.
	b.round.Sub(&b.round, new(big.Int).Mod(v, big.NewInt(contract.USDPerCollateralUnit)))
}
func (b *book) settle(p *big.Int) {
	value := new(big.Int).Div(new(big.Int).Mul(&b.base, p), big.NewInt(contract.Scale))
	b.post(sub(value, &b.cost))
	b.cost.Set(value)
}
func (b *book) apply(block sender.Block, s sender.State, c Config) error {
	f := block.Frame
	a := f.Accounts["house"]
	m := f.Markets[0]
	who := a.Record.Address.Hex()
	hold := map[int]controls.Holding{0: {Base: risk.Raw(position(a)), Fair: risk.Raw(m.State.IndexPrice.ToBig()), Mark: risk.Raw(m.State.MarkPrice.ToBig())}}
	l := &b.Ledger
	if l.Start == nil {
		b.Links = map[string]string{}
		l.Start = hold
		l.Opening = risk.Raw(a.Margin.Equity.BigInt())
		l.Day = time.UnixMilli(f.TimeMS).UTC().Format(time.DateOnly)
	}
	process := func(tx int, events []sim.Event) error {
		for j, e := range events {
			v := e.Args
			switch e.Name {
			case "PositionFundingApplied":
				if v["user"] == who {
					n := number(v["fundingPaymentUsd"])
					b.posted.Add(&b.posted, n)
					b.post(n)
				}
			case "Fill":
				if v["maker"] != who && v["taker"] != who {
					continue
				}
				if v["maker"] != who || v["taker"] == who {
					return fmt.Errorf("nonpassive or self trade")
				}
				var order sender.Order
				for _, o := range s.Orders {
					if o.ID == v["makerOrderId"] {
						order = o
						break
					}
				}
				if order.ID == "" {
					return fmt.Errorf("unjoined fill")
				}
				id := fmt.Sprintf("%s/%d/%d", block.Hash, tx, j)
				b.Links[id] = order.ID
				q, p, fee := number(v["sizeBase"]), number(v["price"]), number(v["makerFeeUsd"])
				if !order.Buy {
					q.Neg(q)
				}
				b.settle(p)
				b.base.Add(&b.base, q)
				b.cost.Add(&b.cost, new(big.Int).Quo(new(big.Int).Mul(q, p), big.NewInt(contract.Scale)))
				b.post(new(big.Int).Neg(fee))
				l.Fills = append(l.Fills, controls.Fill{ID: id, Episode: v["takerOrderId"], MS: f.TimeMS, Base: risk.Raw(q), Price: risk.Raw(p), Fee: risk.Raw(fee), Fair: risk.Raw(&b.fair)})
			}
		}
		return nil
	}
	for i, rc := range f.Receipts {
		if rc.Call.Account == "house" {
			b.gas.Add(&b.gas, number(rc.PaidWei))
		}
		if err := process(i, rc.Events); err != nil {
			return err
		}
	}
	b.fair.Set(m.State.IndexPrice.ToBig())
	if err := process(len(f.Receipts), f.End); err != nil {
		return err
	}
	b.settle(m.State.MarkPrice.ToBig())
	if position(a).Cmp(&b.base) != 0 {
		return fmt.Errorf("base mismatch at %d", f.Height)
	}
	funding := new(big.Int).Set(&b.posted)
	for _, p := range a.Positions {
		z, err := keeper.FundingOwed(p, m.State.FundingIndex)
		if err != nil {
			return err
		}
		funding.Add(funding, z.Usd.BigInt())
	}
	l.Funding = risk.Raw(funding)
	l.Rounding = risk.Raw(&b.round)
	l.RoundingEvidence = "signed USDL floor per fee, variation and posted funding"
	l.Gas = risk.Raw(new(big.Int).Mul(&b.gas, big.NewInt(c.GasUSD)))
	l.End = hold
	l.Closing = risk.Raw(a.Margin.Equity.BigInt())
	return nil
}
