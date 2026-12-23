package app

import (
	"context"
	"sync/atomic"
	"testing"
	"time"
)

func TestCommitRefreshBeforeNotification(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	changes := make(chan marketChange, 1)
	changes <- marketChange{"pool", "token"}
	var seen marketChange
	notified := false
	_ = refreshCommitted(ctx, changes, func(_ context.Context, c marketChange, publish func(context.Context)) error {
		seen = c
		publish(ctx)
		return nil
	}, func(context.Context) { notified = seen.pool == "pool" && seen.token == "token"; cancel() }, func() { t.Fatal("unexpected recovery") })
	if !notified {
		t.Fatal("missing post-refresh signal")
	}
}

func TestFailedRefreshDefersRankingWake(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	changes := make(chan marketChange, 1)
	changes <- marketChange{"pool", "token"}
	recovery := false
	_ = refreshCommitted(ctx, changes, func(context.Context, marketChange, func(context.Context)) error {
		return context.DeadlineExceeded
	}, func(context.Context) { t.Fatal("ranking woke before projection committed") }, func() { recovery = true; cancel() })
	if !recovery {
		t.Fatal("no recovery scheduled")
	}
}

func TestCommitRefreshPublishesPriceAndStatsNotifications(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	changes := make(chan marketChange, 1)
	changes <- marketChange{"pool", "token"}
	notifications := 0
	_ = refreshCommitted(ctx, changes, func(ctx context.Context, _ marketChange, publish func(context.Context)) error {
		publish(ctx)
		publish(ctx)
		return nil
	}, func(context.Context) {
		notifications++
		if notifications == 2 {
			cancel()
		}
	}, func() { t.Fatal("unexpected recovery") })
	if notifications != 2 {
		t.Fatalf("notifications=%d, want 2", notifications)
	}
}

func TestCommitRefreshCapsPoolConcurrency(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	changes := make(chan marketChange, 10)
	for i := 0; i < 10; i++ {
		changes <- marketChange{pool: string(rune('a' + i)), token: "token"}
	}
	var active, peak, completed atomic.Int32
	_ = refreshCommitted(ctx, changes, func(context.Context, marketChange, func(context.Context)) error {
		n := active.Add(1)
		for {
			old := peak.Load()
			if n <= old || peak.CompareAndSwap(old, n) {
				break
			}
		}
		time.Sleep(10 * time.Millisecond)
		active.Add(-1)
		if completed.Add(1) == 10 {
			cancel()
		}
		return nil
	}, func(context.Context) {}, func() { t.Fatal("unexpected recovery") })
	if got := peak.Load(); got > 8 {
		t.Fatalf("peak pool concurrency=%d, want <=8", got)
	}
}

func TestRefreshCommittedStartsOtherPoolsWhileOneRefreshBlocks(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	changes := make(chan marketChange, 8)
	for i := 0; i < 8; i++ {
		changes <- marketChange{pool: string(rune('a' + i)), token: "token"}
	}
	started := make(chan time.Time, 8)
	_ = refreshCommitted(ctx, changes, func(_ context.Context, change marketChange, _ func(context.Context)) error {
		started <- time.Now()
		if change.pool == "a" {
			time.Sleep(2 * time.Second)
		}
		return nil
	}, func(context.Context) {}, func() {})
	first := <-started
	for i := 0; i < 7; i++ {
		if elapsed := (<-started).Sub(first); elapsed > 50*time.Millisecond {
			t.Fatalf("pool %d started after %s", i+1, elapsed)
		}
	}
}
