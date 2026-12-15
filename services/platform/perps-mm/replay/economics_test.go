package replay

import (
	"math/big"
	"testing"
)

func TestPaired(t *testing.T) {
	m := FixturePlan("test", tiny())
	m.Warmup = Period{0, dayMS}
	m.Train = Period{dayMS, 31 * dayMS}
	m.Validation = Period{31 * dayMS, 38 * dayMS}
	m.Test = Period{38 * dayMS, 52 * dayMS}
	plan, err := Freeze(m)
	if err != nil {
		t.Fatal(err)
	}
	var days []DayPair
	for i := 0; i < 14; i++ {
		days = append(days, DayPair{m.Test.Start + int64(i)*dayMS, units(int64(i + 1)), units(int64(i + 2)), units(int64(i + 1))})
	}
	b, err := plan.Bootstrap(days)
	if err != nil || b["central difference"].Low != units(1) || b["adverse difference"].Low != "0" {
		t.Fatal(b, err)
	}
	for _, g := range plan.Economics(days) {
		if !g.Pass {
			t.Fatal(g)
		}
	}
	days[4].StartMS = days[3].StartMS
	if _, err = plan.Bootstrap(days); err == nil {
		t.Fatal("accepted duplicate")
	}
}
func TestTail(t *testing.T) {
	var v []*big.Int
	for i := int64(0); i < 1000; i++ {
		v = append(v, big.NewInt(i))
	}
	worst, mean, err := Tail(v)
	if err != nil || worst != "999" || mean != "1989/2" {
		t.Fatal(worst, mean, err)
	}
	if _, _, err = Tail(v[:999]); err == nil {
		t.Fatal("accepted missing paths")
	}
}
