package contract

import (
	"fmt"
	"math/big"
	"os"
	"regexp"
	"testing"
)

func wad(n int64) *big.Int { return new(big.Int).Mul(big.NewInt(n), big.NewInt(Scale)) }

func TestSeed(t *testing.T) {
	raw, err := os.ReadFile("../../../../modules/perps/keeper/seed_v6120.go")
	if err != nil {
		t.Fatal(err)
	}
	rows := regexp.MustCompile(`\{"(\w+)", "[^"]+", (\d+), (\d+), types.TierClass`).FindAllStringSubmatch(string(raw), -1)
	if len(rows) != len(Seed()) {
		t.Fatal(len(rows))
	}
	for id, m := range Seed() {
		t.Run(m.Symbol, func(t *testing.T) {
			row := rows[id]
			if m.Symbol != row[1] || fmt.Sprint(m.SizeDecimals) != row[2] || fmt.Sprint(m.PriceDecimals) != row[3] {
				t.Fatal(row)
			}
			tick, lot, err := m.Steps()
			if err != nil {
				t.Fatal(err)
			}
			price := new(big.Int).Add(wad(17), tick)
			n := new(big.Int).Add(price, big.NewInt(1))
			bid, err := m.RoundPrice(n, big.NewInt(1), true)
			if err != nil || bid.Cmp(price) != 0 {
				t.Fatal(bid, err)
			}
			ask, err := m.RoundPrice(n, big.NewInt(1), false)
			if err != nil || ask.Cmp(new(big.Int).Add(price, tick)) != 0 {
				t.Fatal(ask, err)
			}
			want := new(big.Int).Mul(lot, big.NewInt(3))
			usd, err := RequestUSD(want, price)
			if err != nil {
				t.Fatal(err)
			}
			got, err := m.Base(usd, price)
			if err != nil || got.Cmp(want) != 0 {
				t.Fatal(got, err)
			}
			less, err := m.Base(new(big.Int).Sub(usd, big.NewInt(1)), price)
			if err != nil || less.Cmp(new(big.Int).Sub(want, lot)) != 0 {
				t.Fatal(less, err)
			}
			oi := GetOpenInterestResult{usd, usd}
			if oi.VerifyOI(want, want, price) != nil || oi.VerifyOI(usd, usd, price) == nil {
				t.Fatal("double mark")
			}
		})
	}
}
func TestLegacyBTC(t *testing.T) {
	// ladder.go generation 1, level 1, bid at 10 bp, $25, no inventory offset.
	m := Seed()[0]
	p, err := m.RoundPrice(new(big.Int).Mul(wad(60000), big.NewInt(9990)), big.NewInt(10000), true)
	if err != nil || p.Cmp(wad(59940)) != 0 {
		t.Fatal(p, err)
	}
	b, err := m.Base(wad(25), p)
	if err != nil || b.String() != "410000000000000" {
		t.Fatal(b, err)
	}
	u, err := RequestUSD(b, p)
	if err != nil || u.String() != "24575400000000000000" {
		t.Fatal(u, err)
	}
	a := PlaceOrderArgs{PlaceOrderArgsP{IsLong: true, MarketId: wad(0), TimeInForce: 3, SizeUsd: u, Leverage: wad(1), LimitPrice: p, TriggerPrice: wad(0), AcceptablePrice: wad(0), CollateralAmount: wad(0), TakeProfitPrice: wad(0), StopLossPrice: wad(0), Cloid: [16]byte{8: 0xb0, 9: 1, 15: 1}}}
	data, err := Venue.EncodeCall(a)
	if err != nil {
		t.Fatal(err)
	}
	_, x, err := Venue.DecodeCall(data)
	if err != nil || x.(PlaceOrderArgs).P.Deadline != 0 {
		t.Fatal(err)
	}
}
func TestRounding(t *testing.T) {
	one := big.NewInt(1)
	down, _ := MarkedUSD(one, one)
	up, _ := RequestUSD(one, one)
	if down.Sign() != 0 || up.Cmp(one) != 0 {
		t.Fatal(down, up)
	}
	credit, _ := Collateral(one, false)
	debit, _ := Collateral(one, true)
	usd, _ := USDFromCollateral(debit)
	if credit.Sign() != 0 || usd.Int64() != USDPerCollateralUnit {
		t.Fatal(credit, debit, usd)
	}
	if _, err := Seed()[0].Base(new(big.Int).Lsh(one, 250), wad(1)); err == nil {
		t.Fatal("keeper intermediate overflow")
	}
	if _, err := Seed()[0].Base(wad(1), wad(0)); err == nil {
		t.Fatal("zero price")
	}
	if _, _, err := (Market{"invalid", 5, 2}).Steps(); err == nil {
		t.Fatal("fractional USDL step")
	}
}
