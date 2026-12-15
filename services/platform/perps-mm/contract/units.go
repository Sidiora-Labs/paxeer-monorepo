package contract

import (
	"errors"
	"math/big"
)

const Scale int64 = 1_000_000_000_000_000_000
const USDPerCollateralUnit int64 = 1_000_000_000_000

type Market struct {
	Symbol                      string
	SizeDecimals, PriceDecimals uint8
}

// Seed returns discovery data by ID. Live configuration must be pinned separately.
func Seed() [18]Market {
	return [18]Market{
		{"BTC", 5, 1}, {"ETH", 4, 2}, {"SOL", 2, 3}, {"AVAX", 2, 3}, {"LINK", 1, 3},
		{"TSLA", 3, 2}, {"NVDA", 3, 2}, {"NAS100", 4, 1}, {"XAU", 4, 1}, {"SPX500", 4, 1},
		{"GOOGL", 3, 2}, {"PAX", 0, 5}, {"SID", 0, 5}, {"HYPE", 2, 3}, {"XRP", 0, 4},
		{"ASTER", 0, 5}, {"TRUMP", 1, 3}, {"BNB", 3, 2},
	}
}

var ErrRange = errors.New("invalid venue scale or uint256 amount")

func (m Market) Steps() (tick, lot *big.Int, err error) {
	if int(m.SizeDecimals)+int(m.PriceDecimals) > 6 {
		return nil, nil, ErrRange
	}
	step := func(n uint8) *big.Int { return new(big.Int).Exp(big.NewInt(10), big.NewInt(18-int64(n)), nil) }
	return step(m.PriceDecimals), step(m.SizeDecimals), nil
}
func unsigned(n *big.Int) bool { return n != nil && n.Sign() >= 0 && n.BitLen() <= 256 }
func mulDiv(a, b, d *big.Int, up bool) (*big.Int, error) {
	if !unsigned(a) || !unsigned(b) || !unsigned(d) || d.Sign() == 0 {
		return nil, ErrRange
	}
	q, r := new(big.Int).QuoRem(new(big.Int).Mul(a, b), d, new(big.Int))
	if up && r.Sign() != 0 {
		q.Add(q, big.NewInt(1))
	}
	if !unsigned(q) {
		return nil, ErrRange
	}
	return q, nil
}

// RoundPrice rounds the exact rational numerator/denominator outwards in ticks.
func (m Market) RoundPrice(numerator, denominator *big.Int, bid bool) (*big.Int, error) {
	tick, _, err := m.Steps()
	if err != nil || !unsigned(denominator) {
		return nil, ErrRange
	}
	count, err := mulDiv(numerator, big.NewInt(1), new(big.Int).Mul(denominator, tick), !bid)
	if err != nil {
		return nil, err
	}
	price := count.Mul(count, tick)
	if !unsigned(price) || price.Sign() == 0 {
		return nil, ErrRange
	}
	return price, nil
}

// Base floors a USD18 request to lots, including sizeOrder's intermediate overflow check.
func (m Market) Base(usd, price *big.Int) (*big.Int, error) {
	_, lot, err := m.Steps()
	if err != nil || !unsigned(usd) || new(big.Int).Mul(usd, big.NewInt(Scale)).BitLen() > 256 {
		return nil, ErrRange
	}
	base, err := mulDiv(usd, big.NewInt(Scale), price, false)
	if err != nil {
		return nil, err
	}
	return base.Mul(base.Quo(base, lot), lot), nil
}

// MarkedUSD converts exact base to the floored USD18 used by both OI views.
func MarkedUSD(base, mark *big.Int) (*big.Int, error) {
	if !unsigned(mark) || mark.Sign() == 0 {
		return nil, ErrRange
	}
	return mulDiv(base, mark, big.NewInt(Scale), false)
}

// RequestUSD rounds up to preserve the intended lot count at the sizing price.
func RequestUSD(base, price *big.Int) (*big.Int, error) {
	if !unsigned(price) || price.Sign() == 0 {
		return nil, ErrRange
	}
	return mulDiv(base, price, big.NewInt(Scale), true)
}
func Collateral(usd *big.Int, debit bool) (*big.Int, error) {
	return mulDiv(usd, big.NewInt(1), big.NewInt(USDPerCollateralUnit), debit)
}
func USDFromCollateral(tokens *big.Int) (*big.Int, error) {
	return mulDiv(tokens, big.NewInt(USDPerCollateralUnit), big.NewInt(1), false)
}

// VerifyOI checks already marked USD against independently recovered base.
func (o GetOpenInterestResult) VerifyOI(longBase, shortBase, mark *big.Int) error {
	long, err := MarkedUSD(longBase, mark)
	if err != nil {
		return err
	}
	short, err := MarkedUSD(shortBase, mark)
	if err != nil {
		return err
	}
	if !unsigned(o.LongOI) || !unsigned(o.ShortOI) || long.Cmp(o.LongOI) != 0 || short.Cmp(o.ShortOI) != 0 || longBase.Cmp(shortBase) != 0 {
		return errors.New("inconsistent open interest")
	}
	return nil
}
