package ranker

import (
	"errors"
	"testing"
)

// TestSourceGateNeverPublishesAllSourceStale: a run whose every candidate
// would be excluded as source-stale is refused at the source step in every
// category, so the previous lists stay current. A run where only some
// candidates are source-stale still publishes the rest.
func TestSourceGateNeverPublishesAllSourceStale(t *testing.T) {
	for _, n := range []int{1, 3} {
		in := fixture(n)
		for i := range in.Candidates {
			in.Candidates[i].SourceObservedAt = in.CutoffTimeUTC - 91
		}
		for _, category := range Categories {
			var dependency *Snapshot
			if category == categoryMovers {
				trending, _ := BuildSnapshot(fixture(n), categoryTrending, nil)
				dependency = &trending
			}
			_, err := BuildSnapshot(in, category, dependency)
			step, class, refused := RefreshRefusalDetails(err)
			if !refused || step != "source" || class != "stale" || !errors.Is(err, ErrUnavailable) {
				t.Fatalf("%d candidates, %s: all source-stale list not refused: %v", n, category, err)
			}
		}
		for _, newOnly := range []bool{false, true} {
			if run, err := ComputeRun(in, newOnly); err == nil || len(run) != 0 {
				t.Fatalf("%d candidates: all source-stale run produced %d lists", n, len(run))
			}
		}
	}
	in := fixture(3)
	in.Candidates[0].SourceObservedAt = in.CutoffTimeUTC - 91
	run, err := ComputeRun(in, false)
	if err != nil {
		t.Fatalf("partly source-stale run refused: %v", err)
	}
	for _, snapshot := range run {
		if snapshot.Category() == categoryTrending && len(snapshot.Entries()) != 2 {
			t.Fatalf("trending entries = %+v", snapshot.Entries())
		}
	}
	// An empty universe has no candidate to be stale and still publishes.
	if _, err := ComputeRun(fixture(0), false); err != nil {
		t.Fatalf("empty universe refused: %v", err)
	}
}
