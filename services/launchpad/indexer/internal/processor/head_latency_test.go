package processor

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"slices"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/publisher"
	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/receipt"
	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/store"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/delivery"
)

type timeoutOnce struct{ attempts [][2]uint64 }

func (s *timeoutOnce) FetchQualifiedBatch(ctx context.Context, from, to uint64) (store.CanonicalBatch, []*receipt.QualifiedReceipt, error) {
	s.attempts = append(s.attempts, [2]uint64{from, to})
	if len(s.attempts) == 1 {
		return store.CanonicalBatch{}, nil, context.DeadlineExceeded
	}
	return (standbyBatchSource{}).FetchQualifiedBatch(ctx, from, to)
}

func TestHeadTimeoutRetriesSameBlockWithoutBatchDelay(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	st := &standbyStore{watermark: 100, cancel: cancel}
	src := new(timeoutOnce)
	p := New(Deps{Store: st, QualifiedBatchSource: src, CanonicalStreamID: "live", CanonicalOwner: "owner",
		ChainID: 125, BatchSize: 64, PollInterval: 5 * time.Millisecond, Head: standbyHead{},
		AccountingPartitions: &delivery.PartitionStore{}, Durable: &publisher.DurableStager{}, AccountingProjectionVersion: "v1",
		Logger: slog.New(slog.NewTextHandler(io.Discard, nil))})
	if err := p.Run(ctx); !errors.Is(err, context.Canceled) || st.commits != 1 || st.watermark != 101 || len(src.attempts) != 2 || src.attempts[0] != [2]uint64{101, 101} || src.attempts[1] != src.attempts[0] {
		t.Fatalf("exit %v, ranges %v, commits %d, durable %d", err, src.attempts, st.commits, st.watermark)
	}
}

type backlogHead struct{ standbyHead }

func (backlogHead) Head(context.Context) (int64, error) { return 107, nil }

type refusedRange struct{ timeoutOnce }

func (s *refusedRange) FetchQualifiedBatch(ctx context.Context, from, to uint64) (store.CanonicalBatch, []*receipt.QualifiedReceipt, error) {
	s.attempts = append(s.attempts, [2]uint64{from, to})
	switch len(s.attempts) {
	case 1:
		return store.CanonicalBatch{}, nil, context.DeadlineExceeded
	case 2:
		return store.CanonicalBatch{}, nil, receipt.ErrQualification
	}
	return (standbyBatchSource{}).FetchQualifiedBatch(ctx, from, to)
}

func TestHeadRetryShrinksClippedRangeImmediately(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), time.Second)
	defer cancel()
	st := &standbyStore{watermark: 100, cancel: cancel}
	src := new(refusedRange)
	p := New(Deps{Store: st, QualifiedBatchSource: src, CanonicalStreamID: "live", CanonicalOwner: "owner",
		ChainID: 125, BatchSize: 64, PollInterval: 2 * time.Second, Head: backlogHead{},
		AccountingPartitions: &delivery.PartitionStore{}, Durable: &publisher.DurableStager{}, AccountingProjectionVersion: "v1",
		Logger: slog.New(slog.NewTextHandler(io.Discard, nil))})
	err := p.Run(ctx)
	if !errors.Is(err, context.Canceled) || st.watermark != 101 || !slices.Equal(src.attempts, [][2]uint64{{101, 107}, {101, 103}, {101, 101}}) {
		t.Fatalf("exit %v, ranges %v, durable %d", err, src.attempts, st.watermark)
	}
}

func TestHeadWindowUsesElapsedBudget(t *testing.T) {
	const budget = 2 * time.Second
	var w liveWindow
	for _, ms := range []int{1600, 1100, 900, 800, 1000} {
		if size := w.completed(1, 64, time.Duration(ms)*time.Millisecond, 20*time.Millisecond, budget); size != 64 {
			t.Fatalf("clipped pass after %d ms limited backlog to %d", ms, size)
		}
	}
	if got := w.completed(7, 64, budget+1, 0, budget); got != 3 {
		t.Fatalf("overrun got %d", got)
	}
	if got := w.completed(3, 64, 900*time.Millisecond, 0, budget); got != 64 {
		t.Fatalf("healthy retry got %d", got)
	}
}

func TestLiveWindowEstimatesFixedAndMarginalCost(t *testing.T) {
	var w liveWindow
	var size int
	for _, blocks := range []int{1, 4, 8, 2, 10} {
		size = w.completed(blocks, 64, time.Duration(500+blocks*75)*time.Millisecond, 100*time.Millisecond, 2*time.Second)
	}
	if size != 20 {
		t.Fatalf("500 ms + 75 ms/block: got %d", size)
	}
	for range len(w.samples) {
		size = w.completed(1, 64, 600*time.Millisecond, 300*time.Millisecond, 2*time.Second)
	}
	if size != 12 {
		t.Fatalf("constant heights, slow endpoint: got %d", size)
	}
	if size = w.completed(1, 7, time.Second, 0, 2*time.Second); size != 7 {
		t.Fatalf("configured cap: got %d", size)
	}
}
