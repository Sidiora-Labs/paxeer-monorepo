package replay

import (
	"math/big"
	"testing"

	r "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/recorder"
)

func units(i int64) string { return times(big.NewInt(i), wad).String() }

func TestScorecard(t *testing.T) {
	// 1 s quoted, 2 s bid only and 1 s of missing observations.
	p := Point{Valid: true, Height: 1, Fair: units(100), Bid: units(99), Ask: units(101), Position: "0"}
	for i, bp := range []int{10, 25, 50, 100, 200} {
		p.Depth = append(p.Depth, r.Band{Reference: "fair", BPS: bp, HouseBid: units(int64(i + 1)), HouseAsk: units(3)})
	}
	points := []Point{p, p, p, p}
	points[1].MS = 1000
	points[1].Position = "30"
	points[1].Ask = ""
	points[2].MS = 3000
	points[2].Position = "15"
	points[2].Valid = false
	points[3].MS = 4000
	points[3].Position = "-40"
	got := Measure(points, nil, "100")
	if got.BothMS != 1000 || got.EligibleMS != 4000 || got.UnknownMS != 1000 || got.BidMS != 3000 || got.WidthBP.P95 != "200" || got.LongestGapMS != 3000 {
		t.Fatal(got)
	}
	for i, key := range []string{"10", "25", "50", "100", "200"} {
		a := got.DepthUSD["fair/house/"+key+"/bid"]
		if a.Mean != times(big.NewInt(int64(i+1)), big.NewInt(75e16)).String() || a.P10 != "0" {
			t.Fatal(key, a)
		}
	}
	if got.MedianMS == nil || *got.MedianMS != 2000 || got.Censored != 1 {
		t.Fatal(got)
	}
}

func TestMarkouts(t *testing.T) {
	var points []Point
	for i := int64(0); i <= 300; i++ {
		points = append(points, Point{Valid: true, Height: i + 1, MS: i * 1000, Fair: units(100 + i)})
	}
	points[2].Valid = false
	x := Fill{Height: 1, TimeMS: 0, Fair: units(100), Price: units(99), Fee: units(1), Base: units(2), Maker: true, Buy: true}
	a := selection(x, points)
	for k, v := range map[string]string{"400ms": "100", "1200ms": "200", "2000ms": "200", "5000ms": "600", "30000ms": "3100", "60000ms": "6100", "300000ms": "30100", "1b": "200", "5b": "600", "30b": "3100"} {
		if a[k].GrossBP != v || a[k].Missing {
			t.Error(k, a[k])
		}
	}
	if a["2000ms"].AgeMS != 1000 || a["1b"].DriftBP != "100" || a["1b"].NetFeeBP != "150" {
		t.Fatal(a)
	}
	x.Buy = false
	b := selection(x, points[:6])
	if b["5b"].GrossBP != "-600" || !b["30b"].Missing || !b["300000ms"].Missing {
		t.Fatal(b)
	}
	fills := []Fill{x, x}
	m := Measure(points, fills, "1")
	if m.SellEpisodes != 1 || m.BuyEpisodes != 0 || m.FilledBase != units(4) || m.FilledUSD != units(396) {
		t.Fatal(m)
	}
}

func TestProfit(t *testing.T) {
	var l ledger
	l.move(units(100))
	l.fill(Fill{Buy: true, Fair: units(100), Price: units(99), Base: units(2), Fee: units(1)})
	l.move(units(105))
	l.fill(Fill{Fair: units(105), Price: units(106), Base: units(1), Fee: units(-1)})
	l.move(units(104))
	l.posted.Set(n(units(-3)))
	p := l.total(n(units(1)))
	if p.Inventory != units(9) || p.Spread != units(3) || p.Fees != "0" || p.PostedFunding != units(-3) || p.AccruedFunding != units(1) || p.Net != units(10) {
		t.Fatal(p)
	}
}

func TestLevelBounds(t *testing.T) {
	for i, want := range []int64{0, 1, 3} {
		q, err := Join(n("10"), n("3"), false)
		if err != nil {
			t.Fatal(err)
		}
		got, err := q.Apply(1, n("6"), n("8"), big.NewRat(int64(i), 2))
		if err != nil || got.Int64() != want {
			t.Fatal(i, got, err)
		}
		if _, err = q.Apply(1, n("0"), n("1"), big.NewRat(1, 1)); err == nil {
			t.Fatal("print replayed")
		}
	}
	q, _ := Join(n("4"), n("3"), true)
	v, _ := q.Apply(1, n("0"), n("0"), big.NewRat(0, 1))
	if v.Sign() != 0 {
		t.Fatal("touch filled")
	}
	v, _ = q.Apply(2, n("0"), n("5"), big.NewRat(0, 1))
	if v.Int64() != 3 {
		t.Fatal(v)
	}
}
