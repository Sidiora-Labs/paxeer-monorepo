package reference

import (
	"math/big"
	"slices"
)

// Rat represents exact ratios of integers, including half-ticks and converted sizes.
// All inputs and published results are immutable by convention.
type Rat = big.Rat

func number(n int64) *Rat      { return big.NewRat(n, 1) }
func mul(a, b *Rat) *Rat       { return new(Rat).Mul(a, b) }
func div(a, b *Rat) *Rat       { return new(Rat).Quo(a, b) }
func sub(a, b *Rat) *Rat       { return new(Rat).Sub(a, b) }
func positive(a *Rat) bool     { return a != nil && a.Sign() > 0 }
func mean(a, b *Rat) *Rat      { return div(new(Rat).Add(a, b), number(2)) }
func realValue(a *Rat) float64 { v, _ := a.Float64(); return v }
func median(a []*Rat) *Rat {
	slices.SortFunc(a, (*Rat).Cmp)
	return mean(a[(len(a)-1)/2], a[len(a)/2])
}
func deviation(p, f *Rat) *Rat { return new(Rat).Abs(mul(number(10000), div(sub(p, f), f))) }

type Conversion struct {
	Verified                 bool
	Multiplier, USDLPerQuote *Rat
}

func (u Conversion) factor() *Rat {
	if !u.Verified || !positive(u.Multiplier) || !positive(u.USDLPerQuote) {
		return nil
	}
	return mul(u.Multiplier, u.USDLPerQuote)
}

type Level struct {
	Price, Size *Rat
	House       bool
}
type Book struct {
	Symbol, Reader, Upstream string
	MS                       int64
	Units                    Conversion
	Bids, Asks               []Level
	Accessible               bool
}
type Curve struct {
	Reader, Upstream string
	MS               int64
	Bids, Asks       []Level
	Mid, SpreadBP    *Rat
	Accessible       bool
}

// ReadBook converts price by multiplier * FX and base size by 1/multiplier.
func ReadBook(b Book) (Curve, string) {
	factor := b.Units.factor()
	if factor == nil {
		return Curve{}, "conversion"
	}
	if b.Reader == "" || b.Upstream == "" || b.Symbol == "" {
		return Curve{}, "provenance"
	}
	side := func(in []Level, sign int) []Level {
		var out []Level
		for _, l := range in {
			if l.House {
				continue
			}
			if !positive(l.Price) || !positive(l.Size) {
				return nil
			}
			out = append(out, Level{Price: mul(l.Price, factor), Size: div(l.Size, b.Units.Multiplier)})
		}
		slices.SortStableFunc(out, func(a, b Level) int { return sign * a.Price.Cmp(b.Price) })
		return out
	}
	c := Curve{Reader: b.Reader, Upstream: b.Upstream, MS: b.MS, Bids: side(b.Bids, -1), Asks: side(b.Asks, 1), Accessible: b.Accessible}
	if len(c.Bids) == 0 || len(c.Asks) == 0 {
		return Curve{}, "one_sided"
	}
	bid, ask := c.Bids[0].Price, c.Asks[0].Price
	if bid.Cmp(ask) > 0 {
		return Curve{}, "crossed"
	}
	c.Mid = mean(bid, ask)
	c.SpreadBP = mul(number(10000), div(sub(ask, bid), c.Mid))
	return c, ""
}

// Depth excludes the largest contributor to each side before taking the weaker side.
func Depth(curves []Curve, f *Rat) *Rat {
	if !positive(f) {
		return number(0)
	}
	side := func(bids bool) *Rat {
		seen := map[string]bool{}
		total, largest := number(0), number(0)
		for _, c := range curves {
			if !c.Accessible || c.Upstream == "" || seen[c.Upstream] {
				continue
			}
			seen[c.Upstream] = true
			levels := c.Asks
			if bids {
				levels = c.Bids
			}
			amount := number(0)
			for _, l := range levels {
				if !l.House && positive(l.Price) && positive(l.Size) && deviation(l.Price, f).Cmp(number(100)) <= 0 {
					amount.Add(amount, mul(l.Price, l.Size))
				}
			}
			total.Add(total, amount)
			if amount.Cmp(largest) > 0 {
				largest = amount
			}
		}
		return sub(total, largest)
	}
	a, b := side(true), side(false)
	if a.Cmp(b) < 0 {
		return a
	}
	return b
}

// D takes one slot per scheduled open minute of the previous seven days.
func D(current *Rat, minutes []*Rat) *Rat {
	if !positive(current) || len(minutes) == 0 {
		return number(0)
	}
	a := slices.Clone(minutes)
	for i, v := range a {
		if !positive(v) {
			a[i] = number(0)
		}
	}
	slices.SortFunc(a, (*Rat).Cmp)
	p := a[(len(a)-1)/10]
	if p.Cmp(current) < 0 {
		return p
	}
	return current
}
