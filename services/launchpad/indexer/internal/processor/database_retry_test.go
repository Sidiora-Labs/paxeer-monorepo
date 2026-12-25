package processor

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/publisher"
	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/store"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/delivery"
	"github.com/jackc/pgx/v5/pgconn"
)

type databaseFailures struct {
	*standbyStore
	reconciled int
	failures   []error
	attempts   []time.Time
}

func (s *databaseFailures) ReconcileCanonicalCommit(context.Context, store.CanonicalBatch) (bool, error) {
	s.reconciled++
	return false, nil
}

func (s *databaseFailures) CommitProjectedCanonicalTx(ctx context.Context, b store.CanonicalBatch, project func(context.Context, store.CanonicalTx) ([]store.OutboxIntent, error)) error {
	s.attempts = append(s.attempts, time.Now())
	if len(s.failures) > 0 {
		err := s.failures[0]
		s.failures = s.failures[1:]
		return fmt.Errorf("batch: %w", err)
	}
	return s.standbyStore.CommitProjectedCanonicalTx(ctx, b, project)
}

func TestDatabaseTimeoutRetry(t *testing.T) {
	statement := &pgconn.PgError{Code: "57014", Message: "canceling statement due to statement timeout"}
	lock := &pgconn.PgError{Code: "55P03", Message: "canceling statement due to lock timeout"}
	for _, err := range []error{&pgconn.PgError{Code: "57014", Message: "canceling statement due to user request"}, &pgconn.PgError{Code: "55P03", Message: "could not obtain lock on relation"}, context.DeadlineExceeded, errors.New("statement timeout")} {
		if batchDatabaseTimeout(err) {
			t.Fatalf("unexpected fast retry for %v", err)
		}
	}
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()
	st := &standbyStore{watermark: 100, cancel: cancel}
	db := &databaseFailures{standbyStore: st, failures: []error{statement, lock, statement}}
	p := New(Deps{Store: db, QualifiedBatchSource: standbyBatchSource{}, CanonicalStreamID: "live", CanonicalOwner: "owner",
		ChainID: 125, BatchSize: 64, PollInterval: 5 * time.Millisecond, Head: standbyHead{},
		AccountingPartitions: &delivery.PartitionStore{}, Durable: &publisher.DurableStager{}, AccountingProjectionVersion: "v1",
		Logger: slog.New(slog.NewTextHandler(io.Discard, nil))})
	if err := p.Run(ctx); !errors.Is(err, context.Canceled) || st.commits != 1 || st.watermark != 101 || len(db.attempts) != 4 || db.reconciled != 3 {
		t.Fatalf("exit %v, attempts %v, commits %d, height %d", err, db.attempts, st.commits, st.watermark)
	}
	for i, want := range []time.Duration{250 * time.Millisecond, time.Second, 5 * time.Second} {
		elapsed := db.attempts[i+1].Sub(db.attempts[i])
		t.Logf("retry %d after %v", i+1, elapsed)
		if elapsed < want || elapsed >= want+time.Second {
			t.Errorf("retry %d after %v, want %v", i+1, elapsed, want)
		}
	}
}
