package replay

import (
	"fmt"
	"math/big"
	"math/rand"
	"slices"
)

// DayPair contains fully costed UTC totals in USD atoms, including stressed
// exit or the hold-loss envelope. Missing inputs must not be encoded as zero.
type DayPair struct {
	StartMS                     int64
	Incumbent, Central, Adverse string
}

type Bounds struct{ Low, High string }

// Bootstrap resamples paired whole UTC days, never individual matches.
// Every draw uses the same dates for both queues and the incumbent.
// Equal-tail 95% nearest ranks are of the mean per day in USD atoms.
func (f Frozen) Bootstrap(days []DayPair) (map[string]Bounds, error) {
	nDays := len(days)
	if nDays < 14 || nDays != int((f.m.Test.End-f.m.Test.Start)/dayMS) || f.m.Test.Start%dayMS != 0 || f.m.Test.End%dayMS != 0 {
		return nil, fmt.Errorf("need complete holdout with >=14 paired UTC days")
	}
	var columns [4][]*big.Int
	for i, d := range days {
		if d.StartMS != f.m.Test.Start+int64(i)*dayMS {
			return nil, fmt.Errorf("unpaired day %d", i)
		}
		row := [3]*big.Int{}
		for j, v := range []string{d.Incumbent, d.Central, d.Adverse} {
			x, ok := new(big.Int).SetString(v, 10)
			if !ok || x.String() != v {
				return nil, fmt.Errorf("missing or noncanonical P&L on day %d", i)
			}
			row[j] = x
		}
		for j, v := range []*big.Int{row[1], sub(row[1], row[0]), row[2], sub(row[2], row[0])} {
			columns[j] = append(columns[j], v)
		}
	}
	const draws = 10000
	rng := rand.New(rand.NewSource(f.m.Seed))
	var totals [4][]*big.Int
	for range draws {
		var sum [4]big.Int
		for range days {
			k := rng.Intn(nDays)
			for i, c := range columns {
				sum[i].Add(&sum[i], c[k])
			}
		}
		for i := range sum {
			totals[i] = append(totals[i], &sum[i])
		}
	}
	result := map[string]Bounds{}
	for i, key := range []string{"central", "central difference", "adverse", "adverse difference"} {
		values := totals[i]
		slices.SortFunc(values, func(a, b *big.Int) int { return a.Cmp(b) })
		mean := func(p int) string {
			return new(big.Rat).SetFrac(values[(p*draws-1)/1000], big.NewInt(int64(nDays))).RatString()
		}
		result[key] = Bounds{mean(25), mean(975)}
	}
	return result, nil
}

func (f Frozen) Economics(days []DayPair) []Gate {
	b, err := f.Bootstrap(days)
	if err != nil {
		return []Gate{{Name: "paired economics", Evidence: err.Error()}}
	}
	var out []Gate
	for i, key := range []string{"central", "central difference", "adverse", "adverse difference"} {
		low, _ := new(big.Rat).SetString(b[key].Low)
		threshold := ">0"
		if i%2 == 1 {
			threshold = ">=0"
		}
		out = append(out, Gate{key, low.Sign() > 0 || i%2 == 1 && low.Sign() == 0, fmt.Sprintf("n=%d days, paired 95%% [%s,%s], require lower %s", len(days), b[key].Low, b[key].High, threshold)})
	}
	return out
}

// Tail reports worst and worst-ceiling-one-percent mean loss for one stress
// family. Losses include stop overshoots and terminal exposure.
func Tail(losses []*big.Int) (worst, mean string, err error) {
	if len(losses) < 1000 {
		return "", "", fmt.Errorf("need at least 1000 complete paths")
	}
	xs := slices.Clone(losses)
	for _, v := range xs {
		if v == nil {
			return "", "", fmt.Errorf("missing path")
		}
	}
	slices.SortFunc(xs, func(a, b *big.Int) int { return b.Cmp(a) })
	count := (len(xs) + 99) / 100
	var sum big.Int
	for _, v := range xs[:count] {
		sum.Add(&sum, v)
	}
	return xs[0].String(), new(big.Rat).SetFrac(&sum, big.NewInt(int64(count))).RatString(), nil
}
