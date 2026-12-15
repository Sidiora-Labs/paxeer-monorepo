package risk

import (
	"cmp"
	"slices"
)

// Match is a canonical execution key, shared with tentative observations.
// MS is first observation time, including on confirmed records.
type Fill struct {
	Market                   int
	Aggressor, Match         string
	MS, Height, Tx, Log      int64
	Buy                      bool
	Base, USD, Before, After Amount
}
type Attempt struct {
	SentMS, Height                            int64
	Pending, Failed, PostOnlyConflict, Cancel bool
}
type Caps struct{ Base, USD Amount }
type Events struct {
	Fills    []Fill
	Attempts []Attempt    // chronological, including successful resolutions
	Before   map[int]Caps // last positive cap before the rolling window
}
type Trip struct {
	Buy, Sell, Pull, Invalid bool
	BuyCount, SellCount      int64
	BuyGross, SellGross      Caps
}

func EventTrip(c Config, f Frame, id int, x Exposure) Trip {
	t := Trip{}
	old := f.Events.Before[id]
	if x.Units.sign() <= 0 || x.Cap.sign() <= 0 {
		t.Pull = true
	}
	base, usd := x.Units, x.Cap
	if old.Base.sign() > 0 {
		base = lo(base, old.Base)
	}
	if old.USD.sign() > 0 {
		usd = lo(usd, old.USD)
	}
	var fills []Fill
	for _, v := range f.Events.Fills {
		if v.Market != id {
			continue
		}
		if v.MS > f.NowMS || v.Height > f.Height || v.MS < 0 || v.Height <= 0 || v.Match == "" || v.Aggressor == "" || v.Base.sign() <= 0 || v.USD.sign() <= 0 {
			t.Invalid = true
			continue
		}
		fills = append(fills, v)
	}
	slices.SortStableFunc(fills, func(a, b Fill) int {
		return cmp.Or(cmp.Compare(a.MS, b.MS), cmp.Compare(a.Height, b.Height), cmp.Compare(a.Tx, b.Tx), cmp.Compare(a.Log, b.Log))
	})
	seen := map[string]Fill{}
	episodes := map[string]bool{}
	last := map[bool]Fill{}
	var buys, sells int64
	for _, v := range fills {
		if a, ok := seen[v.Match]; ok {
			if a.Buy != v.Buy || a.Aggressor != v.Aggressor || a.Base.cmp(v.Base) != 0 || a.USD.cmp(v.USD) != 0 {
				t.Invalid = true
			}
			continue
		}
		seen[v.Match] = v
		prev := last[v.Buy]
		if v.Height == prev.Height+1 && prev.Before.sign() > 0 && v.After.sign() > 0 && v.Height >= f.Height-1 {
			if v.Buy && v.After.cmp(prev.Before) < 0 {
				t.Buy = true
			}
			if !v.Buy && v.After.cmp(prev.Before) > 0 {
				t.Sell = true
			}
		}
		if prev.Height != v.Height {
			last[v.Buy] = v
		}
		side, known := episodes[v.Aggressor]
		if known && side != v.Buy {
			t.Invalid = true
		}
		episodes[v.Aggressor] = v.Buy
		if v.MS <= f.NowMS-c.WindowMS {
			continue
		}
		if old.Base.sign() <= 0 || old.USD.sign() <= 0 {
			t.Pull = true
		}
		if !known {
			if v.Buy {
				buys++
				sells = 0
			} else {
				sells++
				buys = 0
			}
			t.BuyCount = max(t.BuyCount, buys)
			t.SellCount = max(t.SellCount, sells)
		}
		g := &t.SellGross
		if v.Buy {
			g = &t.BuyGross
		}
		g.Base = g.Base.add(v.Base)
		g.USD = g.USD.add(v.USD)
	}
	check := func(g Caps, count int64) bool {
		if count >= c.Episodes.Hard || reaches(g.Base, base, c.FillBP.Hard) || reaches(g.USD, usd, c.FillBP.Hard) {
			t.Pull = true
		}
		return count >= c.Episodes.Warn || reaches(g.Base, base, c.FillBP.Warn) || reaches(g.USD, usd, c.FillBP.Warn)
	}
	t.Buy = check(t.BuyGross, t.BuyCount) || t.Buy
	t.Sell = check(t.SellGross, t.SellCount) || t.Sell
	return t
}

type Reliability struct {
	Freeze, Stop bool
	Reprices     int
}

func ReliabilityTrip(c Config, f Frame) Reliability {
	var r Reliability
	var consecutive, recent int
	for _, a := range f.Events.Attempts {
		if a.SentMS < 0 || a.SentMS > f.NowMS || a.Height < 0 || a.Height > f.Height {
			r.Stop = true
			continue
		}
		if a.PostOnlyConflict {
			r.Reprices++
			consecutive = 0
			continue
		}
		expired := a.Pending && (f.Height-a.Height >= c.AckBlocks || f.NowMS-a.SentMS >= c.AckMS)
		if expired || a.Failed {
			r.Freeze = true
			consecutive++
			if a.SentMS > f.NowMS-c.FailureMS {
				recent++
			}
			if a.Cancel || consecutive >= c.Consecutive || recent >= c.Failures {
				r.Stop = true
			}
		} else if !a.Pending {
			consecutive = 0
		}
	}
	return r
}
