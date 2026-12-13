package processor

import (
	"context"
	"errors"
	"io"
	"log/slog"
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
