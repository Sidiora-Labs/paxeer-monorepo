package processor

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/internaltest"
	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/publisher"
	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/receipt"
	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/store"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/delivery"
	"github.com/jackc/pgx/v5"
)

type runOverlapStore struct {
	*store.Store
	owner   string
	entered chan<- struct{}
	hold    <-chan struct{}
	count   *int
	mu      *sync.Mutex
}

func (s *runOverlapStore) CommitProjectedCanonicalTx(ctx context.Context, b store.CanonicalBatch, project func(context.Context, store.CanonicalTx) ([]store.OutboxIntent, error)) error {
	if b.Owner == s.owner && s.entered != nil {
		return s.Store.CommitProjectedCanonicalTx(ctx, b, func(ctx context.Context, tx store.CanonicalTx) ([]store.OutboxIntent, error) {
			select {
			case s.entered <- struct{}{}:
			default:
			}
			if s.hold != nil {
				select {
				case <-s.hold:
				case <-ctx.Done():
					return nil, ctx.Err()
				}
			}
			return project(ctx, tx)
		})
	}
	err := s.Store.CommitProjectedCanonicalTx(ctx, b, project)
	if err == nil && s.count != nil {
		s.mu.Lock()
		(*s.count)++
		s.mu.Unlock()
	}
	return err
}

type runOverlapSource struct{}

func (runOverlapSource) FetchQualifiedBatch(_ context.Context, from, _ uint64) (store.CanonicalBatch, []*receipt.QualifiedReceipt, error) {
	return store.CanonicalBatch{ChainID: 125, Blocks: []store.BlockCompleteness{{Height: int64(from), Hash: "0x" + strings.Repeat("9", 64), RawCount: 0, FetchComplete: true, RequiredDecodeComplete: true}}}, nil, nil
}

type runOverlapHead struct{ height int64 }

func (h runOverlapHead) Head(context.Context) (int64, error) { return h.height, nil }
func (h runOverlapHead) Name() string                        { return "overlap-run-head" }
func (h runOverlapHead) Close() error                        { return nil }

func overlapRunProcessor(t *testing.T, st ProcessorStore, owner string, head int64) *Processor {
	t.Helper()
	return New(Deps{
		Store: st, QualifiedBatchSource: runOverlapSource{}, CanonicalStreamID: "processor-overlap", CanonicalOwner: owner,
		ChainID: 125, BatchSize: 1, PollInterval: 2 * time.Millisecond, Head: runOverlapHead{height: head},
		AccountingPartitions: &delivery.PartitionStore{}, Durable: &publisher.DurableStager{}, AccountingProjectionVersion: "v1",
		Logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
	})
}

func TestLeaseStandbyWaitsThenCommitsFromDurableWatermarkPostgres(t *testing.T) {
	_, pool := internaltest.NewPostgres(t)
	ddl, err := os.ReadFile(filepath.Join("..", "..", "..", "..", "..", "migrations", "60000.sql"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(t.Context(), string(ddl)); err != nil {
		t.Fatal(err)
	}
	ctx := t.Context()
	if _, err := pool.Exec(ctx, `INSERT INTO indexer.indexer_ingest_watermarks VALUES(125,'processor-overlap',100,100)`); err != nil {
		t.Fatal(err)
	}
	base, err := store.NewCanonicalStore(pool, func(context.Context, pgx.Tx) error { return nil })
	if err != nil {
		t.Fatal(err)
	}
	var committed int
	var mu sync.Mutex
	for round := int64(1); round <= 10; round++ {
		height := 100 + round
		entered := make(chan struct{}, 1)
		hold := make(chan struct{})
		oldOwner := fmt.Sprintf("old-%d", round)
		oldStore := &runOverlapStore{Store: base, owner: oldOwner, entered: entered, hold: hold, count: &committed, mu: &mu}
		oldCtx, cancelOld := context.WithCancel(ctx)
		oldDone := make(chan error, 1)
		go func() { oldDone <- overlapRunProcessor(t, oldStore, oldOwner, height).Run(oldCtx) }()
		oldFinished := false
		var oldErr error
		select {
		case <-entered:
		case err := <-oldDone:
			oldFinished = true
			oldErr = err
			cancelOld()
			if !errors.Is(err, store.ErrFenced) && !errors.Is(err, context.Canceled) {
				t.Fatalf("round %d old processor returned before canonical callback: %v", round, err)
			}
			t.Logf("round %d old processor returned before canonical callback: %v", round, err)
		case <-time.After(3 * time.Second):
			cancelOld()
			t.Fatal("old processor did not enter its canonical transaction or return a result")
		}

		newOwner := fmt.Sprintf("new-%d", round)
		newStore := &runOverlapStore{Store: base, owner: newOwner, count: &committed, mu: &mu}
		newCtx, cancelNew := context.WithCancel(ctx)
		newDone := make(chan error, 1)
		go func() { newDone <- overlapRunProcessor(t, newStore, newOwner, height).Run(newCtx) }()
		cancelOld()
		if !oldFinished {
			oldErr = <-oldDone
		}
		if oldErr != nil && !errors.Is(oldErr, context.Canceled) && !errors.Is(oldErr, store.ErrFenced) {
			t.Fatalf("round %d old processor = %v", round, oldErr)
		}
		deadline := time.Now().Add(5 * time.Second)
		for time.Now().Before(deadline) {
			var watermark int64
			if err := pool.QueryRow(ctx, `SELECT raw_complete_height FROM indexer.indexer_ingest_watermarks WHERE chain_id=125 AND stream_id='processor-overlap'`).Scan(&watermark); err == nil && watermark == height {
				break
			}
			time.Sleep(5 * time.Millisecond)
		}
		var watermark int64
		if err := pool.QueryRow(ctx, `SELECT raw_complete_height FROM indexer.indexer_ingest_watermarks WHERE chain_id=125 AND stream_id='processor-overlap'`).Scan(&watermark); err != nil || watermark != height {
			t.Fatalf("round %d watermark=%d err=%v", round, watermark, err)
		}
		cancelNew()
		if err := <-newDone; err != nil && !errors.Is(err, context.Canceled) {
			t.Fatalf("round %d new processor = %v", round, err)
		}
	}
	var commits int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM indexer.indexer_ingest_commits WHERE chain_id=125 AND stream_id='processor-overlap'`).Scan(&commits); err != nil {
		t.Fatal(err)
	}
	if commits != 10 {
		t.Fatalf("processor overlap commits=%d, want 10", commits)
	}
	mu.Lock()
	defer mu.Unlock()
	if committed != 10 {
		t.Fatalf("processor overlap winner count=%d, want 10", committed)
	}
}
