package quote

import (
	"math/big"
	"strconv"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/contract"
)

type Int = big.Int
type Rat = big.Rat

var unit = big.NewInt(contract.Scale)

func integer(n int64) *Rat { return big.NewRat(n, 1) }
func decimal(n float64) *Rat {
	r, ok := new(Rat).SetString(strconv.FormatFloat(n, 'g', -1, 64))
	if !ok {
		panic("nonfinite statistic")
	}
	return r
}
func raw(n *Int) *Rat    { return new(Rat).SetFrac(n, unit) }
func scaled(x *Rat) *Int { return new(Int).Quo(new(Int).Mul(x.Num(), unit), x.Denom()) }
func abs(x *Rat) *Rat    { return new(Rat).Abs(x) }
func add(xs ...*Rat) *Rat {
	z := new(Rat)
	for _, x := range xs {
		z.Add(z, x)
	}
	return z
}
func sub(a, b *Rat) *Rat { return new(Rat).Sub(a, b) }
func mul(xs ...*Rat) *Rat {
	z := integer(1)
	for _, x := range xs {
		z.Mul(z, x)
	}
	return z
}
func div(x, y *Rat) *Rat { return new(Rat).Quo(x, y) }
func high(xs ...*Rat) *Rat {
	z := xs[0]
	for _, x := range xs[1:] {
		if x.Cmp(z) > 0 {
			z = x
		}
	}
	return z
}
func low(x, y *Rat) *Rat {
	if x.Cmp(y) < 0 {
		return x
	}
	return y
}
func bp(delta, f *Rat) *Rat { return div(mul(integer(10000), delta), f) }
func positive(x *Rat) bool  { return x != nil && x.Sign() > 0 }
func validRaw(x *Int) bool  { return x != nil && x.Sign() > 0 && x.BitLen() <= 256 }

// sqrtUp rounds only the irrational delay term toward greater protection.
func sqrtUp(x *Rat) *Rat {
	n := new(Int).Mul(x.Num(), new(Int).Mul(unit, unit))
	r := new(Int).Sqrt(new(Int).Quo(n, x.Denom()))
	if new(Int).Mul(new(Int).Mul(r, r), x.Denom()).Cmp(n) < 0 {
		r.Add(r, big.NewInt(1))
	}
	return raw(r)
}
