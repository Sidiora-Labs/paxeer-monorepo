package processor

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/publisher"
	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/receipt"
	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/store"
	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/store/canonicaltest"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/delivery"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

func leaseFixture(t *testing.T) (*store.Store, *pgxpool.Pool) {
	t.Helper()
	dsn, _ := canonicaltest.New(t)
	cfg, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		t.Fatal(err)
	}
	cfg.ConnConfig.RuntimeParams["lock_timeout"] = "100ms"
	pool, err := pgxpool.NewWithConfig(t.Context(), cfg)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	// canonicaltest installs 60000. Install just the production consumer function.
	migration, err := os.ReadFile("../../../../../migrations/60003.sql")
	if err != nil {
		t.Fatal(err)
	}
	_, ddl, ok := strings.Cut(string(migration), "CREATE FUNCTION indexer.lock_ingest_lease_v1")
	if !ok {
		t.Fatal("missing consumer function")
	}
	ddl, _, _ = strings.Cut(ddl, "REVOKE")
	if _, err = pool.Exec(t.Context(), "CREATE FUNCTION indexer.lock_ingest_lease_v1"+ddl); err != nil {
		t.Fatal(err)
	}
	if _, err = pool.Exec(t.Context(), `INSERT INTO indexer.indexer_ingest_watermarks VALUES(125,'live',0,0)`); err != nil {
		t.Fatal(err)
	}
	st, err := store.NewCanonicalStore(pool, func(context.Context, pgx.Tx) error { return nil })
	if err != nil {
		t.Fatal(err)
	}
	return st, pool
}

func consumerHold(t *testing.T, pool *pgxpool.Pool) pgx.Tx {
	t.Helper()
	tx, err := pool.Begin(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = tx.Rollback(context.Background()) })
	if _, err = tx.Exec(t.Context(), "SET LOCAL application_name='lease-test-consumer'"); err != nil {
		t.Fatal(err)
	}
	var token int64
	if err = tx.QueryRow(t.Context(), `SELECT fence_token FROM indexer.lock_ingest_lease_v1('live')`).Scan(&token); err != nil || token != 1 {
		t.Fatalf("consumer token %d: %v", token, err)
	}
	return tx
}

func TestLeaseShareAndTakeover(t *testing.T) {
	st, pool := leaseFixture(t)
	ctx := t.Context()
	fence, err := st.AcquireLease(ctx, 125, "live", "writer", canonicalLeaseTTL)
	if err != nil {
		t.Fatal(err)
	}
	commit := func(height int64, project func(context.Context, *store.Store) error) time.Duration {
		b, _, _ := (standbyBatchSource{}).FetchQualifiedBatch(ctx, uint64(height), uint64(height))
		b.Owner, b.StreamID, b.Fence, b.PreviousHeight, b.BatchID = "writer", "live", fence, height-1, fmt.Sprint(height)
		start := time.Now()
		if err := st.CommitCanonical(ctx, b, project); err != nil {
			t.Fatalf("commit %d: %v", height, err)
		}
		return time.Since(start)
	}
	takeover := func() {
		if _, err := st.AcquireLease(ctx, 125, "live", "other", canonicalLeaseTTL); !store.IsLockTimeout(err) {
			t.Fatalf("takeover did not wait: %v", err)
		}
	}
	// No consumer here. The projection is inside the writer transaction.
	commit(1, func(context.Context, *store.Store) error { takeover(); return nil })
	timed := os.Getenv("INDEXER_HOSTILE_CONSUMER") == "1"
	measure := func(first int64) time.Duration {
		start := time.Now()
		var slowest, total time.Duration
		for i := range 100 {
			if timed {
				time.Sleep(time.Until(start.Add(time.Duration(i) * 98 * time.Millisecond)))
			}
			elapsed := commit(first+int64(i), nil)
			slowest = max(slowest, elapsed)
			total += elapsed
		}
		t.Logf("first=%d commits=100 mean=%v max=%v", first, total/100, slowest)
		return slowest
	}
	baseline := measure(2)
	tx := consumerHold(t, pool)
	start := time.Now()
	takeover()
	held := measure(102)
	if err := st.IngestReady(ctx, 125, "live", "writer", fence); err != nil {
		t.Fatal(err)
	}
	if timed {
		time.Sleep(10*time.Second - time.Since(start))
	}
	if err := tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	t.Logf("hold=%v baseline_max=%v held_max=%v commits=100 failed=0", time.Since(start), baseline, held)
	if timed && held > baseline+5*time.Millisecond {
		t.Fatal("consumer slowed commit")
	}
}

type probeStore struct {
	*store.Store
	stop                                              context.CancelFunc
	commits, failed, renewFailed, lockTimeouts, token atomic.Int64
	committed                                         chan time.Time
}

func (s *probeStore) AcquireLease(ctx context.Context, chain int32, stream, owner string, ttl time.Duration) (int64, error) {
	f, err := s.Store.AcquireLease(ctx, chain, stream, owner, ttl)
	if err == nil {
		s.token.Store(f)
	}
	return f, err
}

func (s *probeStore) RenewLease(ctx context.Context, chain int32, stream, owner string, f int64, ttl time.Duration) error {
	err := s.Store.RenewLease(ctx, chain, stream, owner, f, ttl)
	if err != nil {
		s.renewFailed.Add(1)
	}
	if store.IsLockTimeout(err) {
		s.lockTimeouts.Add(1)
	}
	return err
}

func (s *probeStore) CommitProjectedCanonicalTx(ctx context.Context, b store.CanonicalBatch, project func(context.Context, store.CanonicalTx) ([]store.OutboxIntent, error)) error {
	err := s.Store.CommitProjectedCanonicalTx(ctx, b, project)
	if err != nil {
		s.failed.Add(1)
		return err
	}
	if s.commits.Add(1) == 1 || b.Fence > 1 {
		select {
		case s.committed <- time.Now():
		case <-ctx.Done():
		}
	}
	if b.Fence > 1 {
		s.stop()
	}
	return nil
}

type probeSource struct {
	standbyHead
	start time.Time
	reads atomic.Int64
}

func (s *probeSource) Head(context.Context) (int64, error) {
	return int64(time.Since(s.start)/(100*time.Millisecond)) + 1, nil
}
func (s *probeSource) FetchQualifiedBatch(ctx context.Context, from, to uint64) (store.CanonicalBatch, []*receipt.QualifiedReceipt, error) {
	s.reads.Add(1)
	return (standbyBatchSource{}).FetchQualifiedBatch(ctx, from, to)
}

// INDEXER_HOSTILE_CONSUMER=1 go test -count=1 -v -run 'Test(HostileConsumer|LeaseShareAndTakeover)' ./internal/processor
func TestHostileConsumer(t *testing.T) {
	if os.Getenv("INDEXER_HOSTILE_CONSUMER") != "1" {
		t.Skip("160 second PostgreSQL contention probe")
	}
	st, pool := leaseFixture(t)
	probe := &probeStore{Store: st, committed: make(chan time.Time)}
	src := &probeSource{start: time.Now()}
	p := New(Deps{Store: probe, QualifiedBatchSource: src, CanonicalStreamID: "live", CanonicalOwner: "writer", ChainID: 125, BatchSize: 1, PollInterval: 10 * time.Millisecond, Head: src, AccountingPartitions: &delivery.PartitionStore{}, Durable: &publisher.DurableStager{}, AccountingProjectionVersion: "v1", Logger: slog.New(slog.NewTextHandler(io.Discard, nil))})
	ctx, cancel := context.WithTimeout(t.Context(), 180*time.Second)
	probe.stop = cancel
	done := make(chan error, 1)
	go func() { done <- p.Run(ctx); close(done) }()
	defer func() { cancel(); <-done }()
	next := func() time.Time {
		select {
		case stamp := <-probe.committed:
			return stamp
		case err := <-done:
			t.Fatalf("processor exited: %v", err)
		case <-time.After(3 * time.Second):
			t.Fatal("no commit within 3 seconds")
		}
		return time.Time{}
	}
	next()
	startToken := probe.token.Load()
	hold := func(d time.Duration) time.Time {
		tx := consumerHold(t, pool)
		start := time.Now()
		time.Sleep(d)
		if err := tx.Commit(ctx); err != nil {
			t.Fatal(err)
		}
		end := time.Now()
		t.Logf("hold=%v commits=%d failed=%d renew_failed=%d fence=%d", end.Sub(start), probe.commits.Load(), probe.failed.Load(), probe.renewFailed.Load(), probe.token.Load())
		return end
	}
	for range 12 {
		before := probe.commits.Load()
		hold(10 * time.Second)
		if probe.commits.Load()-before < 95 || probe.token.Load() != startToken || probe.failed.Load() != 0 {
			t.Fatal("short hold interrupted ingestion")
		}
		time.Sleep(50 * time.Millisecond)
	}
	if delta := src.reads.Load() - probe.commits.Load(); delta < 0 || delta > 1 {
		t.Fatal("source reread during short holds")
	}
	before := probe.commits.Load()
	end := hold(40 * time.Second)
	if probe.commits.Load() == before {
		t.Fatal("stopped before expiry")
	}
	var resumed time.Time
	for resumed.Before(end) {
		resumed = next()
	}
	cancel()
	if err := <-done; !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
	last := probe.token.Load()
	count := probe.commits.Load()
	height, err := st.GetCanonicalWatermark(t.Context(), 125, "live")
	t.Logf("commits=%d failed=%d renew_failed=%d lock_timeouts=%d losses=%d fence=%d->%d resume=%v watermark=%d reads=%d", count, probe.failed.Load(), probe.renewFailed.Load(), probe.lockTimeouts.Load(), last-startToken, startToken, last, resumed.Sub(end), height, src.reads.Load())
	if err != nil || height != count || startToken != 1 || last != 2 || probe.lockTimeouts.Load() == 0 || probe.failed.Load() > 1 {
		t.Fatalf("unexpected recovery: %v", err)
	}
}

func TestLeaseRenewalDiagnostics(t *testing.T) {
	st, pool := leaseFixture(t)
	var log strings.Builder
	st.SetLeaseLogger(slog.New(slog.NewJSONHandler(&log, nil)))
	ctx := t.Context()
	fence, err := st.AcquireLease(ctx, 125, "live", "writer", canonicalLeaseTTL)
	if err != nil {
		t.Fatal(err)
	}
	tx := consumerHold(t, pool)
	for range 2 {
		if err := st.RenewLease(ctx, 125, "live", "writer", fence, canonicalLeaseTTL); !store.IsLockTimeout(err) {
			t.Fatalf("renewal error %v", err)
		}
	}
	if err := tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	if err := st.RenewLease(ctx, 125, "live", "writer", fence, canonicalLeaseTTL); err != nil {
		t.Fatal(err)
	}
	line := log.String()
	t.Log(line)
	if strings.Count(line, "canonical lease wait") != 1 || !strings.Contains(line, `"role":`) || !strings.Contains(line, `"application_name":"lease-test-consumer"`) || !strings.Contains(line, `"wait_ms":`) || !strings.Contains(line, `"lock_timeout":true`) {
		t.Fatal("missing or repeated blocker diagnostics")
	}
}

func TestLeaseRenewalCannotCrossExpiry(t *testing.T) {
	st, pool := leaseFixture(t)
	ctx := t.Context()
	conn, err := pool.Acquire(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Release()
	if _, err = conn.Exec(ctx, "SET lock_timeout='3s'"); err != nil {
		t.Fatal(err)
	}
	fence, err := st.AcquireLease(ctx, 125, "live", "writer", 500*time.Millisecond)
	if err != nil {
		t.Fatal(err)
	}
	tx := consumerHold(t, pool)
	result := make(chan error, 1)
	go func() {
		result <- store.NewFromDBTX(conn).RenewLease(ctx, 125, "live", "writer", fence, canonicalLeaseTTL)
	}()
	time.Sleep(550 * time.Millisecond)
	if err := tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	if err := <-result; !errors.Is(err, store.ErrFenced) {
		t.Fatalf("renewal crossed expiry: %v", err)
	}
	if f, err := st.AcquireLease(ctx, 125, "live", "other", canonicalLeaseTTL); err != nil || f != fence+1 {
		t.Fatalf("takeover: %d %v", f, err)
	}
}
