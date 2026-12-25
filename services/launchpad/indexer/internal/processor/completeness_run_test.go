package processor

import (
	"testing"

	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/store"
)

func TestCompletenessRunOnlyObservesCommittedContiguousRows(t *testing.T) {
	runs := newCompletenessRuns()
	runs.reset("canonical", "owner", 7)
	runs.observe("canonical", "owner", 7, []store.BlockCompleteness{{Height: 10, FetchComplete: true, RequiredDecodeComplete: true}, {Height: 11, FetchComplete: true, RequiredDecodeComplete: true}})
	runs.observe("canonical", "owner", 7, []store.BlockCompleteness{{Height: 13, FetchComplete: true, RequiredDecodeComplete: true}})
	got, ok := runs.snapshot("canonical", "owner", 7)
	if !ok || got.lo != 10 || got.hi != 11 {
		t.Fatalf("non-contiguous row extended run: %+v ok=%t", got, ok)
	}
	runs.observe("canonical", "owner", 7, []store.BlockCompleteness{{Height: 12, FetchComplete: true, RequiredDecodeComplete: true}})
	got, _ = runs.snapshot("canonical", "owner", 7)
	if got.lo != 10 || got.hi != 12 {
		t.Fatalf("contiguous row did not extend run: %+v", got)
	}
	runs.reset("canonical", "other", 8)
	if _, ok = runs.snapshot("canonical", "owner", 7); ok {
		t.Fatal("old owner/fence survived reset")
	}
}

func TestCompletenessRunMergesOverlappingRangesAndContinuesFromLowerEdge(t *testing.T) {
	runs := newCompletenessRuns()
	runs.reset("canonical", "owner", 7)
	runs.observeRange("canonical", "owner", 7, 100, 100)
	runs.observeRange("canonical", "owner", 7, 90, 101)
	got, ok := runs.snapshot("canonical", "owner", 7)
	if !ok || got.lo != 90 || got.hi != 101 {
		t.Fatalf("overlapping range did not merge: %+v ok=%t", got, ok)
	}
}

func TestCompletenessRunKeepsGoodRangeAboveHole(t *testing.T) {
	runs := newCompletenessRuns()
	runs.reset("canonical", "owner", 7)
	lo, hi := contiguousSuffix([]int64{4, 6, 7}, 7)
	if lo != 6 || hi != 7 {
		t.Fatalf("suffix = %d..%d", lo, hi)
	}
	runs.observeRange("canonical", "owner", 7, lo, hi)
	got, ok := runs.snapshot("canonical", "owner", 7)
	if !ok || got.lo != 6 || got.hi != 7 {
		t.Fatalf("good suffix above hole was discarded: %+v ok=%t", got, ok)
	}
}

func TestCompletenessRunRejectsStaleOwnerAndFenceWrites(t *testing.T) {
	runs := newCompletenessRuns()
	runs.reset("canonical", "new-owner", 8)
	runs.observeRange("canonical", "new-owner", 8, 200, 200)
	runs.observeRange("canonical", "old-owner", 7, 1, 100)
	runs.observe("canonical", "old-owner", 7, []store.BlockCompleteness{{Height: 1, FetchComplete: true, RequiredDecodeComplete: true}})
	got, ok := runs.snapshot("canonical", "new-owner", 8)
	if !ok || got.lo != 200 || got.hi != 200 {
		t.Fatalf("stale worker changed new fence run: %+v ok=%t", got, ok)
	}
}

func TestContiguousSuffixRejectsTailHole(t *testing.T) {
	if lo, hi := contiguousSuffix([]int64{8, 9, 10}, 10); lo != 8 || hi != 10 {
		t.Fatalf("suffix = %d..%d", lo, hi)
	}
	if lo, hi := contiguousSuffix([]int64{8, 10}, 10); lo != 10 || hi != 10 {
		t.Fatalf("suffix after lower hole = %d..%d", lo, hi)
	}
}
