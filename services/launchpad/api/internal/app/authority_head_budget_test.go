package app

import (
	"context"
	"testing"
	"time"
)

// TestAuthorityHeadReadPoolBudget holds the committed-head source behind a
// lock for longer than a sub-second budget but well inside the runtime pool's
// statement timeout. The envelope refresh must wait for the lock and attest
// the committed head instead of failing the head read early, and a caller's
// own deadline must still end the read.
func TestAuthorityHeadReadPoolBudget(t *testing.T) {
	a, reader := authorityHeadReadState(t)
	hold := func(t *testing.T, d time.Duration) {
		t.Helper()
		lock, err := a.pool.Begin(t.Context())
		if err != nil {
			t.Fatal(err)
		}
		if _, err := lock.Exec(t.Context(), "LOCK TABLE indexer.indexer_committed_heads IN ACCESS EXCLUSIVE MODE"); err != nil {
			_ = lock.Rollback(context.Background())
			t.Fatal(err)
		}
		released := make(chan struct{})
		timer := time.AfterFunc(d, func() {
			defer close(released)
			_ = lock.Rollback(context.Background())
		})
		t.Cleanup(func() {
			if timer.Stop() {
				_ = lock.Rollback(context.Background())
				return
			}
			<-released
		})
	}
	const held = time.Second
	t.Run("slow head read", func(t *testing.T) {
		hold(t, held)
		start := time.Now()
		if err := a.refresh(t.Context()); err != nil {
			t.Fatalf("refresh with a slow committed-head read = %v after %v", err, time.Since(start))
		}
		if elapsed := time.Since(start); elapsed < held {
			t.Fatalf("refresh finished in %v before the head lock was released", elapsed)
		}
		head := a.lastEnvelope.CommittedHead
		if head.Number != reader.header.Number.String() || head.Hash != reader.header.Hash().Hex() {
			t.Fatalf("committed head = %+v, want %s %s", head, reader.header.Number, reader.header.Hash().Hex())
		}
	})
	t.Run("caller deadline", func(t *testing.T) {
		hold(t, held)
		ctx, cancel := context.WithTimeout(t.Context(), 100*time.Millisecond)
		defer cancel()
		start := time.Now()
		if _, err := a.head(ctx); err == nil {
			t.Fatal("head read outlived the caller deadline")
		}
		if elapsed := time.Since(start); elapsed >= held {
			t.Fatalf("head read ignored the caller deadline: %v", elapsed)
		}
	})
}
