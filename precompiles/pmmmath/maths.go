// SPDX-License-Identifier: BUSL-1.1
package pmmmath

import (
	"math/big"

	"github.com/ethereum/go-ethereum/common"
)

type OracleCurveParams struct {
	KWad               *big.Int `json:"kWad"`
	A0Ms               *big.Int `json:"a0Ms"`
	TauMemMs           *big.Int `json:"tauMemMs"`
	ToxicWindowMs      *big.Int `json:"toxicWindowMs"`
	ToxicThetaWad      *big.Int `json:"toxicThetaWad"`
	GammaWad           *big.Int `json:"gammaWad"`
	TargetBaseShareWad *big.Int `json:"targetBaseShareWad"`
	QSoftWad           *big.Int `json:"qSoftWad"`
	QMaxWad            *big.Int `json:"qMaxWad"`
}

type OracleFeeParams struct {
	BetaPips             *big.Int `json:"betaPips"`
	FeeFloorPips         *big.Int `json:"feeFloorPips"`
	FeeMaxPips           *big.Int `json:"feeMaxPips"`
	FeeFallbackFloorPips *big.Int `json:"feeFallbackFloorPips"`
	FeeFallbackMaxPips   *big.Int `json:"feeFallbackMaxPips"`
	ZWad                 *big.Int `json:"zWad"`
	LeadMs               *big.Int `json:"leadMs"`
	SigmaFloorWad        *big.Int `json:"sigmaFloorWad"`
	SigmaCapWad          *big.Int `json:"sigmaCapWad"`
	AlphaWad             *big.Int `json:"alphaWad"`
	CStaticPips          *big.Int `json:"cStaticPips"`
}

type OracleGuardParams struct {
	DMarkWad           *big.Int `json:"dMarkWad"`
	DEmaWad            *big.Int `json:"dEmaWad"`
	TauEmaMs           *big.Int `json:"tauEmaMs"`
	BandWad            *big.Int `json:"bandWad"`
	BandFallbackWad    *big.Int `json:"bandFallbackWad"`
	AFreshMs           *big.Int `json:"aFreshMs"`
	AStaleMs           *big.Int `json:"aStaleMs"`
	JMaxWad            *big.Int `json:"jMaxWad"`
	NConf              *big.Int `json:"nConf"`
	NOk                *big.Int `json:"nOk"`
	MinSources         *big.Int `json:"minSources"`
	CDispersionMaxPips *big.Int `json:"cDispersionMaxPips"`
	PriceMinWad        *big.Int `json:"priceMinWad"`
	PriceMaxWad        *big.Int `json:"priceMaxWad"`
}

type OracleCapParams struct {
	CapTradeWad      *big.Int `json:"capTradeWad"`
	CapBlockWad      *big.Int `json:"capBlockWad"`
	CapWindowWad     *big.Int `json:"capWindowWad"`
	CapWindowSeconds *big.Int `json:"capWindowSeconds"`
}

type OraclePoolParams struct {
	Curve OracleCurveParams `json:"curve"`
	Fee   OracleFeeParams   `json:"fee"`
	Guard OracleGuardParams `json:"guard"`
	Cap   OracleCapParams   `json:"cap"`
}

type OraclePoolConfig struct {
	BaseIsCurrency0 bool             `json:"baseIsCurrency0"`
	BaseMarket      *big.Int         `json:"baseMarket"`
	QuoteMarket     *big.Int         `json:"quoteMarket"`
	BaseDecimals    *big.Int         `json:"baseDecimals"`
	QuoteDecimals   *big.Int         `json:"quoteDecimals"`
	Curve           common.Address   `json:"curve"`
	Params          OraclePoolParams `json:"params"`
}

type OraclePoolState struct {
	ReserveBase          *big.Int `json:"reserveBase"`
	ReserveQuote         *big.Int `json:"reserveQuote"`
	RefBase              *big.Int `json:"refBase"`
	RefQuote             *big.Int `json:"refQuote"`
	TotalShares          *big.Int `json:"totalShares"`
	AnchorWad            *big.Int `json:"anchorWad"`
	LastPriceWad         *big.Int `json:"lastPriceWad"`
	PendingPriceWad      *big.Int `json:"pendingPriceWad"`
	EmaPriceWad          *big.Int `json:"emaPriceWad"`
	LastBaseTimestampMs  *big.Int `json:"lastBaseTimestampMs"`
	LastQuoteTimestampMs *big.Int `json:"lastQuoteTimestampMs"`
	LastReanchorMs       *big.Int `json:"lastReanchorMs"`
	EmaUpdatedMs         *big.Int `json:"emaUpdatedMs"`
	Sigma2Wad            *big.Int `json:"sigma2Wad"`
	KEffWad              *big.Int `json:"kEffWad"`
	ToxicQStartWad       *big.Int `json:"toxicQStartWad"`
	ToxicWindowStartMs   *big.Int `json:"toxicWindowStartMs"`
	BlockNumberUsed      *big.Int `json:"blockNumberUsed"`
	BlockValueUsed       *big.Int `json:"blockValueUsed"`
	WindowId             *big.Int `json:"windowId"`
	WindowValueUsed      *big.Int `json:"windowValueUsed"`
	Mode                 *big.Int `json:"mode"`
	ConfirmCount         *big.Int `json:"confirmCount"`
	OkCount              *big.Int `json:"okCount"`
}

type MarketRound struct {
	IndexPrice        *big.Int `json:"indexPrice"`
	MarkPrice         *big.Int `json:"markPrice"`
	TimestampMs       *big.Int `json:"timestampMs"`
	NewestSourceMs    *big.Int `json:"newestSourceMs"`
	Sources           *big.Int `json:"sources"`
	ReportingPowerBps *big.Int `json:"reportingPowerBps"`
	DispersionBps     *big.Int `json:"dispersionBps"`
	RoundSeq          *big.Int `json:"roundSeq"`
	Fresh             bool     `json:"fresh"`
	Ok                bool     `json:"ok"`
}

type SwapInput struct {
	Config           OraclePoolConfig `json:"config"`
	State            OraclePoolState  `json:"state"`
	BaseRound        MarketRound      `json:"baseRound"`
	QuoteRound       MarketRound      `json:"quoteRound"`
	BaseIn           bool             `json:"baseIn"`
	ExactIn          bool             `json:"exactIn"`
	Amount           *big.Int         `json:"amount"`
	PriceLimitWad    *big.Int         `json:"priceLimitWad"`
	ProtocolShareBps *big.Int         `json:"protocolShareBps"`
	NowMs            *big.Int         `json:"nowMs"`
	BlockNumber      *big.Int         `json:"blockNumber"`
	BlockTimestamp   *big.Int         `json:"blockTimestamp"`
}

type SwapResult struct {
	AmountIn         *big.Int        `json:"amountIn"`
	AmountOut        *big.Int        `json:"amountOut"`
	FeeAmount        *big.Int        `json:"feeAmount"`
	ProtocolFee      *big.Int        `json:"protocolFee"`
	FeePips          *big.Int        `json:"feePips"`
	OraclePriceWad   *big.Int        `json:"oraclePriceWad"`
	AnchorWad        *big.Int        `json:"anchorWad"`
	MarginalAfterWad *big.Int        `json:"marginalAfterWad"`
	ModeBefore       *big.Int        `json:"modeBefore"`
	ModeAfter        *big.Int        `json:"modeAfter"`
	Reason           *big.Int        `json:"reason"`
	State            OraclePoolState `json:"state"`
}

type curveError string

func fail(name string) { panic(curveError(name)) }
func integer(s string) *big.Int {
	x, ok := new(big.Int).SetString(s, 10)
	if !ok {
		panic("invalid integer constant")
	}
	return x
}
func n(x int64) *big.Int { return big.NewInt(x) }

var (
	wad          = integer("1000000000000000000")
	reserveLimit = new(big.Int).Lsh(n(1), 112)
	parMarket    = integer("18446744073709551615")
)

func check(x *big.Int) *big.Int {
	if x == nil || x.Sign() < 0 || x.BitLen() > 256 {
		fail("OracleMathOverflow")
	}
	return x
}
func add(a, b *big.Int) *big.Int { return check(new(big.Int).Add(a, b)) }
func sub(a, b *big.Int) *big.Int { return check(new(big.Int).Sub(a, b)) }
func mul(a, b *big.Int) *big.Int { return check(new(big.Int).Mul(a, b)) }
func div(a, b *big.Int) *big.Int {
	if b.Sign() == 0 {
		fail("OracleMathOverflow")
	}
	return check(new(big.Int).Quo(a, b))
}
func md(a, b, d *big.Int, up bool) *big.Int {
	check(a)
	check(b)
	check(d)
	if d.Sign() == 0 {
		fail("OracleMathOverflow")
	}
	product := new(big.Int).Mul(a, b)
	q, r := new(big.Int), new(big.Int)
	q.QuoRem(product, d, r)
	if up && r.Sign() != 0 {
		q.Add(q, n(1))
	}
	return check(q)
}
func down(a, b, d *big.Int) *big.Int { return md(a, b, d, false) }
func up(a, b, d *big.Int) *big.Int   { return md(a, b, d, true) }
func min(a, b *big.Int) *big.Int {
	if a.Cmp(b) < 0 {
		return a
	}
	return b
}
func max(a, b *big.Int) *big.Int {
	if a.Cmp(b) > 0 {
		return a
	}
	return b
}
func absDiff(a, b *big.Int) *big.Int { return new(big.Int).Abs(new(big.Int).Sub(a, b)) }
func sqrt(a *big.Int, up bool) *big.Int {
	check(a)
	r := new(big.Int).Sqrt(a)
	if up && new(big.Int).Mul(r, r).Cmp(a) < 0 {
		r.Add(r, n(1))
	}
	return r
}
func bounded(xs ...*big.Int) {
	for _, x := range xs {
		check(x)
		if x.Cmp(reserveLimit) >= 0 {
			fail("OracleMathOverflow")
		}
	}
}
func primitive(pi, k *big.Int, reserves ...*big.Int) {
	bounded(reserves...)
	check(pi)
	check(k)
	if k.Cmp(wad) > 0 {
		fail("OracleMathOverflow")
	}
}

func integrate(v0, v1, v2, pi, k *big.Int, roundUp bool) *big.Int {
	primitive(pi, k, v0, v1, v2)
	if v0.Cmp(v1) < 0 || v1.Cmp(v2) < 0 || v2.Sign() == 0 {
		fail("OracleMathOverflow")
	}
	fair := md(pi, sub(v1, v2), wad, roundUp)
	if k.Sign() == 0 {
		return fair
	}
	ratio := md(md(v0, v0, v1, roundUp), wad, v2, roundUp)
	return md(fair, add(sub(wad, k), md(k, ratio, wad, roundUp)), wad, roundUp)
}

func solveTarget(v, s, pi, k *big.Int) *big.Int {
	primitive(pi, k, v, s)
	if v.Sign() == 0 {
		fail("OracleMathOverflow")
	}
	if s.Sign() == 0 {
		return new(big.Int).Set(v)
	}
	if k.Sign() == 0 {
		return add(v, up(s, wad, pi))
	}
	q := up(up(s, wad, pi), wad, v)
	root := sqrt(add(mul(wad, wad), mul(mul(n(4), k), q)), true)
	return up(v, add(wad, up(sub(root, wad), wad, mul(n(2), k))), wad)
}

func solveTrade(v0, v1, delta, pi, k *big.Int) *big.Int {
	primitive(pi, k, v0, v1, delta)
	if v0.Cmp(v1) < 0 || v1.Sign() == 0 {
		fail("OracleMathOverflow")
	}
	if delta.Sign() == 0 {
		return new(big.Int).Set(v1)
	}
	d := down(delta, wad, pi)
	if k.Sign() == 0 {
		return sub(v1, min(d, sub(v1, n(1))))
	}
	if k.Cmp(wad) == 0 {
		return max(n(1), min(v1, up(v0, v0, add(down(v0, v0, v1), d))))
	}
	a := up(k, up(v0, v0, v1), wad)
	t := down(sub(wad, k), v1, wad)
	fourAC := up(mul(n(4), up(sub(wad, k), k, wad)), mul(v0, v0), wad)
	var v2 *big.Int
	if add(a, d).Cmp(t) >= 0 {
		b := sub(add(a, d), t)
		v2 = up(mul(n(2), up(k, mul(v0, v0), wad)), n(1), add(b, sqrt(add(mul(b, b), fourAC), false)))
	} else {
		b := sub(sub(t, a), d)
		v2 = up(add(b, sqrt(add(mul(b, b), fourAC), true)), wad, mul(n(2), sub(wad, k)))
	}
	return max(n(1), min(v1, v2))
}

// expWad uses Solady v0.1.9's rational approximation, including its signed
// division and arithmetic shifts. The approximation is MIT licensed, by
// Vectorized and Remco Bloemen (https://2pi.com/22/exp-ln).
func expWad(x *big.Int) *big.Int {
	if x.Cmp(integer("-41446531673892822313")) <= 0 {
		return n(0)
	}
	if x.Cmp(integer("135305999368893231589")) >= 0 {
		fail("OracleMathOverflow")
	}
	x = new(big.Int).Quo(new(big.Int).Lsh(x, 78), integer("3814697265625"))
	ln2 := integer("54916777467707473351141471128")
	k := new(big.Int).Rsh(new(big.Int).Add(new(big.Int).Quo(new(big.Int).Lsh(x, 96), ln2), new(big.Int).Lsh(n(1), 95)), 96)
	x = new(big.Int).Sub(x, new(big.Int).Mul(k, ln2))
	shiftMul := func(a, b *big.Int) *big.Int { return new(big.Int).Rsh(new(big.Int).Mul(a, b), 96) }
	y := new(big.Int).Add(x, integer("1346386616545796478920950773328"))
	y.Add(shiftMul(y, x), integer("57155421227552351082224309758442"))
	p := new(big.Int).Sub(new(big.Int).Add(y, x), integer("94201549194550492254356042504812"))
	p.Add(shiftMul(p, y), integer("28719021644029726153956944680412240"))
	p.Add(new(big.Int).Mul(p, x), new(big.Int).Lsh(integer("4385272521454847904659076985693276"), 96))
	q := new(big.Int).Sub(x, integer("2855989394907223263936484059900"))
	for _, c := range []string{"50020603652535783019961831881945", "-533845033583426703283633433725380", "3604857256930695427073651918091429", "-14423608567350463180887372962807573", "26449188498355588339934803723976023"} {
		q.Add(shiftMul(q, x), integer(c))
	}
	r := new(big.Int).Quo(p, q)
	r.Mul(r, integer("3822833074963236453042738258902158003155416615667"))
	return check(r.Rsh(r, uint(195-k.Int64())))
}
func decay(elapsed, tau *big.Int) *big.Int { return expWad(new(big.Int).Neg(down(elapsed, wad, tau))) }
func elapsed(now, then *big.Int) *big.Int {
	if now.Cmp(then) < 0 {
		return n(0)
	}
	return sub(now, then)
}
func signedMulDiv(a, b, d *big.Int) *big.Int {
	if d.Sign() == 0 {
		fail("OracleMathOverflow")
	}
	result := new(big.Int).Quo(new(big.Int).Mul(a, b), d)
	if result.BitLen() > 255 {
		fail("OracleMathOverflow")
	}
	return result
}

func inventory(s OraclePoolState, p, target *big.Int) (*big.Int, *big.Int) {
	baseValue := down(s.ReserveBase, p, wad)
	value := add(baseValue, s.ReserveQuote)
	numerator := new(big.Int).Sub(mul(baseValue, wad), mul(target, value))
	return signedMulDiv(numerator, n(1), value), value
}
func marginal(s OraclePoolState) *big.Int {
	if s.ReserveBase.Cmp(s.RefBase) <= 0 {
		ratio := down(down(s.RefBase, s.RefBase, s.ReserveBase), wad, s.ReserveBase)
		return down(s.AnchorWad, add(sub(wad, s.KEffWad), down(s.KEffWad, ratio, wad)), wad)
	}
	ratio := down(down(s.RefQuote, s.RefQuote, s.ReserveQuote), wad, s.ReserveQuote)
	return down(s.AnchorWad, wad, add(sub(wad, s.KEffWad), down(s.KEffWad, ratio, wad)))
}

func roundPrice(c OraclePoolConfig, base, quote MarketRound) *big.Int {
	bp, qp := base.IndexPrice, quote.IndexPrice
	if c.BaseMarket.Cmp(parMarket) == 0 {
		bp = wad
	}
	if c.QuoteMarket.Cmp(parMarket) == 0 {
		qp = wad
	}
	bscale := new(big.Int).Exp(n(10), c.BaseDecimals, nil)
	qscale := new(big.Int).Exp(n(10), c.QuoteDecimals, nil)
	return down(bp, mul(qscale, wad), mul(qp, bscale))
}

func prepareSwap(in SwapInput) (OraclePoolState, *big.Int, *big.Int, *big.Int) {
	s := in.State
	c := in.Config
	g := c.Params.Guard
	f := c.Params.Fee
	cp := c.Params.Curve
	if c.BaseDecimals.Cmp(n(18)) > 0 || c.QuoteDecimals.Cmp(n(18)) > 0 {
		fail("OracleMathOverflow")
	}
	reason := n(0)
	valid := true
	refuse := func(code int64) {
		if valid {
			valid = false
			reason = n(code)
		}
	}
	basePar, quotePar := c.BaseMarket.Cmp(parMarket) == 0, c.QuoteMarket.Cmp(parMarket) == 0
	rounds := []MarketRound{}
	timestamps := []*big.Int{}
	if !basePar {
		rounds = append(rounds, in.BaseRound)
		timestamps = append(timestamps, s.LastBaseTimestampMs)
	}
	if !quotePar {
		rounds = append(rounds, in.QuoteRound)
		timestamps = append(timestamps, s.LastQuoteTimestampMs)
	}
	for _, r := range rounds {
		if !r.Ok || r.IndexPrice.Sign() == 0 {
			refuse(9)
		}
	}
	for _, r := range rounds {
		if !r.Fresh {
			refuse(2)
		}
	}
	for _, r := range rounds {
		if r.Sources.Cmp(g.MinSources) < 0 {
			refuse(3)
		}
	}
	price := s.LastPriceWad
	candidate := price
	if valid {
		candidate = roundPrice(c, in.BaseRound, in.QuoteRound)
	}
	if valid && (candidate.Cmp(g.PriceMinWad) < 0 || candidate.Cmp(g.PriceMaxWad) > 0) {
		refuse(4)
	}
	for _, r := range rounds {
		if r.MarkPrice.Sign() == 0 || (valid && down(absDiff(r.IndexPrice, r.MarkPrice), wad, r.MarkPrice).Cmp(g.DMarkWad) > 0) {
			refuse(5)
		}
	}
	dispersion := n(0)
	for _, r := range rounds {
		dispersion = max(dispersion, mul(r.DispersionBps, n(100)))
	}
	if dispersion.Cmp(g.CDispersionMaxPips) > 0 {
		refuse(8)
		s.PendingPriceWad = n(0)
		s.ConfirmCount = n(0)
	}
	freshRound := false
	notOlder := true
	newestTimestamp := n(0)
	for j, r := range rounds {
		newestTimestamp = max(newestTimestamp, r.TimestampMs)
		if r.TimestampMs.Cmp(timestamps[j]) < 0 {
			notOlder = false
		}
		if r.TimestampMs.Cmp(timestamps[j]) > 0 {
			freshRound = true
		}
	}
	freshRound = freshRound && notOlder && newestTimestamp.Cmp(in.NowMs) <= 0 && dispersion.Cmp(g.CDispersionMaxPips) <= 0
	// While a jump is pending, LastReanchorMs records the last observation
	// counted for confirmation; accepted timestamps continue to determine age.
	pendingTimestamp := s.LastReanchorMs
	if s.PendingPriceWad.Sign() != 0 && newestTimestamp.Cmp(pendingTimestamp) <= 0 {
		freshRound = false
	}
	oldTimestamp := in.NowMs
	for _, t := range timestamps {
		oldTimestamp = min(oldTimestamp, t)
	}
	if valid && (freshRound || s.PendingPriceWad.Sign() != 0) {
		if price.Sign() != 0 && down(absDiff(candidate, price), wad, price).Cmp(g.JMaxWad) > 0 {
			if freshRound {
				if s.PendingPriceWad.Sign() != 0 && down(absDiff(candidate, s.PendingPriceWad), wad, s.PendingPriceWad).Cmp(g.JMaxWad) <= 0 {
					s.ConfirmCount = add(s.ConfirmCount, n(1))
				} else {
					s.PendingPriceWad = candidate
					s.ConfirmCount = n(1)
				}
				pendingTimestamp = newestTimestamp
			}
			if s.ConfirmCount.Cmp(g.NConf) < 0 {
				refuse(6)
			} else {
				s.PendingPriceWad = n(0)
				s.ConfirmCount = n(0)
			}
		} else {
			s.PendingPriceWad = n(0)
			s.ConfirmCount = n(0)
		}
	}
	if valid && s.EmaPriceWad.Sign() != 0 && down(absDiff(candidate, s.EmaPriceWad), wad, s.EmaPriceWad).Cmp(g.DEmaWad) > 0 {
		refuse(7)
	}
	if valid && (freshRound || len(rounds) == 0 || price.Sign() == 0) {
		if !basePar {
			s.LastBaseTimestampMs = in.BaseRound.TimestampMs
		}
		if !quotePar {
			s.LastQuoteTimestampMs = in.QuoteRound.TimestampMs
		}
		if freshRound && price.Sign() != 0 {
			timestamp := in.NowMs
			if !basePar {
				timestamp = min(timestamp, s.LastBaseTimestampMs)
			}
			if !quotePar {
				timestamp = min(timestamp, s.LastQuoteTimestampMs)
			}
			r := down(absDiff(candidate, price), wad, price)
			dt := max(n(250), elapsed(timestamp, oldTimestamp))
			rate := div(mul(down(r, r, wad), n(1000)), dt)
			s.Sigma2Wad = add(down(sub(wad, f.AlphaWad), s.Sigma2Wad, wad), down(f.AlphaWad, rate, wad))
			s.Sigma2Wad = max(down(f.SigmaFloorWad, f.SigmaFloorWad, wad), min(down(f.SigmaCapWad, f.SigmaCapWad, wad), s.Sigma2Wad))
		}
		price = candidate
		s.LastPriceWad = price
	}
	timestamp := in.NowMs
	if !basePar {
		timestamp = min(timestamp, s.LastBaseTimestampMs)
	}
	if !quotePar {
		timestamp = min(timestamp, s.LastQuoteTimestampMs)
	}
	age := elapsed(in.NowMs, timestamp)
	if age.Cmp(g.AStaleMs) > 0 {
		refuse(1)
	}
	if !valid {
		s.Mode = n(2)
		s.OkCount = n(0)
	} else if in.State.Mode.Cmp(n(2)) == 0 {
		withinBand := price.Sign() != 0 && down(absDiff(marginal(s), price), wad, price).Cmp(g.BandWad) < 0
		if age.Cmp(g.AFreshMs) <= 0 && withinBand {
			if freshRound || (len(rounds) == 0 && in.NowMs.Cmp(in.State.LastReanchorMs) > 0) {
				s.OkCount = add(s.OkCount, n(1))
				if len(rounds) == 0 {
					s.LastReanchorMs = in.NowMs
				}
			}
			if s.OkCount.Cmp(g.NOk) >= 0 {
				s.Mode = n(0)
				s.OkCount = n(0)
				reason = n(11)
			}
		} else {
			s.OkCount = n(0)
		}
	} else if age.Cmp(g.AFreshMs) > 0 {
		s.Mode = n(1)
	} else {
		s.Mode = n(0)
	}
	if price.Sign() == 0 {
		fail("OracleMathOverflow")
	}
	q, _ := inventory(s, price, cp.TargetBaseShareWad)
	if elapsed(in.NowMs, s.ToxicWindowStartMs).Cmp(cp.ToxicWindowMs) >= 0 {
		s.ToxicQStartWad = q
		s.ToxicWindowStartMs = in.NowMs
	}
	toxic := absDiff(q, s.ToxicQStartWad).Cmp(cp.ToxicThetaWad) > 0
	anchor := s.AnchorWad
	k := cp.KWad
	if s.Mode.Cmp(n(2)) == 0 {
		k = wad
	} else {
		adjustment := signedMulDiv(cp.GammaWad, q, wad)
		anchor = down(price, check(new(big.Int).Sub(wad, adjustment)), wad)
		if age.Cmp(cp.A0Ms) > 0 {
			step := integer("50000000000000000")
			k = min(wad, mul(up(up(k, age, cp.A0Ms), n(1), step), step))
		}
	}
	if freshRound || k.Cmp(s.KEffWad) != 0 || anchor.Cmp(s.AnchorWad) != 0 {
		rho := wad
		if !toxic && s.Mode.Cmp(n(2)) != 0 && in.State.Mode.Cmp(n(2)) != 0 {
			rho = decay(elapsed(in.NowMs, s.LastReanchorMs), cp.TauMemMs)
		}
		if s.ReserveBase.Cmp(s.RefBase) < 0 {
			surplus := down(rho, sub(s.ReserveQuote, s.RefQuote), wad)
			s.RefQuote = sub(s.ReserveQuote, surplus)
			s.RefBase = solveTarget(s.ReserveBase, surplus, anchor, k)
		} else if s.ReserveQuote.Cmp(s.RefQuote) < 0 {
			surplus := down(rho, sub(s.ReserveBase, s.RefBase), wad)
			s.RefBase = sub(s.ReserveBase, surplus)
			s.RefQuote = solveTarget(s.ReserveQuote, surplus, down(wad, wad, anchor), k)
		}
		s.AnchorWad = anchor
		s.KEffWad = k
		s.LastReanchorMs = in.NowMs
	}
	if s.PendingPriceWad.Sign() != 0 {
		s.LastReanchorMs = pendingTimestamp
	}
	return s, price, age, reason
}

// netTrade prices input after fees and splits a trade at the balance point.
func netTrade(s OraclePoolState, baseIn bool, amount *big.Int) (OraclePoolState, *big.Int) {
	bounded(amount)
	input, output, inputRef, outputRef := s.ReserveQuote, s.ReserveBase, s.RefQuote, s.RefBase
	pi := s.AnchorWad
	if baseIn {
		input, output, inputRef, outputRef = s.ReserveBase, s.ReserveQuote, s.RefBase, s.RefQuote
		pi = down(wad, wad, pi)
	}
	remaining := amount
	out := n(0)
	if input.Cmp(inputRef) < 0 {
		returning := min(remaining, sub(inputRef, input))
		if returning.Cmp(sub(inputRef, input)) == 0 {
			out = sub(output, outputRef)
		} else {
			out = min(sub(output, outputRef), integrate(inputRef, add(input, returning), input, down(wad, wad, pi), s.KEffWad, false))
		}
		remaining = sub(remaining, returning)
	}
	if remaining.Sign() > 0 {
		start := sub(output, out)
		end := solveTrade(outputRef, start, remaining, pi, s.KEffWad)
		out = add(out, sub(start, end))
	}
	if out.Cmp(output) >= 0 {
		fail("OracleMathOverflow")
	}
	if baseIn {
		s.ReserveBase = add(s.ReserveBase, amount)
		s.ReserveQuote = sub(s.ReserveQuote, out)
	} else {
		s.ReserveQuote = add(s.ReserveQuote, amount)
		s.ReserveBase = sub(s.ReserveBase, out)
	}
	bounded(s.ReserveBase, s.ReserveQuote)
	return s, out
}

func netForOutput(s OraclePoolState, baseIn bool, amount *big.Int) *big.Int {
	bounded(amount)
	output, ref, pi := s.ReserveBase, s.RefBase, s.AnchorWad
	if baseIn {
		output, ref, pi = s.ReserveQuote, s.RefQuote, down(wad, wad, s.AnchorWad)
	}
	if amount.Cmp(output) >= 0 {
		fail("OracleMathOverflow")
	}
	if output.Cmp(ref) <= 0 {
		return integrate(ref, output, sub(output, amount), pi, s.KEffWad, true)
	}
	// The returning leg is monotone. Search the bounded integer domain for the
	// least input which covers the requested output, including a balance crossing.
	lo, hi := n(0), sub(reserveLimit, n(1))
	input := s.ReserveQuote
	if baseIn {
		input = s.ReserveBase
	}
	hi = sub(hi, input)
	covers := func(trial *big.Int) (covered bool) {
		defer func() {
			if e := recover(); e != nil {
				if e != curveError("OracleMathOverflow") {
					panic(e)
				}
				// An overflowing trial bounds the search; it does not rule out
				// a smaller feasible input. The final candidate is checked below.
				covered = true
			}
		}()
		_, out := netTrade(s, baseIn, trial)
		return out.Cmp(amount) >= 0
	}
	for lo.Cmp(hi) < 0 {
		mid := div(add(lo, hi), n(2))
		if !covers(mid) {
			lo = add(mid, n(1))
		} else {
			hi = mid
		}
	}
	_, out := netTrade(s, baseIn, lo)
	if out.Cmp(amount) < 0 {
		fail("OracleMathOverflow")
	}
	return lo
}

func amounts(s OraclePoolState, in SwapInput, feePips *big.Int) (OraclePoolState, *big.Int, *big.Int, *big.Int) {
	var gross, out, fee, net *big.Int
	if in.ExactIn {
		gross = in.Amount
		fee = up(gross, feePips, n(1000000))
		net = sub(gross, fee)
		s, out = netTrade(s, in.BaseIn, net)
	} else {
		out = in.Amount
		net = netForOutput(s, in.BaseIn, out)
		gross = up(net, n(1000000), sub(n(1000000), feePips))
		fee = sub(gross, net)
		if in.BaseIn {
			s.ReserveBase = add(s.ReserveBase, net)
			s.ReserveQuote = sub(s.ReserveQuote, out)
		} else {
			s.ReserveQuote = add(s.ReserveQuote, net)
			s.ReserveBase = sub(s.ReserveBase, out)
		}
	}
	bounded(gross, out, s.ReserveBase, s.ReserveQuote)
	return s, gross, out, fee
}

func quoteSwap(in SwapInput) SwapResult {
	if in.Amount.Sign() == 0 {
		fail("OracleAmountZero")
	}
	if in.State.Mode.Cmp(n(3)) == 0 {
		fail("OracleHalted")
	}
	bounded(in.Amount, in.State.ReserveBase, in.State.ReserveQuote, in.State.RefBase, in.State.RefQuote)
	if in.ProtocolShareBps.Cmp(n(5000)) > 0 {
		fail("OracleMathOverflow")
	}
	s, price, age, reason := prepareSwap(in)
	// Fee accrual and rounding can leave neither side deficient. Keep that
	// surplus with the pool and price both passes from the balance point.
	if s.ReserveBase.Cmp(s.RefBase) >= 0 && s.ReserveQuote.Cmp(s.RefQuote) >= 0 {
		s.RefBase = s.ReserveBase
		s.RefQuote = s.ReserveQuote
	}
	params := in.Config.Params
	f := params.Fee
	g := params.Guard
	cp := params.Curve
	sigma := sqrt(mul(s.Sigma2Wad, wad), false)
	timeRoot := sqrt(mul(add(age, f.LeadMs), integer("1000000000000000000000000000000000")), false)
	risk := up(up(f.ZWad, sigma, wad), timeRoot, wad)
	floor, ceiling := f.FeeFloorPips, f.FeeMaxPips
	fallback := s.Mode.Cmp(n(2)) == 0
	if fallback {
		floor, ceiling = f.FeeFallbackFloorPips, f.FeeFallbackMaxPips
	}
	dispersion := n(0)
	if in.Config.BaseMarket.Cmp(parMarket) != 0 {
		dispersion = max(dispersion, mul(in.BaseRound.DispersionBps, n(100)))
	}
	if in.Config.QuoteMarket.Cmp(parMarket) != 0 {
		dispersion = max(dispersion, mul(in.QuoteRound.DispersionBps, n(100)))
	}
	feePips := min(ceiling, add(add(add(floor, up(risk, n(1), integer("1000000000000"))), f.CStaticPips), dispersion))
	before := s
	next, gross, out, fee := amounts(s, in, feePips)
	qBefore, value := inventory(s, price, cp.TargetBaseShareWad)
	qAfter, _ := inventory(next, price, cp.TargetBaseShareWad)
	if !fallback && new(big.Int).Abs(qAfter).Cmp(new(big.Int).Abs(qBefore)) > 0 && new(big.Int).Abs(qAfter).Cmp(cp.QSoftWad) > 0 {
		invFee := up(f.BetaPips, sub(new(big.Int).Abs(qAfter), cp.QSoftWad), wad)
		feePips = min(ceiling, add(feePips, invFee))
		next, gross, out, fee = amounts(s, in, feePips)
		qAfter, _ = inventory(next, price, cp.TargetBaseShareWad)
	}
	tradeValue := gross
	if in.BaseIn {
		tradeValue = up(gross, price, wad)
	}
	factor := n(1)
	if s.Mode.Cmp(n(1)) == 0 {
		factor = n(2)
	}
	if fallback {
		factor = n(4)
	}
	if s.BlockNumberUsed.Cmp(in.BlockNumber) != 0 {
		next.BlockValueUsed = n(0)
	}
	window := div(in.BlockTimestamp, params.Cap.CapWindowSeconds)
	if s.WindowId.Cmp(window) != 0 {
		next.WindowValueUsed = n(0)
	}
	next.BlockNumberUsed = in.BlockNumber
	next.WindowId = window
	next.BlockValueUsed = add(next.BlockValueUsed, tradeValue)
	next.WindowValueUsed = add(next.WindowValueUsed, tradeValue)
	for i, c := range []*big.Int{params.Cap.CapTradeWad, params.Cap.CapBlockWad, params.Cap.CapWindowWad} {
		used := []*big.Int{tradeValue, next.BlockValueUsed, next.WindowValueUsed}[i]
		if used.Cmp(div(down(value, c, wad), factor)) > 0 {
			fail("OracleCapExceeded")
		}
	}
	postPrice := marginal(next)
	band := g.BandWad
	if fallback {
		band = g.BandFallbackWad
	}
	if down(absDiff(postPrice, price), wad, price).Cmp(band) > 0 {
		fail("OracleBandExceeded")
	}
	if new(big.Int).Abs(qAfter).Cmp(cp.QMaxWad) > 0 && new(big.Int).Abs(qAfter).Cmp(new(big.Int).Abs(qBefore)) > 0 {
		fail("OracleInventoryBound")
	}
	if in.PriceLimitWad.Sign() != 0 && ((in.BaseIn && postPrice.Cmp(in.PriceLimitWad) < 0) || (!in.BaseIn && postPrice.Cmp(in.PriceLimitWad) > 0)) {
		fail("OraclePriceLimit")
	}
	protocolFee := down(fee, in.ProtocolShareBps, n(10000))
	lpFee := sub(fee, protocolFee)
	if in.BaseIn {
		next.ReserveBase = add(next.ReserveBase, lpFee)
		next.RefBase = add(next.RefBase, lpFee)
	} else {
		next.ReserveQuote = add(next.ReserveQuote, lpFee)
		next.RefQuote = add(next.RefQuote, lpFee)
	}
	postPrice = marginal(next)
	weight := sub(wad, decay(elapsed(in.NowMs, before.EmaUpdatedMs), g.TauEmaMs))
	emaDelta := signedMulDiv(new(big.Int).Sub(postPrice, before.EmaPriceWad), weight, wad)
	next.EmaPriceWad = check(new(big.Int).Add(before.EmaPriceWad, emaDelta))
	next.EmaUpdatedMs = in.NowMs
	bounded(next.ReserveBase, next.ReserveQuote, next.RefBase, next.RefQuote)
	return SwapResult{State: next, AmountIn: gross, AmountOut: out, FeeAmount: fee, ProtocolFee: protocolFee, FeePips: feePips, OraclePriceWad: price, AnchorWad: next.AnchorWad, MarginalAfterWad: postPrice, ModeBefore: in.State.Mode, ModeAfter: next.Mode, Reason: reason}
}
