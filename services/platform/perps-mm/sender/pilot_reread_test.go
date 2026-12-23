package sender

import (
	"math/big"
	"testing"
)

func rereadState() (pilot, bookState) {
	p := pilot{cfg: PilotDefaults()}
	s := bookState{validAtReadStart: true, Mark: big.NewInt(1)}
	s.chainFresh = true
	s.markFresh = true
	s.Feed.Fresh = false
	s.Feed.Sources = 1
	s.Feed.IndexPrice = big.NewInt(1)
	return p, s
}

func TestRereadKeepsFirstAgesForNonAgeFailure(t *testing.T) {
	first := stalePriceAges{SourceAgeMS: 10001, SourceBoundMS: 10000, PinnedHeadAgeMS: 3000, HeadBoundMS: 5000}
	candidate := stalePriceAges{SourceAgeMS: 100, SourceBoundMS: 10000, PinnedHeadAgeMS: 200, HeadBoundMS: 5000}
	if got := rereadAges(first, candidate); got != first {
		t.Fatalf("non-age failure replaced first ages: %+v", got)
	}
}

func TestRereadUsesFreshAgesOnlyWhenOverBound(t *testing.T) {
	first := stalePriceAges{SourceAgeMS: 10001, SourceBoundMS: 10000, PinnedHeadAgeMS: 3000, HeadBoundMS: 5000}
	candidate := stalePriceAges{SourceAgeMS: 11000, SourceBoundMS: 10000, PinnedHeadAgeMS: 3000, HeadBoundMS: 5000}
	if got := rereadAges(first, candidate); got != candidate {
		t.Fatalf("old fresh frame did not replace ages: %+v", got)
	}
}

func TestRereadEligibility(t *testing.T) {
	p, s := rereadState()
	if !rereadEligible(&p, s, "stale price") {
		t.Fatal("eligible frame rejected")
	}
	for name, mutate := range map[string]func(*pilot, *bookState){
		"wrong trip":  func(_ *pilot, _ *bookState) {},
		"bad start":   func(_ *pilot, s *bookState) { s.validAtReadStart = false },
		"used":        func(p *pilot, _ *bookState) { p.rereadUsed = true },
		"chain flag":  func(_ *pilot, s *bookState) { s.chainFresh = false },
		"mark flag":   func(_ *pilot, s *bookState) { s.markFresh = false },
		"zero source": func(_ *pilot, s *bookState) { s.Feed.Sources = 0 },
		"zero mark":   func(_ *pilot, s *bookState) { s.Mark = new(big.Int) },
		"zero price":  func(_ *pilot, s *bookState) { s.Feed.IndexPrice = new(big.Int) },
	} {
		q, v := p, s
		trip := "stale price"
		if name == "wrong trip" {
			trip = "daily loss"
		}
		mutate(&q, &v)
		if rereadEligible(&q, v, trip) {
			t.Fatalf("%s remained eligible", name)
		}
	}
}

func TestRereadLatch(t *testing.T) {
	p, s := rereadState()
	if !rereadEligible(&p, s, "stale price") {
		t.Fatal("initial reread not allowed")
	}
	p.rereadUsed = true
	if rereadEligible(&p, s, "stale price") {
		t.Fatal("second stale step reread")
	}
	p.rereadUsed = false
	if !rereadEligible(&p, s, "stale price") {
		t.Fatal("ordinary step did not reopen reread")
	}
}
