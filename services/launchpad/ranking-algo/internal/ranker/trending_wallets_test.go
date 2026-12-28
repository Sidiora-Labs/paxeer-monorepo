package ranker

import (
	"crypto/sha256"
	"encoding/binary"
	"encoding/csv"
	"fmt"
	"math"
	"math/big"
	"os"
	"strconv"
	"testing"
)

func TestTrendingHourWalletThreshold(t *testing.T) {
	for _, tc := range []struct {
		wallets, trades, minimum int
		full                     bool
	}{
		{2, 2, 3, false}, {3, 3, 3, true}, {1, 10, 3, false}, {1, 1, 0, true}, {3, 3, 4, false}, {1, 1, 1, true},
	} {
		p := PoolStat{Volume24h: "100", Volume1h: "100", Volume5m: "0", MarketCap: "1", PriceChange24h: "-20", UniqueTraders24h: tc.wallets, UniqueTraders1h: tc.wallets, SellCount24h: tc.trades}
		got, err := finiteScore(categoryTrending, p, tc.minimum)
		want := float64(tc.wallets)/50*.25 + .2*.2 + float64(tc.trades)/240*.15
		if tc.full {
			want += .4
		}
		if err != nil || math.Abs(got-want) > 1e-15 {
			t.Errorf("%+v: score %g, want %g (%v)", tc, got, want, err)
		}
	}
}

func TestTrendingOnlyChangesTrending(t *testing.T) {
	in := fixture(61)
	old, err := ComputeRun(in, false)
	if err != nil {
		t.Fatal(err)
	}
	in.TrendingMinHourWallets = 3
	next, err := ComputeRun(in, false)
	if err != nil {
		t.Fatal(err)
	}
	for i, s := range next {
		if s.InputDigest() == old[i].InputDigest() {
			t.Fatal("rule missing from frozen digest")
		}
		if s.Category() == categoryTrending {
			if len(s.entries) != 61 || s.entries[0].Address == old[i].entries[0].Address {
				t.Fatal("expected changed order with all pools retained")
			}
		} else if s.OutputDigest() != old[i].OutputDigest() || digest(s.excluded) != digest(old[i].excluded) {
			t.Fatalf("%s changed", s.Category())
		}
	}
}

// The coordinator's December 19-28 sample uses shortened pool and sender
// digests, integer USDL millionths and the execution price in raw units.
type sampleTrade struct {
	ts, amount, price int64
	buy               bool
	wallet            string
}

func samplePool(rows []sampleTrade, now int64) PoolStat {
	var day, hour, base, last int64
	actors, recent := map[string]bool{}, map[string]bool{}
	p := PoolStat{Volume5m: "0", MarketCap: "0", PriceChange24h: "0"}
	for _, r := range rows {
		if r.ts > now {
			break
		}
		if r.ts <= now-86400 || base == 0 {
			base = r.price
		}
		if r.ts <= now-86400 {
			continue
		}
		last = r.price
		day += r.amount
		actors[r.wallet] = true
		if r.buy {
			p.BuyCount24h++
		} else {
			p.SellCount24h++
		}
		if r.ts > now-3600 {
			hour += r.amount
			recent[r.wallet] = true
		}
	}
	p.UniqueTraders24h, p.UniqueTraders1h = len(actors), len(recent)
	p.Volume24h, p.Volume1h = strconv.FormatInt(day, 10), strconv.FormatInt(hour, 10)
	if base > 0 && last > 0 {
		change := big.NewRat(last-base, base)
		p.PriceChange24h = change.Mul(change, big.NewRat(100, 1)).FloatString(6)
	}
	return p
}

func TestTrendingDecemberReplay(t *testing.T) {
	f, err := os.Open("testdata/trades.txt")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	reader := csv.NewReader(f)
	reader.Comma = '|'
	reader.FieldsPerRecord = 8
	rows, err := reader.ReadAll()
	if err != nil || len(rows) != 652 {
		t.Fatalf("trades=%d err=%v", len(rows), err)
	}
	number := func(s string) int64 {
		v, err := strconv.ParseInt(s, 10, 64)
		if err != nil {
			t.Fatal(err)
		}
		return v
	}
	var pools []string
	byPool := map[string][]sampleTrade{}
	for _, r := range rows {
		if byPool[r[3]] == nil {
			pools = append(pools, r[3])
		}
		byPool[r[3]] = append(byPool[r[3]], sampleTrade{number(r[2]), number(r[5]), number(r[6]), r[4] == "1", r[7]})
	}
	if len(pools) != 56 {
		t.Fatalf("got %d pools", len(pools))
	}
	for _, minimum := range []int{0, 3} {
		hours, sales, singles, scored := 0, 0, 0, 0
		bits := sha256.New()
		winner := func(now int64, hourly bool) (string, PoolStat, float64) {
			best := -1.0
			var leader PoolStat
			var pool string
			for _, id := range pools {
				p := samplePool(byPool[id], now)
				score, err := finiteScore(categoryTrending, p, minimum)
				if p.UniqueTraders24h == 0 {
					if err == nil || score != 0 {
						t.Fatalf("%d %s: no-volume pool scored %g (%v)", now, id, score, err)
					}
					continue
				}
				if err != nil {
					t.Fatalf("%d %s: %v", now, id, err)
				}
				if hourly {
					scored++
					if err := binary.Write(bits, binary.BigEndian, math.Float64bits(score)); err != nil {
						t.Fatal(err)
					}
				}
				if score > best {
					best, leader, pool = score, p, id
				}
			}
			return pool, leader, best
		}
		for now := number(rows[0][2]) + 86400; now <= number(rows[len(rows)-1][2]); now += 3600 {
			_, leader, best := winner(now, true)
			if best < 0 {
				continue
			}
			hours++
			if leader.BuyCount24h+leader.SellCount24h == 1 {
				singles++
				sales += leader.SellCount24h
			}
		}
		sum := fmt.Sprintf("%x", bits.Sum(nil))
		t.Logf("minimum=%d hours=%d lone sales=%d single trades=%d scored=%d score bits SHA256=%s", minimum, hours, sales, singles, scored, sum)
		// Hash of every eligible pool-hour's IEEE-754 score in first-seen
		// pool order, computed by finiteScore at 9b8888412de0.
		if minimum == 0 && sum != "e54afdea74c402c85a26f9c5c2a24002e83742d8127f0060c0e7926712eaa505" {
			t.Fatal("rollback changed BASE score bits")
		}
		if hours != 183 || scored != 3560 || (minimum == 0 && (sales != 10 || singles != 14)) || (minimum == 3 && singles != 0) {
			t.Fatal("unexpected hourly leaders")
		}
		id, leader, score := winner(1798425132, false)
		got := fmt.Sprintf("%s %.3f %dt %dw", id, score, leader.BuyCount24h+leader.SellCount24h, leader.UniqueTraders24h)
		t.Logf("02:32:12Z %s", got)
		if (minimum == 0 && (got != "22d766 0.415 1t 1w" || leader.SellCount24h != 1)) || (minimum == 3 && got != "f796d4 0.083 38t 11w") {
			t.Fatal("unexpected final leader")
		}
	}
}
