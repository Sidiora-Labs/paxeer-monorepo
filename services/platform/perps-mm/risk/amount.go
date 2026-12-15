// Package risk computes offline house reservations and short-lived vetoes.
package risk

import (
	"math/big"
	"strconv"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/contract"
)

// Amount is an immutable signed integer in 18-decimal venue units. Its zero
// value is zero. JSON uses quoted raw integers, including in decision digests.
type Amount struct{ n *big.Int }

func Raw(n *big.Int) Amount { return Amount{new(big.Int).Set(n)} }
func (a Amount) Raw() *big.Int {
	if a.n == nil {
		return new(big.Int)
	}
	return new(big.Int).Set(a.n)
}
func (a Amount) String() string               { return a.Raw().String() }
func (a Amount) MarshalText() ([]byte, error) { return []byte(a.String()), nil }
func (a *Amount) UnmarshalText(b []byte) error {
	n, ok := new(big.Int).SetString(string(b), 10)
	if !ok || n.String() != string(b) {
		return strconv.ErrSyntax
	}
	*a = Amount{n}
	return nil
}
func integer(n int64) Amount { return Amount{big.NewInt(n)} }
func Units(n int64) Amount   { return integer(n).mul(integer(contract.Scale)) }
func (a Amount) sign() int {
	if a.n == nil {
		return 0
	}
	return a.n.Sign()
}
func (a Amount) cmp(b Amount) int       { return a.Raw().Cmp(b.Raw()) }
func (a Amount) add(b Amount) Amount    { return Amount{new(big.Int).Add(a.Raw(), b.Raw())} }
func (a Amount) sub(b Amount) Amount    { return Amount{new(big.Int).Sub(a.Raw(), b.Raw())} }
func (a Amount) mul(b Amount) Amount    { return Amount{new(big.Int).Mul(a.Raw(), b.Raw())} }
func (a Amount) abs() Amount            { return Amount{new(big.Int).Abs(a.Raw())} }
func (a Amount) neg() Amount            { return Amount{new(big.Int).Neg(a.Raw())} }
func (a Amount) floor(b Amount) Amount  { return Amount{new(big.Int).Div(a.Raw(), b.Raw())} }
func (a Amount) ceil(b Amount) Amount   { return a.neg().floor(b).neg() }
func (a Amount) lots(lot Amount) Amount { return a.floor(lot).mul(lot) }
func (a Amount) value(p Amount) Amount  { return a.mul(p).ceil(Units(1)) }
func (a Amount) bp(rate int64) Amount   { return a.mul(integer(rate)).ceil(integer(10000)) }
func (a Amount) debit() Amount {
	atom := integer(contract.USDPerCollateralUnit)
	return a.ceil(atom).mul(atom)
}
func hi(a Amount, rest ...Amount) Amount {
	for _, b := range rest {
		if b.cmp(a) > 0 {
			a = b
		}
	}
	return a
}
func lo(a Amount, rest ...Amount) Amount {
	for _, b := range rest {
		if b.cmp(a) < 0 {
			a = b
		}
	}
	return a
}
func reaches(a, b Amount, rate int64) bool {
	return a.mul(integer(10000)).cmp(b.mul(integer(rate))) >= 0
}

var zero Amount

type Interval struct{ Low, High Amount }

func (i Interval) Gross() Amount           { return hi(i.Low.abs(), i.High.abs()) }
func (i Interval) add(j Interval) Interval { return Interval{i.Low.add(j.Low), i.High.add(j.High)} }

// weight rounds outwards, reversing endpoints for negative betas.
func (i Interval) weight(w Amount) Interval {
	if w.sign() < 0 {
		i.Low, i.High = i.High, i.Low
	}
	return Interval{i.Low.mul(w).floor(Units(1)), i.High.value(w)}
}

// limit rounds capacity down. Charges use bp and round up.
func (a Amount) limit(bp int64) Amount { return a.mul(integer(bp)).floor(integer(10000)) }
