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
	for _, tc := range []struct{ size, attempted, ms, want int }{
		{12, 12, 1600, 6}, {6, 6, 1000, 6}, {6, 6, 400, 12}, {12, 1, 300, 12}, {48, 48, 100, 64},
	} {
		if got := nextLiveSize(tc.size, tc.attempted, 64, time.Duration(tc.ms)*time.Millisecond, 2*time.Second); got != tc.want {
			t.Errorf("%+v got %d", tc, got)
		}
	}
}

func TestHeadWindowExpandsFixedLatencyWhenBacklogged(t *testing.T) {
	if got := nextLiveSizeWithWaiting(1, 1, 64, 900*time.Millisecond, 2*time.Second, 64); got != 4 {
		t.Fatalf("backlogged fixed-latency pass grew to %d, want 4", got)
	}
	if got := nextLiveSizeWithWaiting(64, 64, 64, 1600*time.Millisecond, 2*time.Second, 128); got != 32 {
		t.Fatalf("expensive block pass grew to %d, want 32", got)
	}
}

func TestSlowPassKeepsItsRangeWhileBlocksWait(t *testing.T) {
	slow, budget := 1900*time.Millisecond, 2*time.Second
	for _, tc := range []struct {
		attempted, want int
		waiting         int64
	}{{1, 4, 64}, {4, 16, 64}, {16, 16, 64}, {24, 16, 64}, {64, 32, 128}, {4, 2, 0}, {16, 8, 16}} {
		if got := nextLiveSizeWithWaiting(tc.attempted, tc.attempted, 64, slow, budget, tc.waiting); got != tc.want {
			t.Errorf("attempted %d with %d waiting: got %d, want %d", tc.attempted, tc.waiting, got, tc.want)
		}
	}
}
