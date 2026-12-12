package l17

import (
	"math/big"
	"strings"
)

// LaunchTokenDecimals is fixed by SidioraERC20.decimals on chain 125.
const LaunchTokenDecimals = 6

const rawReserveBasis = "raw_quote_per_raw_base"

// Holding overlays the transfer ledger on the trade basis, never adding a
// transfer to an already counted buy. A complete ledger omits zero balances.
type Holding struct {
	Token, Pool, Balance, PriceWad string
	Decimals                       *int
}

func (h Holding) Apply(p Position, wallet string, w Watermark) (Position, error) {
	if p.PositionID == "" {
		p = Position{PositionID: "125:" + wallet + ":" + h.Token, ChainID: "125", Wallet: wallet, TokenAddress: h.Token, KnownQuantityRaw: "0", UnknownQuantityRaw: "0", BalanceRaw: "0", KnownRemainingCostUsdlRaw: "0", KnownRealizedSubtotalUsdlRaw: "0", RealizedBasisQuality: statusComplete}
	}
	p.SourceWatermark = w
	if h.Balance != "" {
		balance, e := uint256(h.Balance)
		if e != nil {
			return p, e
		}
		known, e := uint256(p.KnownQuantityRaw)
		if e != nil {
			return p, e
		}
		if known.Cmp(balance) > 0 {
			cost, e := number(p.KnownRemainingCostUsdlRaw, false, 156)
			if e != nil {
				return p, e
			}
			// Proportional floor on disposal, preserving the residual in inventory.
			disposed := new(big.Int).Sub(known, balance)
			disposed.Mul(disposed, cost).Quo(disposed, known)
			p.KnownRemainingCostUsdlRaw = cost.Sub(cost, disposed).String()
			known.Set(balance)
		}
		p.BalanceRaw = h.Balance
		p.KnownQuantityRaw = known.String()
		p.UnknownQuantityRaw = new(big.Int).Sub(balance, known).String()
	}
	if h.PriceWad != "" && h.PriceWad != "0" {
		n, e := uint256(h.PriceWad)
		if e != nil {
			return p, e
		}
		// Swap logs and stats quote raw USDL per raw token, scaled by WAD.
		// Convert to whole units only when we know the token scale.
		quoteDecimals := 6
		ratio := new(big.Rat).SetFrac(n, big.NewInt(1e18))
		basis := rawReserveBasis
		if h.Decimals != nil {
			if *h.Decimals < 0 || *h.Decimals > 255 {
				return p, ErrInvalid
			}
			scale := new(big.Int).Exp(big.NewInt(10), big.NewInt(int64(*h.Decimals)), nil)
			ratio.Mul(ratio, new(big.Rat).SetFrac(scale, big.NewInt(1_000_000)))
			basis = "provider_display"
		}
		p.MarkPrice = &Price{Numerator: ratio.Num().String(), Denominator: ratio.Denom().String(),
			BaseAsset:  AssetRef{Kind: tokenERC20, ChainID: ptr("125"), Address: ptr(h.Token), Decimals: h.Decimals},
			QuoteAsset: AssetRef{Kind: tokenERC20, ChainID: ptr("125"), Address: ptr(strings.ToLower("0x85FcD13735F4309833A503EE804ea32395851479")), CurrencyCode: ptr(symbolUSDL), Decimals: &quoteDecimals},
			Source:     PriceSource{Kind: "external_display", AmountBasis: basis, ProviderID: ptr("launchpad.stats"), SourceReference: ptr("pool:" + h.Pool), ObservedAt: w.ObservedAt}}
		p.PricingQuality = "priced"
	} else if p.MarkPrice == nil {
		p.PricingQuality = "unpriced"
	}
	out, _, err := DeriveDisplay(p)
	return out, err
}
