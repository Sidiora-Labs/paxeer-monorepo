package consumer

import (
	"context"
	"errors"
	"log/slog"
	"testing"
	"time"
)

func TestWarmupPoolGivesEachAttemptItsOwnProofTimeout(t *testing.T) {
	s := &statsBootstrapper{
		config: SourceVerifiedAccountingConfig{ProofTimeout: 25 * time.Millisecond, Logger: slog.Default()},
		pools:  make(map[string]*statsBootstrapProgress),
	}
	p, err := s.progress("0x0000000000000000000000000000000000000001")
	if err != nil {
		t.Fatal(err)
	}
	p.gate <- struct{}{}
	started := time.Now()
	err = s.warmupPool(context.Background(), "0x0000000000000000000000000000000000000001")
	elapsed := time.Since(started)
	if !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("warmup error = %v, want deadline", err)
	}
	if elapsed < 3*25*time.Millisecond+500*time.Millisecond {
		t.Fatalf("warmup returned after %s, retries did not receive independent timeouts", elapsed)
	}
}

func TestWarmupPassCountsPoolsSkippedAfterContextCancellationAsFailed(t *testing.T) {
	s := &statsBootstrapper{
		config: SourceVerifiedAccountingConfig{ProofTimeout: time.Second, Logger: slog.Default()},
		pools:  make(map[string]*statsBootstrapProgress),
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	failed, proven, integrity := s.warmupPass(ctx, []string{"pool-a", "pool-b", "pool-c"})
	if len(failed) != 3 || proven != 0 || integrity != 0 {
		t.Fatalf("warmup counts failed=%v proven=%d integrity=%d", failed, proven, integrity)
	}
}
