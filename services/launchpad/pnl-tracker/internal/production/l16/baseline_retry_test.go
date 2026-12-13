package l16

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/pnl-tracker/internal/consumerhealth"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/delivery"
	"github.com/jackc/pgx/v5"
)

func TestBaselineFenceMovesDuringRPC(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 15*time.Second)
	defer cancel()
	s, rt, _, calls := leaseFixture(t, 1, 20*time.Millisecond)
	now := time.Now()
	rt.ahead.now = func() time.Time { return now }
	moved := make(chan error, 1)
	go func() {
		for calls.Load() == 0 {
			select {
			case <-ctx.Done():
				moved <- ctx.Err()
				return
			case <-time.After(time.Millisecond):
			}
		}
		_, err := s.indexer.Exec(ctx, `UPDATE indexer.indexer_ingest_leases SET fence_token=fence_token+1 WHERE chain_id=125 AND stream_id=$1`, realMarketStream)
		moved <- err
	}()
	issued, err := rt.ahead.RunOnce(ctx)
	if e := <-moved; e != nil {
		t.Fatal(e)
	}
	if issued != 0 || err != nil {
		t.Fatal(issued, err)
	}
	if _, ok := indexerVisibleBaseline(t, ctx, s, realMarketCreator, realIndexerOwner, 1); ok {
		t.Fatal("issued under stale fence")
	}
	if n, err := rt.ahead.RunOnce(ctx); n != 0 || err != nil || calls.Load() != 8 {
		t.Fatal(n, err, calls.Load())
	}
	now = now.Add(rt.ahead.NextDelay())
	if n, err := rt.ahead.RunOnce(ctx); n != 1 || err != nil {
		t.Fatal(n, err)
	}
	if _, ok := indexerVisibleBaseline(t, ctx, s, realMarketCreator, realIndexerOwner, 2); !ok {
		t.Fatal("missing renewed baseline")
	}
}

func TestBaselineRetrySteps(t *testing.T) {
	ctx := t.Context()
	s, rt, _, calls := leaseFixture(t, 1, 0)
	b := rt.ahead
	now := time.Now()
	b.now = func() time.Time { return now }
	if _, err := s.admin.Exec(ctx, "UPDATE indexer.indexer_block_completeness SET fetch_complete=false"); err != nil {
		t.Fatal(err)
	}
	key := "125:" + realMarketCreator + ":" + realMarketToken
	for _, ms := range []int{500, 1000, 2000, 4000, 8000, 16000, 30000, 30000} {
		if n, err := b.RunOnce(ctx); n != 0 || err != nil {
			t.Fatal(n, err)
		}
		want := time.Duration(ms) * time.Millisecond
		if b.NextDelay() != want || b.retries[key].until.Sub(now) != want {
			t.Fatalf("want %s loop=%s pair=%v", want, b.NextDelay(), b.retries[key])
		}
		if pairs, err := b.candidates(ctx); err != nil || len(pairs) > 0 {
			t.Fatal(pairs, err)
		}
		now = now.Add(want)
	}
	if calls.Load() != 0 {
		t.Fatal("incomplete block reached node")
	}
	if _, err := s.admin.Exec(ctx, "UPDATE indexer.indexer_block_completeness SET fetch_complete=true"); err != nil {
		t.Fatal(err)
	}
	if n, err := b.RunOnce(ctx); n != 1 || err != nil || len(b.retries) != 0 || b.NextDelay() != 250*time.Millisecond {
		t.Fatal(n, err, b.retries, b.NextDelay())
	}
}

func TestBaselineBehindSkipsCapture(t *testing.T) {
	s, rt, trace, calls := leaseFixture(t, 1, 0)
	ctx := t.Context()
	if _, err := s.admin.Exec(ctx, "UPDATE indexer.indexer_committed_heads SET height=height+5000"); err != nil {
		t.Fatal(err)
	}
	if n, err := rt.ahead.RunOnce(ctx); n != 0 || !errors.Is(err, consumerhealth.ErrSourceNotCurrent) || calls.Load() != 0 || trace.longest != 0 {
		t.Fatal(n, err, calls.Load(), trace.longest)
	}
}

func TestBaselineYieldsToIndexer(t *testing.T) {
	s, rt, _, _ := leaseFixture(t, 1, 0)
	ctx, cancel := context.WithTimeout(t.Context(), 2*time.Second)
	defer cancel()
	tx, err := s.indexer.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer inventoryRollback(tx)
	if _, err = tx.Exec(ctx, "SELECT fence_token FROM indexer.indexer_ingest_leases FOR UPDATE"); err != nil {
		t.Fatal(err)
	}
	if _, err = rt.primary.Capture(ctx, realMarketCreator, realMarketToken); !errors.Is(err, delivery.ErrLease) {
		t.Fatal(err)
	}
}

func TestBaselineRechecksCoverageAfterRPC(t *testing.T) {
	s, rt, _, _ := leaseFixture(t, 1, 0)
	ctx := t.Context()
	original := rt.primary.rpc
	rt.primary.rpc, _ = inventoryProviderVariant(t, coordinatorReplayRecordedRPC(t), func(r inventoryRPCRequest) bool { return r.Method == "eth_chainId" }, func(map[string]any) {
		if _, err := s.admin.Exec(ctx, "UPDATE indexer.indexer_block_completeness SET fetch_complete=false"); err != nil {
			t.Error(err)
		}
	})
	defer func() { rt.primary.rpc = original }()
	if _, err := rt.primary.Capture(ctx, realMarketCreator, realMarketToken); !errors.Is(err, delivery.ErrGap) {
		t.Fatal(err)
	}
	if _, ok := indexerVisibleBaseline(t, ctx, s, realMarketCreator, realIndexerOwner, 1); ok {
		t.Fatal("issued after coverage changed")
	}
}

func TestCaptureLeavesLeaseFreeThroughFinalGuard(t *testing.T) {
	s, rt, _, _ := leaseFixture(t, 1, 0)
	guard := rt.primary.epochGuard
	checked := false
	rt.primary.epochGuard = func(ctx context.Context, tx pgx.Tx) error {
		if err := guard(ctx, tx); err != nil {
			return err
		}
		var staged bool
		if err := tx.QueryRow(ctx, "SELECT EXISTS(SELECT FROM pnl.inventory_l16_baselines)").Scan(&staged); err != nil || !staged {
			return err
		}
		// The proof is staged but the indexer must still be able to renew.
		if _, err := s.indexer.Exec(ctx, "SELECT 1 FROM indexer.indexer_ingest_leases FOR UPDATE NOWAIT"); err != nil {
			return err
		}
		checked = true
		_, err := tx.Exec(ctx, "SELECT pg_sleep(0.12)")
		return err
	}
	if _, err := rt.primary.Capture(t.Context(), realMarketCreator, realMarketToken); err != nil || !checked {
		t.Fatal(checked, err)
	}
}

func TestBaselineFenceExpiresWhileIdle(t *testing.T) {
	s, rt, _, _ := leaseFixture(t, 1, 0)
	ctx := t.Context()
	tx, err := s.runtime.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer inventoryRollback(tx)
	if err = rt.primary.fenceSourceLease(ctx, tx, realIndexerOwner, 1); err != nil {
		t.Fatal(err)
	}
	// Simulate a paused client. The server must abort even with no new SQL.
	time.Sleep(8500 * time.Millisecond)
	if _, err = s.indexer.Exec(ctx, "SELECT 1 FROM indexer.indexer_ingest_leases FOR UPDATE NOWAIT"); err != nil {
		t.Fatal(err)
	}
	if err = tx.Commit(ctx); err == nil {
		t.Fatal("idle fenced transaction survived")
	}
}

func TestBaselineDrainBoundsFenceRebind(t *testing.T) {
	s, rt, _, calls := leaseFixture(t, 3, 0)
	ctx := t.Context()
	if err := rt.ahead.Drain(ctx); err != nil {
		t.Fatal(err)
	}
	if calls.Load() != 16 {
		t.Fatal("expected only two proofs", calls.Load())
	}
	if n, err := rt.ahead.RunOnce(ctx); err != nil || n != 1 {
		t.Fatal(n, err)
	}
	renewIndexerLease(t, ctx, s, realIndexerOwner)
	if n, err := rt.ahead.RunOnce(ctx); err != nil || n != 2 {
		t.Fatal(n, err)
	}
}
